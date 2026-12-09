package db

import "time"

// ServiceTable is a row of the services table.
type ServiceTable struct {
	ID        int       `json:"id"`
	Prefix    string    `json:"prefix"`
	Label     string    `json:"label"`
	Active    bool      `json:"active"`
	CreatedAt time.Time `json:"created_at"`
}

// Service gives access to the services table.
var Service ServiceTable

func scanService(row scanner) (ServiceTable, error) {
	var s ServiceTable
	err := row.Scan(&s.ID, &s.Prefix, &s.Label, &s.Active, &s.CreatedAt)
	return s, err
}

// ListActive returns the active services, by prefix.
func (t *ServiceTable) ListActive() ([]ServiceTable, error) {
	return queryList(scanService, `
		SELECT id, prefix, label, active, created_at FROM services
		WHERE active ORDER BY prefix, id`)
}
