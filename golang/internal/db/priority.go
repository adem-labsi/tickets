package db

import "encoding/json"

// Priority_category_table is a row of the priority_categories table
// (bank-wide). A ticket without priority has no category.
type Priority_category_table struct {
	ID     int             `json:"id"`
	Name   json.RawMessage `json:"name"` // {fr, en?, ar?}
	Weight int             `json:"weight"`
	Active bool            `json:"active"`
}

// Priority_category gives access to the priority_categories table.
var Priority_category Priority_category_table

const priority_columns = `id, name, weight, active`

func scan_priority(row scanner) (Priority_category_table, error) {
	var p Priority_category_table
	err := row.Scan(&p.ID, &p.Name, &p.Weight, &p.Active)
	return p, err
}

// List returns every category, heaviest first; active_only keeps the
// active ones.
func (t *Priority_category_table) List(active_only bool) ([]Priority_category_table, error) {
	return query_list(scan_priority, `SELECT `+priority_columns+` FROM priority_categories
		WHERE active OR NOT $1 ORDER BY weight DESC, id`, active_only)
}

// By_id returns the category, or nil.
func (t *Priority_category_table) By_id(id int) (*Priority_category_table, error) {
	return one(scan_priority(PG.QueryRow(`SELECT `+priority_columns+` FROM priority_categories WHERE id = $1`, id)))
}

// Save creates (id 0) or updates a category. It returns nil when updating
// one that doesn't exist.
func (t *Priority_category_table) Save(p Priority_category_table) (*Priority_category_table, error) {
	if p.ID == 0 {
		return one(scan_priority(PG.QueryRow(`
			INSERT INTO priority_categories (name, weight, active) VALUES ($1, $2, $3)
			RETURNING `+priority_columns, []byte(p.Name), p.Weight, p.Active)))
	}
	return one(scan_priority(PG.QueryRow(`
		UPDATE priority_categories SET name = $2, weight = $3, active = $4 WHERE id = $1
		RETURNING `+priority_columns, p.ID, []byte(p.Name), p.Weight, p.Active)))
}

// Delete removes a category; its tickets keep no category. It reports
// whether it existed.
func (t *Priority_category_table) Delete(id int) (bool, error) {
	res, err := PG.Exec(`DELETE FROM priority_categories WHERE id = $1`, id)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}
