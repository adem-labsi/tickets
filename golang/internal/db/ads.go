package db

import (
	"time"

	"ticket/internal/shared"
)

// AdTable is a row of the ads table. URL is MEDIA_URL + file name, for
// players to fetch (nginx serves the media dir).
type AdTable struct {
	ID        int        `json:"id"`
	Title     string     `json:"title"`
	FileName  string     `json:"file_name"`
	URL       string     `json:"url"`
	Position  int        `json:"position"`
	Active    bool       `json:"active"`
	StartAt   *time.Time `json:"start_at"`
	EndAt     *time.Time `json:"end_at"`
	CreatedAt time.Time  `json:"created_at"`
}

// Ad gives access to the ads table.
var Ad AdTable

var mediaURL = shared.Env("MEDIA_URL", "/media/")

const adColumns = `id, title, file_name, position, active, start_at, end_at, created_at`

func scanAd(row scanner) (AdTable, error) {
	var a AdTable
	err := row.Scan(&a.ID, &a.Title, &a.FileName, &a.Position, &a.Active, &a.StartAt, &a.EndAt, &a.CreatedAt)
	a.URL = mediaURL + a.FileName
	return a, err
}

// List returns every ad, in play order.
func (t *AdTable) List() ([]AdTable, error) {
	return queryList(scanAd, `SELECT `+adColumns+` FROM ads ORDER BY position, id`)
}

// Playing returns the ads to play now: active and inside their schedule.
func (t *AdTable) Playing() ([]AdTable, error) {
	return queryList(scanAd, `SELECT `+adColumns+` FROM ads
		WHERE active
		  AND (start_at IS NULL OR start_at <= now())
		  AND (end_at IS NULL OR end_at > now())
		ORDER BY position, id`)
}

// ByID returns the ad, or nil if there is none.
func (t *AdTable) ByID(id int64) (*AdTable, error) {
	return one(scanAd(PG.QueryRow(`SELECT `+adColumns+` FROM ads WHERE id = $1`, id)))
}

// Create inserts a.
func (t *AdTable) Create(a AdTable) (*AdTable, error) {
	return one(scanAd(PG.QueryRow(`
		INSERT INTO ads (title, file_name, position, active, start_at, end_at)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING `+adColumns,
		a.Title, a.FileName, a.Position, a.Active, a.StartAt, a.EndAt)))
}

// Update saves every field of a. It returns nil when the ad doesn't exist.
func (t *AdTable) Update(a AdTable) (*AdTable, error) {
	return one(scanAd(PG.QueryRow(`
		UPDATE ads SET title = $2, file_name = $3, position = $4, active = $5, start_at = $6, end_at = $7
		WHERE id = $1
		RETURNING `+adColumns,
		a.ID, a.Title, a.FileName, a.Position, a.Active, a.StartAt, a.EndAt)))
}

// Delete removes the ad and returns its file name, or nil if there was none.
func (t *AdTable) Delete(id int64) (*string, error) {
	var fileName string
	err := PG.QueryRow(`DELETE FROM ads WHERE id = $1 RETURNING file_name`, id).Scan(&fileName)
	return one(fileName, err)
}
