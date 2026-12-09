package db

import "encoding/json"

// Service_table is a row of the services table (bank-wide).
type Service_table struct {
	ID         int             `json:"id"`
	Code       string          `json:"code"` // ticket prefix, e.g. "A" -> A045
	Name       json.RawMessage `json:"name"` // {fr, en?, ar?}
	Active     bool            `json:"active"`
	Sort_order int             `json:"sort_order"`
	Color      string          `json:"color"`
	Icon       *int            `json:"icon"` // asset id (kind icon); NULL = no icon
}

// Service gives access to the services table.
var Service Service_table

const service_columns = `id, code, name, active, sort_order, color, icon_asset_id`

func scan_service(row scanner) (Service_table, error) {
	var s Service_table
	err := row.Scan(&s.ID, &s.Code, &s.Name, &s.Active, &s.Sort_order, &s.Color, &s.Icon)
	return s, err
}

// List returns the services (not deleted), in kiosk order; active_only
// keeps the active ones.
func (t *Service_table) List(active_only bool) ([]Service_table, error) {
	return query_list(scan_service, `SELECT `+service_columns+` FROM services
		WHERE NOT deleted AND (active OR NOT $1) ORDER BY sort_order, code, id`, active_only)
}

// By_id returns the service (not deleted), or nil.
func (t *Service_table) By_id(id int) (*Service_table, error) {
	return one(scan_service(PG.QueryRow(`SELECT `+service_columns+` FROM services WHERE id = $1 AND NOT deleted`, id)))
}

// By_code returns the service (not deleted) with that code, or nil.
func (t *Service_table) By_code(code string) (*Service_table, error) {
	return one(scan_service(PG.QueryRow(`SELECT `+service_columns+` FROM services WHERE code = $1 AND NOT deleted`, code)))
}

// Save creates (id 0) or updates a service. A code already used gives an
// error for which Is_unique_violation is true. It returns nil when updating
// one that doesn't exist.
func (t *Service_table) Save(s Service_table) (*Service_table, error) {
	return t.save_on(PG, s)
}

func (t *Service_table) save_on(q querier, s Service_table) (*Service_table, error) {
	if s.ID == 0 {
		return one(scan_service(q.QueryRow(`
			INSERT INTO services (code, name, active, sort_order, color, icon_asset_id)
			VALUES ($1, $2, $3, $4, $5, $6) RETURNING `+service_columns,
			s.Code, []byte(s.Name), s.Active, s.Sort_order, s.Color, s.Icon)))
	}
	return one(scan_service(q.QueryRow(`
		UPDATE services SET code = $2, name = $3, active = $4, sort_order = $5, color = $6, icon_asset_id = $7
		WHERE id = $1 AND NOT deleted RETURNING `+service_columns,
		s.ID, s.Code, []byte(s.Name), s.Active, s.Sort_order, s.Color, s.Icon)))
}

// Next_sort_order is the sort_order that puts a new service last.
func (t *Service_table) Next_sort_order() (int, error) {
	var n int
	err := PG.QueryRow(`SELECT COALESCE(MAX(sort_order) + 1, 0) FROM services WHERE NOT deleted`).Scan(&n)
	return n, err
}

// Waiting_count returns how many tickets wait for the service, all branches.
func (t *Service_table) Waiting_count(id int) (int, error) {
	return scan_int(PG.QueryRow(`SELECT count(*) FROM tickets WHERE service_id = $1 AND status = 'waiting'`, id))
}

// Delete removes the service. One that has tickets is kept for their
// history, hidden (deleted), and its code can be used again. It reports
// whether the service existed.
func (t *Service_table) Delete(id int) (bool, error) {
	res, err := PG.Exec(`
		UPDATE services SET deleted = TRUE, active = FALSE
		WHERE id = $1 AND NOT deleted AND EXISTS (SELECT 1 FROM tickets WHERE issue_service_id = $1 OR service_id = $1)`, id)
	if err != nil {
		return false, err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		return true, nil
	}
	res, err = PG.Exec(`DELETE FROM services WHERE id = $1 AND NOT deleted`, id)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}
