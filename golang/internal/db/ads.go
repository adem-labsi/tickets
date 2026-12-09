package db

import (
	"fmt"
	"time"
)

// Ad_table is a row of the ads table. Displays download the file from URL
// (served by the API with Range and ETag) and cache it by sha256.
type Ad_table struct {
	ID           int       `json:"id"`
	Branch_id    int       `json:"branch_id"`
	Title        string    `json:"title"`
	Kind         string    `json:"kind"` // video or image
	Mime_type    string    `json:"mime_type"`
	Size_bytes   int64     `json:"size_bytes"`
	Sha256       string    `json:"sha256"`
	Duration_sec *int      `json:"duration_sec"` // videos only; NULL for images
	Width        int       `json:"width"`
	Height       int       `json:"height"`
	URL          string    `json:"url"`
	Created_at   time.Time `json:"created_at"`
	File_name    string    `json:"-"`
}

// Ad gives access to the ads table.
var Ad Ad_table

const ad_columns = `id, branch_id, title, kind, file_name, mime_type, size_bytes, sha256, duration_sec, width, height, created_at`

func scan_ad(row scanner) (Ad_table, error) {
	var a Ad_table
	err := row.Scan(&a.ID, &a.Branch_id, &a.Title, &a.Kind, &a.File_name, &a.Mime_type, &a.Size_bytes, &a.Sha256,
		&a.Duration_sec, &a.Width, &a.Height, &a.Created_at)
	a.URL = fmt.Sprintf("/ads/%d/file", a.ID)
	return a, err
}

// List returns the ads of a branch, newest first.
func (t *Ad_table) List(branch_id int) ([]Ad_table, error) {
	return query_list(scan_ad, `SELECT `+ad_columns+` FROM ads WHERE branch_id = $1 ORDER BY id DESC`, branch_id)
}

// By_id returns the ad, or nil.
func (t *Ad_table) By_id(id int) (*Ad_table, error) {
	return one(scan_ad(PG.QueryRow(`SELECT `+ad_columns+` FROM ads WHERE id = $1`, id)))
}

// Create inserts a.
func (t *Ad_table) Create(a Ad_table) (*Ad_table, error) {
	return one(scan_ad(PG.QueryRow(`
		INSERT INTO ads (branch_id, title, kind, file_name, mime_type, size_bytes, sha256, duration_sec, width, height)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING `+ad_columns,
		a.Branch_id, a.Title, a.Kind, a.File_name, a.Mime_type, a.Size_bytes, a.Sha256, a.Duration_sec, a.Width, a.Height)))
}

// Playlists_of returns the ids of the playlists that play the ad.
func (t *Ad_table) Playlists_of(id int) ([]int, error) {
	return query_list(scan_int, `SELECT DISTINCT playlist_id FROM playlist_items WHERE ad_id = $1 ORDER BY 1`, id)
}

// Delete removes the ad and returns its file name, or nil if there was none.
func (t *Ad_table) Delete(id int) (*string, error) {
	var file_name string
	err := PG.QueryRow(`DELETE FROM ads WHERE id = $1 RETURNING file_name`, id).Scan(&file_name)
	return one(file_name, err)
}
