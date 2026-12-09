package db

import "encoding/json"

// Branch_table is a row of the branches table. There is one branch (id 1):
// one server per branch.
type Branch_table struct {
	ID       int             `json:"id"`
	Code     string          `json:"code"`
	Name     json.RawMessage `json:"name"` // {fr, en, ar}
	Timezone string          `json:"timezone"`
	Active   bool            `json:"active"`
}

// Branch gives access to the branches table.
var Branch Branch_table

// Main_branch_id is the only branch.
const Main_branch_id = 1

func scan_branch(row scanner) (Branch_table, error) {
	var b Branch_table
	err := row.Scan(&b.ID, &b.Code, &b.Name, &b.Timezone, &b.Active)
	return b, err
}

// Main returns the branch.
func (t *Branch_table) Main() (*Branch_table, error) {
	return one(scan_branch(PG.QueryRow(`SELECT id, code, name, timezone, active FROM branches WHERE id = $1`, Main_branch_id)))
}

// Update changes the non-nil fields of the branch.
func (t *Branch_table) Update(code *string, name json.RawMessage, timezone *string) (*Branch_table, error) {
	var name_arg any
	if name != nil {
		name_arg = []byte(name)
	}
	return one(scan_branch(PG.QueryRow(`
		UPDATE branches SET
			code     = COALESCE($2, code),
			name     = COALESCE($3::jsonb, name),
			timezone = COALESCE($4, timezone)
		WHERE id = $1
		RETURNING id, code, name, timezone, active`, Main_branch_id, code, name_arg, timezone)))
}
