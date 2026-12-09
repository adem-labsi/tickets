package db

import (
	"encoding/json"
	"time"
)

// Audit_entry is a row of the audit_log table: one admin action.
type Audit_entry struct {
	ID        int64           `json:"id"`
	At        time.Time       `json:"at"`
	User_id   *int            `json:"user_id"` // NULL = system or a deleted user
	Username  string          `json:"username"`
	Action    string          `json:"action"` // e.g. service.create, settings.update, queue.reset
	Entity    string          `json:"entity"`
	Entity_id *int            `json:"entity_id"`
	Before    json.RawMessage `json:"before"` // NULL on create
	After     json.RawMessage `json:"after"`  // NULL on delete
	Branch_id *int            `json:"branch_id"`
}

// Audit gives access to the audit_log table.
var Audit Audit_entry

// Add records an action. before and after are marshalled to JSON (nil =
// NULL).
func (t *Audit_entry) Add(user_id *int, username, action, entity string, entity_id *int, before, after any, branch_id *int) error {
	b, err := json_or_null(before)
	if err != nil {
		return err
	}
	a, err := json_or_null(after)
	if err != nil {
		return err
	}
	_, err = PG.Exec(`INSERT INTO audit_log (user_id, username, action, entity, entity_id, before, after, branch_id)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, user_id, username, action, entity, entity_id, b, a, branch_id)
	return err
}

func json_or_null(v any) (any, error) {
	if v == nil {
		return nil, nil
	}
	if raw, ok := v.(json.RawMessage); ok {
		if raw == nil {
			return nil, nil
		}
		return []byte(raw), nil
	}
	return json.Marshal(v)
}

// Audit_filter selects audit entries for List.
type Audit_filter struct {
	From, To   time.Time
	Branch_ids []int // empty = any; else entries of these branches (and bank-wide ones when With_bank)
	With_bank  bool  // also entries without a branch
	User_id    int   // 0 = any
	Action     string
	Before_id  int64 // cursor: entries older than this id (0 = newest)
	Limit      int
}

// List returns a page of entries, newest first.
func (t *Audit_entry) List(f Audit_filter) ([]Audit_entry, error) {
	return query_list(func(row scanner) (Audit_entry, error) {
		var e Audit_entry
		var before, after []byte // NULL on create / delete
		err := row.Scan(&e.ID, &e.At, &e.User_id, &e.Username, &e.Action, &e.Entity, &e.Entity_id, &before, &after, &e.Branch_id)
		e.Before, e.After = before, after
		return e, err
	}, `SELECT id, at, user_id, username, action, entity, entity_id, before, after, branch_id FROM audit_log
		WHERE at >= $1 AND at < $2
		  AND (cardinality($3::int[]) = 0 OR branch_id = ANY($3) OR ($4 AND branch_id IS NULL))
		  AND ($5 = 0 OR user_id = $5) AND ($6 = '' OR action = $6)
		  AND ($7 = 0 OR id < $7)
		ORDER BY id DESC LIMIT $8`, f.From, f.To, Ints(f.Branch_ids), f.With_bank, f.User_id, f.Action, f.Before_id, f.Limit)
}

// Purge deletes entries older than days (0 = keep forever).
func (t *Audit_entry) Purge(days int) error {
	if days <= 0 {
		return nil
	}
	_, err := PG.Exec(`DELETE FROM audit_log WHERE at < now() - $1 * interval '1 day'`, days)
	return err
}
