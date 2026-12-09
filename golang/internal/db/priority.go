package db

import (
	"encoding/json"
	"time"
)

// Priority_category_table is a row of the priority_categories table. Category
// 1 is the normal one, given to every ticket issued without a category.
type Priority_category_table struct {
	ID         int             `json:"id"`
	Name       json.RawMessage `json:"name"` // {fr, en, ar}
	Weight     int             `json:"weight"`
	Active     bool            `json:"active"`
	Created_at time.Time       `json:"created_at"`
}

// Priority_category gives access to the priority_categories table.
var Priority_category Priority_category_table

// Normal_priority_id is the category of tickets issued without priority.
const Normal_priority_id = 1

const priority_columns = `id, name, weight, active, created_at`

func scan_priority(row scanner) (Priority_category_table, error) {
	var p Priority_category_table
	err := row.Scan(&p.ID, &p.Name, &p.Weight, &p.Active, &p.Created_at)
	return p, err
}

// List returns every category; active_only keeps the active ones.
func (t *Priority_category_table) List(active_only bool) ([]Priority_category_table, error) {
	return query_list(scan_priority, `SELECT `+priority_columns+` FROM priority_categories
		WHERE active OR NOT $1 ORDER BY weight DESC, id`, active_only)
}

// By_id returns the category, or nil.
func (t *Priority_category_table) By_id(id int64) (*Priority_category_table, error) {
	return one(scan_priority(PG.QueryRow(`SELECT `+priority_columns+` FROM priority_categories WHERE id = $1`, id)))
}

// Create inserts a category.
func (t *Priority_category_table) Create(name json.RawMessage, weight int) (*Priority_category_table, error) {
	return one(scan_priority(PG.QueryRow(`
		INSERT INTO priority_categories (name, weight) VALUES ($1, $2)
		RETURNING `+priority_columns, []byte(name), weight)))
}

// Update changes the non-nil fields. It returns nil when there is no such category.
func (t *Priority_category_table) Update(id int64, name json.RawMessage, weight *int, active *bool) (*Priority_category_table, error) {
	var name_arg any
	if name != nil {
		name_arg = []byte(name)
	}
	return one(scan_priority(PG.QueryRow(`
		UPDATE priority_categories SET
			name   = COALESCE($2::jsonb, name),
			weight = COALESCE($3, weight),
			active = COALESCE($4, active)
		WHERE id = $1
		RETURNING `+priority_columns, id, name_arg, weight, active)))
}
