package db

import (
	"encoding/json"
	"time"
)

// Playlist_table is a row of the playlists table with its items.
type Playlist_table struct {
	ID         int             `json:"id"`
	Branch_id  int             `json:"branch_id"`
	Name       string          `json:"name"`
	Items      []Playlist_item `json:"items"`
	Updated_at time.Time       `json:"updated_at"`
}

// Playlist_item is a row of the playlist_items table.
type Playlist_item struct {
	Ad_id        int                `json:"ad_id"`
	Duration_sec *int               `json:"duration_sec"` // NULL = the whole video; required for images
	Weight       int                `json:"weight"`       // plays per cycle, 1-10
	Schedule     *Playlist_schedule `json:"schedule"`     // NULL = always
}

// Playlist_schedule says when an item may play. Empty days = every day; a
// NULL bound is no bound.
type Playlist_schedule struct {
	Start_date   *string `json:"start_date"` // YYYY-MM-DD
	End_date     *string `json:"end_date"`
	Days_of_week []int   `json:"days_of_week"` // 0 = Sunday
	Start_time   *string `json:"start_time"`   // HH:MM
	End_time     *string `json:"end_time"`
}

// Playlist gives access to the playlists table.
var Playlist Playlist_table

func (t *Playlist_table) items(playlist_id int) ([]Playlist_item, error) {
	return query_list(func(row scanner) (Playlist_item, error) {
		var it Playlist_item
		var schedule []byte
		if err := row.Scan(&it.Ad_id, &it.Duration_sec, &it.Weight, &schedule); err != nil {
			return it, err
		}
		if schedule != nil {
			it.Schedule = &Playlist_schedule{}
			if err := json.Unmarshal(schedule, it.Schedule); err != nil {
				return it, err
			}
			if it.Schedule.Days_of_week == nil {
				it.Schedule.Days_of_week = []int{}
			}
		}
		return it, nil
	}, `SELECT ad_id, duration_sec, weight, schedule FROM playlist_items WHERE playlist_id = $1 ORDER BY position`, playlist_id)
}

func scan_playlist(row scanner) (Playlist_table, error) {
	var p Playlist_table
	err := row.Scan(&p.ID, &p.Branch_id, &p.Name, &p.Updated_at)
	return p, err
}

// List returns the playlists of a branch with their items.
func (t *Playlist_table) List(branch_id int) ([]Playlist_table, error) {
	list, err := query_list(scan_playlist, `SELECT id, branch_id, name, updated_at FROM playlists
		WHERE branch_id = $1 ORDER BY id`, branch_id)
	if err != nil {
		return nil, err
	}
	for i := range list {
		if list[i].Items, err = t.items(list[i].ID); err != nil {
			return nil, err
		}
	}
	return list, nil
}

// By_id returns the playlist with its items, or nil.
func (t *Playlist_table) By_id(id int) (*Playlist_table, error) {
	p, err := one(scan_playlist(PG.QueryRow(`SELECT id, branch_id, name, updated_at FROM playlists WHERE id = $1`, id)))
	if p == nil || err != nil {
		return nil, err
	}
	if p.Items, err = t.items(p.ID); err != nil {
		return nil, err
	}
	return p, nil
}

// Save creates (id 0, in branch_id) or renames a playlist and, when items
// is not nil, replaces its items. It returns nil when updating one that
// doesn't exist.
func (t *Playlist_table) Save(id, branch_id int, name *string, items []Playlist_item) (*Playlist_table, error) {
	tx, err := PG.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if id == 0 {
		if err := tx.QueryRow(`INSERT INTO playlists (branch_id, name) VALUES ($1, $2) RETURNING id`,
			branch_id, *name).Scan(&id); err != nil {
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
			var schedule any
			if it.Schedule != nil {
				b, err := json.Marshal(it.Schedule)
				if err != nil {
					return nil, err
				}
				schedule = b
			}
			if _, err := tx.Exec(`
				INSERT INTO playlist_items (playlist_id, ad_id, position, duration_sec, weight, schedule)
				VALUES ($1, $2, $3, $4, $5, $6)`, id, it.Ad_id, i, it.Duration_sec, it.Weight, schedule); err != nil {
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
func (t *Playlist_table) Used_by(id int) ([]int, error) {
	return query_list(scan_int, `SELECT id FROM displays WHERE playlist_id = $1 ORDER BY id`, id)
}

// Delete removes a playlist. It reports whether it existed.
func (t *Playlist_table) Delete(id int) (bool, error) {
	res, err := PG.Exec(`DELETE FROM playlists WHERE id = $1`, id)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}
