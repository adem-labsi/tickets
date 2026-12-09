package db

import (
	"fmt"
	"time"
)

// TicketTable is a row of the tickets table, with its service's prefix and label.
type TicketTable struct {
	ID          int64      `json:"id"`
	ServiceID   int        `json:"service_id"`
	Prefix      string     `json:"prefix"`
	Label       string     `json:"label"`
	Number      int        `json:"number"`
	Code        string     `json:"code"` // what's printed and shown, e.g. "A-012"
	Status      string     `json:"status"`
	Counter     *int       `json:"counter"`
	RecallCount int        `json:"recall_count"`
	CreatedAt   time.Time  `json:"created_at"`
	CalledAt    *time.Time `json:"called_at"`
	FinishedAt  *time.Time `json:"finished_at"`
}

// Ticket gives access to the tickets table.
var Ticket TicketTable

// Ticket statuses.
const (
	TicketWaiting = "waiting"
	TicketCalled  = "called"
	TicketServed  = "served"
	TicketSkipped = "skipped"
)

// selectTicket must be followed by a WHERE clause; it joins the service.
const selectTicket = `
	SELECT t.id, t.service_id, s.prefix, s.label, t.number, t.status, t.counter,
	       t.recall_count, t.created_at, t.called_at, t.finished_at
	FROM tickets t JOIN services s ON s.id = t.service_id `

func scanTicket(row scanner) (TicketTable, error) {
	var t TicketTable
	err := row.Scan(&t.ID, &t.ServiceID, &t.Prefix, &t.Label, &t.Number, &t.Status,
		&t.Counter, &t.RecallCount, &t.CreatedAt, &t.CalledAt, &t.FinishedAt)
	t.Code = fmt.Sprintf("%s-%03d", t.Prefix, t.Number)
	return t, err
}

// ByID returns the ticket, or nil if there is none.
func (t *TicketTable) ByID(id int64) (*TicketTable, error) {
	return one(scanTicket(PG.QueryRow(selectTicket+`WHERE t.id = $1`, id)))
}

// Waiting returns today's first waiting tickets of a service, oldest first.
// limit <= 0 means all.
func (t *TicketTable) Waiting(serviceID int64, limit int) ([]TicketTable, error) {
	query := selectTicket + `
		WHERE t.service_id = $1 AND t.issued_on = current_date AND t.status = 'waiting'
		ORDER BY t.id`
	if limit > 0 {
		query += fmt.Sprintf(" LIMIT %d", limit)
	}
	return queryList(scanTicket, query, serviceID)
}

// WaitingCounts returns today's number of waiting tickets per service id.
func (t *TicketTable) WaitingCounts() (map[int]int, error) {
	rows, err := PG.Query(`
		SELECT service_id, count(*) FROM tickets
		WHERE issued_on = current_date AND status = 'waiting'
		GROUP BY service_id`)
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

// RecentCalls returns the last tickets called today, most recent call first.
func (t *TicketTable) RecentCalls(limit int) ([]TicketTable, error) {
	return queryList(scanTicket, selectTicket+`
		WHERE t.issued_on = current_date AND t.called_at IS NOT NULL
		ORDER BY t.called_at DESC
		LIMIT $1`, limit)
}

// CallNext marks the oldest waiting ticket of the service as called at the
// given counter. Two counters calling at once never get the same ticket
// (FOR UPDATE SKIP LOCKED). It returns nil when the queue is empty.
func (t *TicketTable) CallNext(serviceID int64, counter int) (*TicketTable, error) {
	var id int64
	err := PG.QueryRow(`
		UPDATE tickets SET status = 'called', counter = $2, called_at = now()
		WHERE id = (
			SELECT id FROM tickets
			WHERE service_id = $1 AND issued_on = current_date AND status = 'waiting'
			ORDER BY id
			LIMIT 1
			FOR UPDATE SKIP LOCKED
		)
		RETURNING id`, serviceID, counter).Scan(&id)
	if p, err := one(id, err); p == nil || err != nil {
		return nil, err
	}
	return t.ByID(id)
}

// Recall calls a called ticket again: called_at moves, so displays show and
// announce it once more. It returns nil when the ticket isn't called.
func (t *TicketTable) Recall(id int64) (*TicketTable, error) {
	res, err := PG.Exec(`
		UPDATE tickets SET called_at = now(), recall_count = recall_count + 1
		WHERE id = $1 AND status = 'called'`, id)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, nil
	}
	return t.ByID(id)
}

// Finish marks a called ticket served or skipped. It returns nil when the
// ticket isn't called.
func (t *TicketTable) Finish(id int64, status string) (*TicketTable, error) {
	res, err := PG.Exec(`
		UPDATE tickets SET status = $2, finished_at = now()
		WHERE id = $1 AND status = 'called'`, id, status)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, nil
	}
	return t.ByID(id)
}
