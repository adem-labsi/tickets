package db

import (
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/lib/pq"
)

// Ticket_table is a row of the tickets table, with its service's prefix and
// label and its counter's number.
type Ticket_table struct {
	ID                   int64      `json:"id"`
	Branch_id            int        `json:"branch_id"`
	Service_id           int        `json:"service_id"`
	Prefix               string     `json:"prefix"`
	Label                string     `json:"label"`
	Number               int        `json:"number"`
	Code                 string     `json:"code"` // what's printed and shown, e.g. "A-012"
	Status               string     `json:"status"`
	Priority_category_id int        `json:"priority_category_id"`
	Counter_id           *int       `json:"counter_id"`     // NULL until called
	Counter_number       *int       `json:"counter_number"` // NULL until called
	Recall_count         int        `json:"recall_count"`
	Created_at           time.Time  `json:"created_at"`
	Called_at            *time.Time `json:"called_at"`   // NULL until called
	Finished_at          *time.Time `json:"finished_at"` // NULL until served or skipped
	// Waiting tickets only (0 otherwise), filled by the queue package.
	Position           int `json:"position"`
	Estimated_wait_sec int `json:"estimated_wait_sec"`
}

// Ticket gives access to the tickets table.
var Ticket Ticket_table

// Ticket statuses.
const (
	Ticket_waiting = "waiting"
	Ticket_called  = "called"
	Ticket_served  = "served"
	Ticket_skipped = "skipped"
)

// Code_digits is how many digits a ticket code has (setting
// numbering.digits). The settings package sets it at startup.
var Code_digits = func() int { return 3 }

// Err_daily_limit is returned by Issue when the service issued its maximum
// number of tickets today.
var Err_daily_limit = errors.New("daily ticket limit reached")

// select_ticket must be followed by a WHERE clause; it joins the service,
// the counter and the priority category (pc.weight orders dispatch).
const select_ticket = `
	SELECT t.id, t.service_id, s.prefix, s.label, t.number, t.status, t.priority_category_id,
	       t.counter_id, c.number, t.recall_count, t.created_at, t.called_at, t.finished_at
	FROM tickets t
	JOIN services s ON s.id = t.service_id
	JOIN priority_categories pc ON pc.id = t.priority_category_id
	LEFT JOIN counters c ON c.id = t.counter_id `

// dispatch_order is the order waiting tickets are called in. $by_priority
// (a bool parameter, numbered by the caller) puts heavier categories first.
func dispatch_order(by_priority string) string {
	return fmt.Sprintf(`ORDER BY CASE WHEN %s THEN -pc.weight ELSE 0 END, t.id`, by_priority)
}

func scan_ticket(row scanner) (Ticket_table, error) {
	t := Ticket_table{Branch_id: Main_branch_id}
	err := row.Scan(&t.ID, &t.Service_id, &t.Prefix, &t.Label, &t.Number, &t.Status, &t.Priority_category_id,
		&t.Counter_id, &t.Counter_number, &t.Recall_count, &t.Created_at, &t.Called_at, &t.Finished_at)
	t.Code = fmt.Sprintf("%s-%0*d", t.Prefix, Code_digits(), t.Number)
	return t, err
}

// By_id returns the ticket, or nil if there is none.
func (t *Ticket_table) By_id(id int64) (*Ticket_table, error) {
	return one(scan_ticket(PG.QueryRow(select_ticket+`WHERE t.id = $1`, id)))
}

// Waiting returns today's waiting tickets of a service in dispatch order.
// limit <= 0 means all.
func (t *Ticket_table) Waiting(service_id int64, by_priority bool, limit int) ([]Ticket_table, error) {
	query := select_ticket + `
		WHERE t.service_id = $1 AND t.issued_on = current_date AND t.status = 'waiting' ` +
		dispatch_order("$2")
	if limit > 0 {
		query += fmt.Sprintf(" LIMIT %d", limit)
	}
	return query_list(scan_ticket, query, service_id, by_priority)
}

// Position_of returns the place of a waiting ticket in its service's queue
// (1 = next), or 0 when it isn't waiting.
func (t *Ticket_table) Position_of(id int64, by_priority bool) (int, error) {
	var pos int
	err := PG.QueryRow(`
		SELECT pos FROM (
			SELECT t.id, row_number() OVER (`+dispatch_order("$2")+`) AS pos
			FROM tickets t JOIN priority_categories pc ON pc.id = t.priority_category_id
			WHERE t.service_id = (SELECT service_id FROM tickets WHERE id = $1)
			  AND t.issued_on = current_date AND t.status = 'waiting'
		) q WHERE id = $1`, id, by_priority).Scan(&pos)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	return pos, err
}

// Waiting_counts returns today's number of waiting tickets per service id.
func (t *Ticket_table) Waiting_counts() (map[int]int, error) {
	return count_by(`
		SELECT service_id, count(*) FROM tickets
		WHERE issued_on = current_date AND status = 'waiting'
		GROUP BY service_id`)
}

// Service_seconds returns, per service, the average time a call took today
// (called to served), over the last 20 served tickets. Calls under 10 s
// are mistakes (served by error), not service times.
func (t *Ticket_table) Service_seconds() (map[int]int, error) {
	return count_by(`
		SELECT service_id, avg(sec)::int FROM (
			SELECT service_id, extract(epoch FROM finished_at - called_at) AS sec,
			       row_number() OVER (PARTITION BY service_id ORDER BY finished_at DESC) AS n
			FROM tickets
			WHERE issued_on = current_date AND status = 'served' AND called_at IS NOT NULL
			  AND finished_at - called_at >= interval '10 seconds'
		) last WHERE n <= 20
		GROUP BY service_id`)
}

