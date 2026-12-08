// Package services lists the services tickets can be taken for.
package services

import (
	"net/http"
	"time"

	"ticket/internal/db"
	"ticket/internal/handler"
)

type Service struct {
	ID        int       `json:"id"`
	Prefix    string    `json:"prefix"`
	Label     string    `json:"label"`
	Active    bool      `json:"active"`
	CreatedAt time.Time `json:"created_at"`
}

// List returns the active services.
// GET /services
func List(w http.ResponseWriter, r *http.Request) {
	rows, err := db.PG.Query(`
		SELECT id, prefix, label, active, created_at FROM services
		WHERE active ORDER BY prefix, id`)
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	defer rows.Close()
	list := []Service{}
	for rows.Next() {
		var s Service
		if err := rows.Scan(&s.ID, &s.Prefix, &s.Label, &s.Active, &s.CreatedAt); err != nil {
			handler.InternalError(w, err)
			return
		}
		list = append(list, s)
	}
	if err := rows.Err(); err != nil {
		handler.InternalError(w, err)
		return
	}
	handler.WriteJSON(w, http.StatusOK, list)
}
