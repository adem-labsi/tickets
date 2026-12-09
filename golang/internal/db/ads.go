package db

import (
	"database/sql"
	"errors"
	"time"

	"ticket/internal/shared"
)

// Ad_table is a row of the ads table. URL is MEDIA_URL + file name, for
// players to fetch (nginx serves the media dir). sha256 is what displays
// cache the file by and check it with.
type Ad_table struct {
	ID           int        `json:"id"`
	Branch_id    int        `json:"branch_id"`
	Title        string     `json:"title"`
	Kind         string     `json:"kind"` // video
	File_name    string     `json:"file_name"`
	URL          string     `json:"url"`
	Mime_type    string     `json:"mime_type"`
	Size_bytes   int64      `json:"size_bytes"`
	Sha256       string     `json:"sha256"`
	Duration_sec int        `json:"duration_sec"`
	Width        int        `json:"width"`
	Height       int        `json:"height"`
	Position     int        `json:"position"`
	Active       bool       `json:"active"`
	Start_at     *time.Time `json:"start_at"` // NULL = no start bound
	End_at       *time.Time `json:"end_at"`   // NULL = no end bound
	Created_at   time.Time  `json:"created_at"`
}

// Ad gives access to the ads table.
var Ad Ad_table

// Media_url is where nginx serves MEDIA_DIR.
var Media_url = shared.Env("MEDIA_URL", "/media/")

// File_info is what is read from an ad's file.
type File_info struct {
	Mime_type    string
	Size_bytes   int64
	Sha256       string
	Duration_sec int
	Width        int
	Height       int
}

const ad_columns = `id, title, file_name, mime_type, size_bytes, sha256, duration_sec, width, height,
	position, active, start_at, end_at, created_at`

func scan_ad(row scanner) (Ad_table, error) {
	a := Ad_table{Branch_id: Main_branch_id, Kind: "video"}
	err := row.Scan(&a.ID, &a.Title, &a.File_name, &a.Mime_type, &a.Size_bytes, &a.Sha256, &a.Duration_sec,
		&a.Width, &a.Height, &a.Position, &a.Active, &a.Start_at, &a.End_at, &a.Created_at)
	a.URL = Media_url + a.File_name
	return a, err
}

// List returns every ad, in play order.
func (t *Ad_table) List() ([]Ad_table, error) {
	return query_list(scan_ad, `SELECT `+ad_columns+` FROM ads ORDER BY position, id`)
}

// Playing returns the ads to play now: active and inside their dates.
func (t *Ad_table) Playing() ([]Ad_table, error) {
	return query_list(scan_ad, `SELECT `+ad_columns+` FROM ads
		WHERE active
		  AND (start_at IS NULL OR start_at <= now())
		  AND (end_at IS NULL OR end_at > now())
		ORDER BY position, id`)
}

// By_id returns the ad, or nil.
func (t *Ad_table) By_id(id int64) (*Ad_table, error) {
	return one(scan_ad(PG.QueryRow(`SELECT `+ad_columns+` FROM ads WHERE id = $1`, id)))
}

// Playlists_of returns the ids of the playlists other than the default one
// that play the ad.
func (t *Ad_table) Playlists_of(id int64) ([]int, error) {
	return query_list(func(row scanner) (int, error) {
		var n int
		err := row.Scan(&n)
		return n, err
	}, `SELECT DISTINCT playlist_id FROM playlist_items WHERE ad_id = $1 AND playlist_id <> $2 ORDER BY 1`,
		id, Default_playlist_id)
}

// Without_info returns the ads whose file was never read (rows from before
// size, hash and duration were stored).
func (t *Ad_table) Without_info() ([]Ad_table, error) {
	return query_list(scan_ad, `SELECT `+ad_columns+` FROM ads WHERE sha256 = ''`)
}

// Set_info stores what was read from the ad's file.
func (t *Ad_table) Set_info(id int, info File_info) error {
	_, err := PG.Exec(`UPDATE ads SET mime_type = $2, size_bytes = $3, sha256 = $4, duration_sec = $5,
		width = $6, height = $7 WHERE id = $1`,
		id, info.Mime_type, info.Size_bytes, info.Sha256, info.Duration_sec, info.Width, info.Height)
	return err
}

// Create inserts a and appends it to the default playlist, so displays play
// it until the admin builds other playlists.
func (t *Ad_table) Create(a Ad_table) (*Ad_table, error) {
	tx, err := PG.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	created, err := scan_ad(tx.QueryRow(`
		INSERT INTO ads (title, file_name, mime_type, size_bytes, sha256, duration_sec, width, height,
		                 position, active, start_at, end_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
		RETURNING `+ad_columns,
		a.Title, a.File_name, a.Mime_type, a.Size_bytes, a.Sha256, a.Duration_sec, a.Width, a.Height,
		a.Position, a.Active, a.Start_at, a.End_at))
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(`
		INSERT INTO playlist_items (playlist_id, ad_id, position, duration_sec)
		VALUES ($1, $2, (SELECT COALESCE(max(position) + 1, 0) FROM playlist_items WHERE playlist_id = $1), 0)`,
		Default_playlist_id, created.ID); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(`UPDATE playlists SET updated_at = now() WHERE id = $1`, Default_playlist_id); err != nil {
		return nil, err
	}
	return &created, tx.Commit()
}

// Update_locked loads the ad with its row locked (FOR UPDATE), lets change
// modify it, and saves it in the same transaction, so two admins editing
// the same ad can't overwrite each other's change or file. change returns
// an error to cancel. It returns nil when the ad doesn't exist.
func (t *Ad_table) Update_locked(id int64, change func(*Ad_table) error) (*Ad_table, error) {
	tx, err := PG.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	a, err := scan_ad(tx.QueryRow(`SELECT `+ad_columns+` FROM ads WHERE id = $1 FOR UPDATE`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err := change(&a); err != nil {
		return nil, err
	}
	a, err = scan_ad(tx.QueryRow(`
		UPDATE ads SET title = $2, file_name = $3, mime_type = $4, size_bytes = $5, sha256 = $6,
		       duration_sec = $7, width = $8, height = $9, position = $10, active = $11,
		       start_at = $12, end_at = $13
		WHERE id = $1
		RETURNING `+ad_columns,
		id, a.Title, a.File_name, a.Mime_type, a.Size_bytes, a.Sha256, a.Duration_sec, a.Width, a.Height,
		a.Position, a.Active, a.Start_at, a.End_at))
	if err != nil {
		return nil, err
	}
	return &a, tx.Commit()
}

// Delete removes the ad (and its playlist items) and returns its file name,
// or nil if there was none.
func (t *Ad_table) Delete(id int64) (*string, error) {
	var file_name string
	err := PG.QueryRow(`DELETE FROM ads WHERE id = $1 RETURNING file_name`, id).Scan(&file_name)
	return one(file_name, err)
}
