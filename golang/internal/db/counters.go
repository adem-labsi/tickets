package db

import (
	"encoding/json"

	"github.com/lib/pq"
)

// Counter_table is a row of the counters table, with the services it serves
// (preference order) and the ticket it is handling now.
type Counter_table struct {
	ID                int             `json:"id"`
	Branch_id         int             `json:"branch_id"`
	Number            int             `json:"number"` // shown and announced: "counter 3"
	Name              json.RawMessage `json:"name"`   // {fr, en?, ar?}
	Service_ids       []int           `json:"service_ids"`
	Status            string          `json:"status"`            // closed, open, paused
	Current_ticket_id *int64          `json:"current_ticket_id"` // called or serving; NULL = none
	Agent_user_id     *int            `json:"agent_user_id"`     // NULL = nobody at the counter
	Active            bool            `json:"active"`
}

// Counter gives access to the counters table.
var Counter Counter_table

// Counter statuses.
const (
	Counter_closed = "closed"
	Counter_open   = "open"
	Counter_paused = "paused"
)

const select_counter = `
	SELECT c.id, c.branch_id, c.number, c.name, c.status, c.agent_user_id, c.active,
	       COALESCE((SELECT array_agg(cs.service_id ORDER BY cs.position)
	                 FROM counter_services cs WHERE cs.counter_id = c.id), '{}'),
	       (SELECT t.id FROM tickets t
	        WHERE t.counter_id = c.id AND t.status IN ('called', 'serving')
	        ORDER BY t.called_at DESC LIMIT 1)
	FROM counters c `

func scan_counter(row scanner) (Counter_table, error) {
	var c Counter_table
	var services pq.Int64Array
	err := row.Scan(&c.ID, &c.Branch_id, &c.Number, &c.Name, &c.Status, &c.Agent_user_id, &c.Active,
		&services, &c.Current_ticket_id)
	c.Service_ids = from_ints(services)
	return c, err
}

// List returns the counters of a branch by number; active_only hides the
// decommissioned ones.
func (t *Counter_table) List(branch_id int, active_only bool) ([]Counter_table, error) {
	return query_list(scan_counter, select_counter+`
		WHERE c.branch_id = $1 AND NOT c.deleted AND (c.active OR NOT $2) ORDER BY c.number`, branch_id, active_only)
}

// By_id returns the counter, or nil.
func (t *Counter_table) By_id(id int) (*Counter_table, error) {
	return one(scan_counter(PG.QueryRow(select_counter+`WHERE c.id = $1 AND NOT c.deleted`, id)))
}

// Open_counts_by_service returns how many open counters of the branch serve
// each service.
func (t *Counter_table) Open_counts_by_service(branch_id int) (map[int]int, error) {
	return count_by(`
		SELECT cs.service_id, count(*) FROM counter_services cs
		JOIN counters c ON c.id = cs.counter_id
		WHERE c.branch_id = $1 AND c.active AND NOT c.deleted AND c.status = 'open'
		GROUP BY cs.service_id`, branch_id)
}

// Save creates (c.ID 0) or updates a counter and replaces its services. A
// number already used in the branch gives an error for which
// Is_unique_violation is true. It returns nil when updating one that
// doesn't exist.
func (t *Counter_table) Save(c Counter_table) (*Counter_table, error) {
	tx, err := PG.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	id := c.ID
	if id == 0 {
		err = tx.QueryRow(`
			INSERT INTO counters (branch_id, number, name, agent_user_id, active) VALUES ($1, $2, $3, $4, $5)
			RETURNING id`, c.Branch_id, c.Number, []byte(c.Name), c.Agent_user_id, c.Active).Scan(&id)
		if err != nil {
			return nil, err
		}
	} else {
		res, err := tx.Exec(`
			UPDATE counters SET number = $2, name = $3, agent_user_id = $4, active = $5
			WHERE id = $1 AND NOT deleted`, id, c.Number, []byte(c.Name), c.Agent_user_id, c.Active)
		if err != nil {
			return nil, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil, nil
		}
	}
	if _, err := tx.Exec(`DELETE FROM counter_services WHERE counter_id = $1`, id); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(`
		INSERT INTO counter_services (counter_id, service_id, position)
		SELECT $1, s, o - 1 FROM unnest($2::int[]) WITH ORDINALITY AS x(s, o)`, id, Ints(c.Service_ids)); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return t.By_id(id)
}

// Set_status opens, pauses or closes a counter. Opening sets the agent
// (agent_id, or the current one when 0); closing clears it. It returns nil
// when there is no such counter.
func (t *Counter_table) Set_status(id int, status string, agent_id int) (*Counter_table, error) {
	res, err := PG.Exec(`
		UPDATE counters SET
			status        = $2,
			agent_user_id = CASE WHEN $2 = 'open' AND $3 > 0 THEN $3
			                     WHEN $2 = 'closed' THEN NULL
			                     ELSE agent_user_id END
		WHERE id = $1 AND NOT deleted`, id, status, agent_id)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, nil
	}
	return t.By_id(id)
}

// Delete removes a counter. One that served tickets is kept for their
// history, hidden (deleted). It reports whether the counter existed.
func (t *Counter_table) Delete(id int) (bool, error) {
	res, err := PG.Exec(`
		UPDATE counters SET deleted = TRUE, active = FALSE
		WHERE id = $1 AND NOT deleted AND EXISTS (SELECT 1 FROM tickets WHERE counter_id = $1)`, id)
	if err != nil {
		return false, err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		return true, nil
	}
	res, err = PG.Exec(`DELETE FROM counters WHERE id = $1 AND NOT deleted`, id)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// count_by runs a "SELECT id, count" query.
func count_by(query string, args ...any) (map[int]int, error) {
	rows, err := PG.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	counts := map[int]int{}
	for rows.Next() {
		var id, n int
		if err := rows.Scan(&id, &n); err != nil {
			return nil, err
		}
		counts[id] = n
	}
	return counts, rows.Err()
}
