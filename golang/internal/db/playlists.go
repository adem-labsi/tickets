package db

import (
	"database/sql"
	"errors"
	"time"

	"github.com/lib/pq"
)

// Playlist_table is a row of the playlists table with its items.
type Playlist_table struct {
	ID         int             `json:"id"`
	Branch_id  int             `json:"branch_id"`
	Name       string          `json:"name"`
	Items      []Playlist_item `json:"items"`
	Updated_at time.Time       `json:"updated_at"`
	Created_at time.Time       `json:"created_at"`
}

// Playlist_item is a row of the playlist_items table.
type Playlist_item struct {
	Ad_id        int               `json:"ad_id"`
	Duration_sec int               `json:"duration_sec"` // 0 = the whole video
	Weight       int               `json:"weight"`       // plays per cycle, 1-10
	Schedule     Playlist_schedule `json:"schedule"`
	Ad           *Ad_table         `json:"ad,omitempty"` // filled for displays
}

// Playlist_schedule says when an item may play. Empty days = every day; a
// NULL bound is no bound.
type Playlist_schedule struct {
	Days_of_week []int   `json:"days_of_week"` // 0 = Sunday
	Start_date   *string `json:"start_date"`   // YYYY-MM-DD
	End_date     *string `json:"end_date"`
	Start_time   *string `json:"start_time"` // HH:MM
	End_time     *string `json:"end_time"`
}

// Playlist gives access to the playlists table.
var Playlist Playlist_table

// Default_playlist_id is the playlist new displays get and new ads join.
const Default_playlist_id = 1

func (t *Playlist_table) items(q interface {
	Query(string, ...any) (*sql.Rows, error)
}, playlist_id int) ([]Playlist_item, error) {
	rows, err := q.Query(`
		SELECT ad_id, duration_sec, weight, days_of_week,
		       to_char(start_date, 'YYYY-MM-DD'), to_char(end_date, 'YYYY-MM-DD'),
		       to_char(start_time, 'HH24:MI'), to_char(end_time, 'HH24:MI')
		FROM playlist_items WHERE playlist_id = $1 ORDER BY position`, playlist_id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Playlist_item{}
	for rows.Next() {
		var it Playlist_item
		var days pq.Int64Array
		if err := rows.Scan(&it.Ad_id, &it.Duration_sec, &it.Weight, &days, &it.Schedule.Start_date,
			&it.Schedule.End_date, &it.Schedule.Start_time, &it.Schedule.End_time); err != nil {
			return nil, err
		}
		it.Schedule.Days_of_week = make([]int, len(days))
		for i, d := range days {
			it.Schedule.Days_of_week[i] = int(d)
		}
		list = append(list, it)
	}
	return list, rows.Err()
}

// List returns every playlist with its items.
func (t *Playlist_table) List() ([]Playlist_table, error) {
	list, err := query_list(func(row scanner) (Playlist_table, error) {
		p := Playlist_table{Branch_id: Main_branch_id}
		err := row.Scan(&p.ID, &p.Name, &p.Updated_at, &p.Created_at)
		return p, err
	}, `SELECT id, name, updated_at, created_at FROM playlists ORDER BY id`)
	if err != nil {
		return nil, err
	}
	for i := range list {
		if list[i].Items, err = t.items(PG, list[i].ID); err != nil {
			return nil, err
		}
	}
	return list, nil
}

// By_id returns the playlist with its items, or nil.
func (t *Playlist_table) By_id(id int64) (*Playlist_table, error) {
	p := Playlist_table{Branch_id: Main_branch_id}
	err := PG.QueryRow(`SELECT id, name, updated_at, created_at FROM playlists WHERE id = $1`, id).
		Scan(&p.ID, &p.Name, &p.Updated_at, &p.Created_at)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if p.Items, err = t.items(PG, p.ID); err != nil {
		return nil, err
	}
	return &p, nil
}

// Save inserts (p.ID == 0) or renames a playlist and, when items is not
// nil, replaces its items. It returns nil when updating one that doesn't
// exist.
func (t *Playlist_table) Save(id int64, name *string, items []Playlist_item) (*Playlist_table, error) {
	tx, err := PG.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if id == 0 {
		if err := tx.QueryRow(`INSERT INTO playlists (name) VALUES ($1) RETURNING id`, *name).Scan(&id); err != nil {
			return nil, err
		}
	} else {
		res, err := tx.Exec(`UPDATE playlists SET name = COALESCE($2, name), updated_at = now() WHERE id = $1`, id, name)
		if err != nil {
			return nil, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil, nil
		}
	}
	if items != nil {
		if _, err := tx.Exec(`DELETE FROM playlist_items WHERE playlist_id = $1`, id); err != nil {
			return nil, err
		}
		for i, it := range items {
			days := make(pq.Int64Array, len(it.Schedule.Days_of_week))
			for j, d := range it.Schedule.Days_of_week {
				days[j] = int64(d)
			}
			s := it.Schedule
			if _, err := tx.Exec(`
				INSERT INTO playlist_items (playlist_id, ad_id, position, duration_sec, weight, days_of_week,
				                            start_date, end_date, start_time, end_time)
				VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8::date, $9::time, $10::time)`,
				id, it.Ad_id, i, it.Duration_sec, it.Weight, days,
				s.Start_date, s.End_date, s.Start_time, s.End_time); err != nil {
				return nil, err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return t.By_id(id)
}

// Used_by returns the ids of the displays that play the playlist.
func (t *Playlist_table) Used_by(id int64) ([]int, error) {
	return query_list(func(row scanner) (int, error) {
		var n int
		err := row.Scan(&n)
		return n, err
	}, `SELECT id FROM displays WHERE playlist_id = $1 ORDER BY id`, id)
}

// Delete removes a playlist. It reports whether it existed.
func (t *Playlist_table) Delete(id int64) (bool, error) {
	res, err := PG.Exec(`DELETE FROM playlists WHERE id = $1`, id)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}
