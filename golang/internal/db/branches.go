package db

import "encoding/json"

// Branch_table is a row of the branches table.
type Branch_table struct {
	ID       int             `json:"id"`
	Code     string          `json:"code"`
	Name     json.RawMessage `json:"name"` // {fr, en?, ar?}
	Timezone string          `json:"timezone"`
	Active   bool            `json:"active"`
}

// Branch gives access to the branches table.
var Branch Branch_table

const branch_columns = `id, code, name, timezone, active`

func scan_branch(row scanner) (Branch_table, error) {
	var b Branch_table
	err := row.Scan(&b.ID, &b.Code, &b.Name, &b.Timezone, &b.Active)
	return b, err
}

// List returns every branch, by code.
func (t *Branch_table) List() ([]Branch_table, error) {
	return query_list(scan_branch, `SELECT `+branch_columns+` FROM branches ORDER BY code, id`)
}

// By_id returns the branch, or nil.
func (t *Branch_table) By_id(id int) (*Branch_table, error) {
	return one(scan_branch(PG.QueryRow(`SELECT `+branch_columns+` FROM branches WHERE id = $1`, id)))
}

// Save creates (id 0) or updates a branch. A taken code gives an error for
// which Is_unique_violation is true. It returns nil when updating a branch
// that doesn't exist.
func (t *Branch_table) Save(b Branch_table) (*Branch_table, error) {
	if b.ID == 0 {
		return one(scan_branch(PG.QueryRow(`
			INSERT INTO branches (code, name, timezone, active) VALUES ($1, $2, $3, $4)
			RETURNING `+branch_columns, b.Code, []byte(b.Name), b.Timezone, b.Active)))
	}
	return one(scan_branch(PG.QueryRow(`
		UPDATE branches SET code = $2, name = $3, timezone = $4, active = $5 WHERE id = $1
		RETURNING `+branch_columns, b.ID, b.Code, []byte(b.Name), b.Timezone, b.Active)))
}
