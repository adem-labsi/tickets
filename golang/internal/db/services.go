package db

import "time"

// Service_table is a row of the services table.
type Service_table struct {
	ID            int       `json:"id"`
	Prefix        string    `json:"prefix"` // ticket code letters, e.g. "A"
	Label         string    `json:"label"`
	Active        bool      `json:"active"`
	Sort_order    int       `json:"sort_order"`
	Color         string    `json:"color"`
	Icon_asset_id *int      `json:"icon_asset_id"` // NULL = no icon on the kiosk button
	Created_at    time.Time `json:"created_at"`
}

// Service gives access to the services table.
var Service Service_table

const service_columns = `id, prefix, label, active, sort_order, color, icon_asset_id, created_at`

func scan_service(row scanner) (Service_table, error) {
	var s Service_table
	err := row.Scan(&s.ID, &s.Prefix, &s.Label, &s.Active, &s.Sort_order, &s.Color, &s.Icon_asset_id, &s.Created_at)
	return s, err
}

// List_active returns the active services, in kiosk order.
func (t *Service_table) List_active() ([]Service_table, error) {
	return query_list(scan_service, `SELECT `+service_columns+` FROM services
		WHERE active ORDER BY sort_order, prefix, id`)
}

// By_id returns the service, or nil.
func (t *Service_table) By_id(id int64) (*Service_table, error) {
	return one(scan_service(PG.QueryRow(`SELECT `+service_columns+` FROM services WHERE id = $1`, id)))
}

// Create inserts s. A prefix already used by an active service gives an
// error for which Is_unique_violation is true.
func (t *Service_table) Create(s Service_table) (*Service_table, error) {
	return one(scan_service(PG.QueryRow(`
		INSERT INTO services (prefix, label, sort_order, color, icon_asset_id)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING `+service_columns, s.Prefix, s.Label, s.Sort_order, s.Color, s.Icon_asset_id)))
}

// Save writes every field of s. It returns nil when there is no such service.
func (t *Service_table) Save(s Service_table) (*Service_table, error) {
	return one(scan_service(PG.QueryRow(`
		UPDATE services SET prefix = $2, label = $3, active = $4, sort_order = $5, color = $6, icon_asset_id = $7
		WHERE id = $1
		RETURNING `+service_columns, s.ID, s.Prefix, s.Label, s.Active, s.Sort_order, s.Color, s.Icon_asset_id)))
}
