package db

import (
	"database/sql"
	"encoding/json"
	"time"

	"github.com/lib/pq"
)

// Counter_table is a row of the counters table, with the services it serves
// (preference order) and the ticket it is calling now.
type Counter_table struct {
	ID                int             `json:"id"`
	Branch_id         int             `json:"branch_id"`
	Number            int             `json:"number"` // shown and announced: "counter 3"
	Name              json.RawMessage `json:"name"`   // {fr, en, ar}
	Service_i_ds      []int64         `json:"service_ids"`
	Status            string          `json:"status"`            // closed, open, paused
	Current_ticket_id *int64          `json:"current_ticket_id"` // NULL = not calling anyone
	Agent_user_id     *int            `json:"agent_user_id"`     // NULL = nobody at the counter
	Active            bool            `json:"active"`
	Created_at        time.Time       `json:"created_at"`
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
	SELECT c.id, c.number, c.name, c.status, c.agent_user_id, c.active, c.created_at,
	       COALESCE((SELECT array_agg(cs.service_id ORDER BY cs.position)
	                 FROM counter_services cs WHERE cs.counter_id = c.id), '{}'),
	       (SELECT t.id FROM tickets t
	        WHERE t.counter_id = c.id AND t.status = 'called' AND t.issued_on = current_date
	        ORDER BY t.called_at DESC LIMIT 1)
	FROM counters c `

func scan_counter(row scanner) (Counter_table, error) {
	c := Counter_table{Branch_id: Main_branch_id}
	var services pq.Int64Array
	err := row.Scan(&c.ID, &c.Number, &c.Name, &c.Status, &c.Agent_user_id, &c.Active, &c.Created_at,
		&services, &c.Current_ticket_id)
	c.Service_i_ds = []int64(services)
	if c.Service_i_ds == nil {
		c.Service_i_ds = []int64{}
	}
	return c, err
}

// List returns the counters by number; active_only hides decommissioned ones.
func (t *Counter_table) List(active_only bool) ([]Counter_table, error) {
	return query_list(scan_counter, select_counter+`WHERE c.active OR NOT $1 ORDER BY c.number`, active_only)
}

// By_id returns the counter, or nil.
func (t *Counter_table) By_id(id int64) (*Counter_table, error) {
	return one(scan_counter(PG.QueryRow(select_counter+`WHERE c.id = $1`, id)))
}

// By_number returns the active counter with that number, or nil.
func (t *Counter_table) By_number(number int) (*Counter_table, error) {
	return one(scan_counter(PG.QueryRow(select_counter+`WHERE c.number = $1 AND c.active`, number)))
}

// Open_counts_by_service returns how many open counters serve each service.
func (t *Counter_table) Open_counts_by_service() (map[int]int, error) {
	rows, err := PG.Query(`
		SELECT cs.service_id, count(*) FROM counter_services cs
		JOIN counters c ON c.id = cs.counter_id
		WHERE c.active AND c.status = 'open'
		GROUP BY cs.service_id`)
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

// Save inserts (c.ID == 0) or updates a counter and replaces its services.
// A number already taken gives an error for which Is_unique_violation is
// true. It returns nil when updating a counter that doesn't exist.
func (t *Counter_table) Save(c Counter_table) (*Counter_table, error) {
	tx, err := PG.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	id := c.ID
	if id == 0 {
		err = tx.QueryRow(`INSERT INTO counters (number, name) VALUES ($1, $2) RETURNING id`,
			c.Number, []byte(c.Name)).Scan(&id)
	} else {
		var res sql.Result
		res, err = tx.Exec(`UPDATE counters SET number = $2, name = $3, active = $4 WHERE id = $1`,
			c.ID, c.Number, []byte(c.Name), c.Active)
		if err == nil {
			if n, _ := res.RowsAffected(); n == 0 {
				return nil, nil
			}
		}
	}
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(`DELETE FROM counter_services WHERE counter_id = $1`, id); err != nil {
		return nil, err
	}
	for i, sid := range c.Service_i_ds {
		if _, err := tx.Exec(`INSERT INTO counter_services (counter_id, service_id, position) VALUES ($1, $2, $3)`,
			id, sid, i); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return t.By_id(int64(id))
}

// Set_status opens, pauses or closes a counter. Opening sets the agent;
// closing clears it. It returns nil when there is no such active counter.
func (t *Counter_table) Set_status(id int64, status string, agent_user_id int) (*Counter_table, error) {
	res, err := PG.Exec(`
		UPDATE counters SET
			status        = $2,
			agent_user_id = CASE WHEN $2 = 'open' THEN $3::int
			                     WHEN $2 = 'closed' THEN NULL
			                     ELSE agent_user_id END
		WHERE id = $1 AND active`, id, status, agent_user_id)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, nil
	}
	return t.By_id(id)
}