func count_by(query string) (map[int]int, error) {
	rows, err := PG.Query(query)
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

// Recent_calls returns the last tickets called today, most recent call first.
func (t *Ticket_table) Recent_calls(limit int) ([]Ticket_table, error) {
	return query_list(scan_ticket, select_ticket+`
		WHERE t.issued_on = current_date AND t.called_at IS NOT NULL
		ORDER BY t.called_at DESC
		LIMIT $1`, limit)
}

// Issue_rules are the numbering settings of the service.
type Issue_rules struct {
	Start_number int  // first number of the day
	Daily_reset  bool // false: numbers go on from yesterday's
	Max_per_day  int  // 0 = no limit
	Digits       int  // numbers wrap back to Start_number past this many digits
}

// Issue gives the next number of a service to a new waiting ticket. Two
// kiosks issuing at once never get the same number (per-service lock).
// It returns Err_daily_limit when Max_per_day is reached.
func (t *Ticket_table) Issue(service_id int64, priority_id int64, rules Issue_rules) (*Ticket_table, error) {
	tx, err := PG.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`SELECT pg_advisory_xact_lock(1, $1::int)`, service_id); err != nil {
		return nil, err
	}

	// last = the service's last number: today's, or ever when numbers
	// don't reset daily. 0 = none yet.
	var today, last int
	if err := tx.QueryRow(`
		SELECT (SELECT count(*) FROM tickets WHERE service_id = $1 AND issued_on = current_date),
		       COALESCE((SELECT number FROM tickets
		                 WHERE service_id = $1 AND (issued_on = current_date OR NOT $2)
		                 ORDER BY id DESC LIMIT 1), 0)`,
		service_id, rules.Daily_reset).Scan(&today, &last); err != nil {
		return nil, err
	}
	if rules.Max_per_day > 0 && today >= rules.Max_per_day {
		return nil, Err_daily_limit
	}
	next := last + 1
	limit := 1
	for range rules.Digits {
		limit *= 10
	}
	if last == 0 || next < rules.Start_number || next >= limit {
		next = rules.Start_number
		if next == 0 {
			next = 1 // 0 isn't a ticket number
		}
	}

	var id int64
	if err := tx.QueryRow(`
		INSERT INTO tickets (service_id, number, priority_category_id) VALUES ($1, $2, $3)
		RETURNING id`, service_id, next, priority_id).Scan(&id); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return t.By_id(id)
}

// Call_order says which waiting ticket a counter calls next.
type Call_order struct {
	Service_i_ds []int64 // the counter's services, preferred first
	By_priority  bool    // heavier priority categories first (priority.mode = categories)
	// Priority_first picks a priority ticket (category other than normal)
	// before any other, when there is one (priority.mode = ratio, once
	// enough normal tickets were called in a row).
	Priority_first bool
}

// Call_next calls the next waiting ticket of order's services to the
// counter. Two counters calling at once never get the same ticket
// (FOR UPDATE SKIP LOCKED). It returns nil when nobody is waiting.
func (t *Ticket_table) Call_next(counter_id int, order Call_order) (*Ticket_table, error) {
	var id int64
	err := PG.QueryRow(`
		UPDATE tickets SET status = 'called', counter_id = $2, called_at = now()
		WHERE id = (
			SELECT t.id FROM tickets t
			JOIN priority_categories pc ON pc.id = t.priority_category_id
			WHERE t.service_id = ANY($1) AND t.issued_on = current_date AND t.status = 'waiting'
			ORDER BY
				CASE WHEN $4 AND t.priority_category_id <> 1 THEN 0 ELSE 1 END,
				CASE WHEN $3 THEN -pc.weight ELSE 0 END,
				array_position($1, t.service_id::bigint),
				t.id
			LIMIT 1
			FOR UPDATE OF t SKIP LOCKED
		)
		RETURNING id`, pq.Int64Array(order.Service_i_ds), counter_id, order.By_priority, order.Priority_first).Scan(&id)
	if p, err := one(id, err); p == nil || err != nil {
		return nil, err
	}
	return t.By_id(id)
}

// Normal_calls_since_priority returns how many normal tickets of the services
// were called today since the last priority one.
func (t *Ticket_table) Normal_calls_since_priority(service_i_ds []int64) (int, error) {
	var n int
	err := PG.QueryRow(`
		SELECT count(*) FROM tickets
		WHERE service_id = ANY($1) AND issued_on = current_date AND called_at IS NOT NULL
		  AND priority_category_id = 1
		  AND called_at > COALESCE((
			SELECT max(called_at) FROM tickets
			WHERE service_id = ANY($1) AND issued_on = current_date AND priority_category_id <> 1
		  ), '-infinity')`, pq.Int64Array(service_i_ds)).Scan(&n)
	return n, err
}

// Recall calls a called ticket again: called_at moves, so displays show and
// announce it once more. It returns nil when the ticket isn't called.
func (t *Ticket_table) Recall(id int64) (*Ticket_table, error) {
	return t.update_called(id, `UPDATE tickets SET called_at = now(), recall_count = recall_count + 1
		WHERE id = $1 AND status = 'called'`)
}

// Finish marks a called ticket served or skipped. It returns nil when the
// ticket isn't called.
func (t *Ticket_table) Finish(id int64, status string) (*Ticket_table, error) {
	return t.update_called(id, `UPDATE tickets SET status = $2, finished_at = now()
		WHERE id = $1 AND status = 'called'`, status)
}

func (t *Ticket_table) update_called(id int64, query string, args ...any) (*Ticket_table, error) {
	res, err := PG.Exec(query, append([]any{id}, args...)...)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, nil
	}
	return t.By_id(id)
}
