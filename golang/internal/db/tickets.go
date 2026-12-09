package db

import (
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// Ticket_table is a row of the tickets table.
type Ticket_table struct {
	ID                          int64      `json:"id"`
	Branch_id                   int        `json:"branch_id"`
	Number                      string     `json:"number"` // printed and shown, e.g. "A045"; kept after a transfer
	Service_id                  int        `json:"service_id"`
	Seq                         int        `json:"seq"` // daily sequence within the issuing service
	Priority_category_id        *int       `json:"priority_category_id"`
	Status                      string     `json:"status"`
	Issued_at                   time.Time  `json:"issued_at"`
	Called_at                   *time.Time `json:"called_at"` // last call
	Serving_at                  *time.Time `json:"serving_at"`
	Finished_at                 *time.Time `json:"finished_at"` // done, final missed or cancelled
	Counter_id                  *int       `json:"counter_id"`
	Agent_user_id               *int       `json:"agent_user_id"`
	Recall_count                int        `json:"recall_count"`
	Miss_count                  int        `json:"miss_count"`
	Grace_until                 *time.Time `json:"grace_until"`
	Transferred_from_service_id *int       `json:"transferred_from_service_id"`
	// Waiting tickets only (NULL otherwise), filled by the queue package.
	Position           *int `json:"position"`
	Estimated_wait_sec *int `json:"estimated_wait_sec"`

	Counter_number *int       `json:"-"`
	Issue_lang     string     `json:"-"`
	Cancel_reason  string     `json:"-"`
	First_called   *time.Time `json:"-"`
	Requeue_count  int        `json:"-"`
	Auto_left      int        `json:"-"`
	Next_auto      *time.Time `json:"-"`
}

// Ticket gives access to the tickets table.
var Ticket Ticket_table

// Ticket statuses (contract TicketStatus).
const (
	Ticket_waiting   = "waiting"
	Ticket_called    = "called"
	Ticket_serving   = "serving"
	Ticket_done      = "done"
	Ticket_missed    = "missed"
	Ticket_cancelled = "cancelled"
)

// Errors of the ticket rules; the handlers turn them into 409 codes.
var (
	Err_daily_limit    = errors.New("daily ticket limit reached")
	Err_not_callable   = errors.New("ticket can't be called")
	Err_no_current     = errors.New("the counter has no current ticket")
	Err_current_active = errors.New("the counter's current ticket is still called")
	Err_not_cancelable = errors.New("ticket can't be cancelled")
)

const ticket_columns = `t.id, t.branch_id, t.number, t.service_id, t.seq, t.priority_category_id, t.status,
	t.issued_at, t.called_at, t.serving_at, t.finished_at, t.counter_id, t.agent_user_id, t.recall_count,
	t.miss_count, t.grace_until, t.transferred_from_service_id, c.number, t.issue_lang, t.cancel_reason,
	t.first_called_at, t.requeue_count, t.auto_recall_left, t.next_auto_recall_at`

// select_ticket must be followed by a WHERE clause.
const select_ticket = `SELECT ` + ticket_columns + `
	FROM tickets t
	LEFT JOIN counters c ON c.id = t.counter_id
	LEFT JOIN priority_categories pc ON pc.id = t.priority_category_id `

func scan_ticket(row scanner) (Ticket_table, error) {
	var t Ticket_table
	err := row.Scan(&t.ID, &t.Branch_id, &t.Number, &t.Service_id, &t.Seq, &t.Priority_category_id, &t.Status,
		&t.Issued_at, &t.Called_at, &t.Serving_at, &t.Finished_at, &t.Counter_id, &t.Agent_user_id, &t.Recall_count,
		&t.Miss_count, &t.Grace_until, &t.Transferred_from_service_id, &t.Counter_number, &t.Issue_lang,
		&t.Cancel_reason, &t.First_called, &t.Requeue_count, &t.Auto_left, &t.Next_auto)
	return t, err
}

// Call_order says how waiting tickets are dispatched.
type Call_order struct {
	Service_ids []int // services, preferred first
	By_priority bool  // heavier priority categories first (priority.mode = categories)
	// Priority_first picks a ticket with a priority category before any
	// other (priority.mode = ratio, once enough normal tickets were called).
	Priority_first bool
}

// dispatch_order is the ORDER BY of the waiting queue; $n placeholders are
// the service ids array, by_priority and priority_first.
func dispatch_order(services, by_priority, priority_first string) string {
	return fmt.Sprintf(`ORDER BY
		CASE WHEN %[3]s AND t.priority_category_id IS NOT NULL THEN 0 ELSE 1 END,
		CASE WHEN %[2]s THEN -COALESCE(pc.weight, 0) ELSE 0 END,
		array_position(%[1]s, t.service_id::bigint),
		t.queued_at, t.id`, services, by_priority, priority_first)
}

// By_id returns the ticket, or nil.
func (t *Ticket_table) By_id(id int64) (*Ticket_table, error) {
	return one(scan_ticket(PG.QueryRow(select_ticket+`WHERE t.id = $1`, id)))
}

// Waiting returns the waiting tickets of a branch's service in dispatch
// order (limit <= 0: all).
func (t *Ticket_table) Waiting(branch_id, service_id int, by_priority bool, limit int) ([]Ticket_table, error) {
	q := select_ticket + `WHERE t.branch_id = $1 AND t.service_id = $2 AND t.status = 'waiting' ` +
		dispatch_order("ARRAY[$2::bigint]", "$3", "FALSE")
	if limit > 0 {
		q += fmt.Sprintf(" LIMIT %d", limit)
	}
	return query_list(scan_ticket, q, branch_id, service_id, by_priority)
}

// Position_of returns the place of a waiting ticket in its queue (1 =
// next), or 0 when it isn't waiting.
func (t *Ticket_table) Position_of(id int64, by_priority bool) (int, error) {
	pos, err := scan_int(PG.QueryRow(`
		SELECT pos FROM (
			SELECT t.id, row_number() OVER (`+dispatch_order("ARRAY[t.service_id::bigint]", "$2", "FALSE")+`) AS pos
			FROM tickets t LEFT JOIN priority_categories pc ON pc.id = t.priority_category_id
			WHERE (t.branch_id, t.service_id) = (SELECT branch_id, service_id FROM tickets WHERE id = $1)
			  AND t.status = 'waiting'
		) q WHERE id = $1`, id, by_priority))
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	return pos, err
}

// Waiting_counts returns the number of waiting tickets per service of a branch.
func (t *Ticket_table) Waiting_counts(branch_id int) (map[int]int, error) {
	return count_by(`SELECT service_id, count(*) FROM tickets
		WHERE branch_id = $1 AND status = 'waiting' GROUP BY service_id`, branch_id)
}

// Service_seconds returns, per service, the average time a ticket took at
// the counter today (call or start to done), over the last 20. Under 10 s
// is a mistake, not a service time.
func (t *Ticket_table) Service_seconds(branch_id int, day string) (map[int]int, error) {
	return count_by(`
		SELECT service_id, avg(sec)::int FROM (
			SELECT service_id, extract(epoch FROM finished_at - COALESCE(serving_at, called_at)) AS sec,
			       row_number() OVER (PARTITION BY service_id ORDER BY finished_at DESC) AS n
			FROM tickets
			WHERE branch_id = $1 AND issued_on = $2 AND status = 'done' AND called_at IS NOT NULL
			  AND finished_at - COALESCE(serving_at, called_at) >= interval '10 seconds'
		) last WHERE n <= 20 GROUP BY service_id`, branch_id, day)
}

// Recent_calls returns the last tickets called today in a branch, most
// recent call first.
func (t *Ticket_table) Recent_calls(branch_id int, day string, limit int) ([]Ticket_table, error) {
	return query_list(scan_ticket, select_ticket+`
		WHERE t.branch_id = $1 AND t.issued_on = $2 AND t.called_at IS NOT NULL
		ORDER BY t.called_at DESC LIMIT $3`, branch_id, day, limit)
}

// Ticket_filter selects tickets of a branch's day for List.
type Ticket_filter struct {
	Branch_id  int
	Day        string
	Status     string // "" = any
	Service_id int    // 0 = any
	Number     string // "" = any; prefix match, e.g. "A0"
	Limit      int
	After_id   int64 // cursor: tickets after this id
}

// List returns a page of a branch's tickets of the day, in issue order.
func (t *Ticket_table) List(f Ticket_filter) ([]Ticket_table, error) {
	return query_list(scan_ticket, select_ticket+`
		WHERE t.branch_id = $1 AND t.issued_on = $2 AND ($3 = '' OR t.status = $3)
		  AND ($4 = 0 OR t.service_id = $4) AND ($5 = '' OR t.number LIKE $5 || '%')
		  AND t.id > $6
		ORDER BY t.id LIMIT $7`, f.Branch_id, f.Day, f.Status, f.Service_id, f.Number, f.After_id, f.Limit)
}

// Issue_rules are the numbering settings of a service in a branch.
type Issue_rules struct {
	Start_number int  // first number of the day
	Daily_reset  bool // false: numbers go on from the previous day
	Max_per_day  int  // 0 = no limit
	Digits       int  // numbers wrap back to Start_number past this many digits
}

// Issue gives the next number of a service in a branch to a new waiting
// ticket. Two kiosks issuing at once never get the same number (one lock
// per branch and service). It returns Err_daily_limit when Max_per_day is
// reached. day is the branch's local date.
func (t *Ticket_table) Issue(branch_id int, service Service_table, priority_id *int, lang, day string, r Issue_rules) (*Ticket_table, error) {
	tx, err := PG.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`SELECT pg_advisory_xact_lock($1, $2)`, branch_id, service.ID); err != nil {
		return nil, err
	}
	// last = the service's last seq: today's, or ever when numbers don't
	// reset daily. 0 = none yet.
	var today, last int
	if err := tx.QueryRow(`
		SELECT (SELECT count(*) FROM tickets WHERE branch_id = $1 AND issue_service_id = $2 AND issued_on = $3),
		       COALESCE((SELECT seq FROM tickets
		                 WHERE branch_id = $1 AND issue_service_id = $2 AND (issued_on = $3 OR NOT $4)
		                 ORDER BY id DESC LIMIT 1), 0)`,
		branch_id, service.ID, day, r.Daily_reset).Scan(&today, &last); err != nil {
		return nil, err
	}
	if r.Max_per_day > 0 && today >= r.Max_per_day {
		return nil, Err_daily_limit
	}
	limit := 1
	for range r.Digits {
		limit *= 10
	}
	seq := last + 1
	if last == 0 || seq < r.Start_number || seq >= limit {
		seq = max(r.Start_number, 1)
	}
	number := fmt.Sprintf("%s%0*d", service.Code, r.Digits, seq)
	var id int64
	if err := tx.QueryRow(`
		INSERT INTO tickets (branch_id, issue_service_id, service_id, seq, number, issued_on, priority_category_id, issue_lang)
		VALUES ($1, $2, $2, $3, $4, $5, $6, $7) RETURNING id`,
		branch_id, service.ID, seq, number, day, priority_id, lang).Scan(&id); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return t.By_id(id)
}

// Normal_calls_since_priority returns how many tickets without priority of
// the services were called today since the last one with priority.
func (t *Ticket_table) Normal_calls_since_priority(branch_id int, day string, service_ids []int) (int, error) {
	return scan_int(PG.QueryRow(`
		SELECT count(*) FROM tickets
		WHERE branch_id = $1 AND issued_on = $2 AND service_id = ANY($3) AND first_called_at IS NOT NULL
		  AND priority_category_id IS NULL
		  AND first_called_at > COALESCE((
			SELECT max(first_called_at) FROM tickets
			WHERE branch_id = $1 AND issued_on = $2 AND service_id = ANY($3) AND priority_category_id IS NOT NULL
		  ), '-infinity')`, branch_id, day, Ints(service_ids)))
}

// current locks and returns the counter's current ticket (called or
// serving), or nil.
func current(tx *sql.Tx, counter_id int) (*Ticket_table, error) {
	return one(scan_ticket(tx.QueryRow(select_ticket+`
		WHERE t.id = (SELECT id FROM tickets WHERE counter_id = $1 AND status IN ('called', 'serving')
		              ORDER BY called_at DESC LIMIT 1 FOR UPDATE)`, counter_id)))
}

// in_tx runs f in a transaction and returns the ticket it names, re-read
// after the commit.
func in_tx(f func(tx *sql.Tx) (int64, error)) (*Ticket_table, error) {
	tx, err := PG.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	id, err := f(tx)
	if err != nil || id == 0 {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return Ticket.By_id(id)
}

// Call_next calls the counter's next waiting ticket. A current ticket that
// is serving is completed first; one still called gives
// Err_current_active. It returns nil when nobody waits.
func (t *Ticket_table) Call_next(counter Counter_table, agent_id *int, order Call_order) (*Ticket_table, error) {
	return in_tx(func(tx *sql.Tx) (int64, error) {
		cur, err := current(tx, counter.ID)
		if err != nil {
			return 0, err
		}
		if cur != nil && cur.Status == Ticket_called {
			return 0, Err_current_active
		}
		if cur != nil {
			if _, err := tx.Exec(`UPDATE tickets SET status = 'done', finished_at = now() WHERE id = $1`, cur.ID); err != nil {
				return 0, err
			}
		}
		var id int64
		err = tx.QueryRow(`
			UPDATE tickets SET status = 'called', counter_id = $2, agent_user_id = $3, called_at = now(),
			       first_called_at = COALESCE(first_called_at, now())
			WHERE id = (
				SELECT t.id FROM tickets t LEFT JOIN priority_categories pc ON pc.id = t.priority_category_id
				WHERE t.branch_id = $1 AND t.service_id = ANY($4) AND t.status = 'waiting'
				`+dispatch_order("$4", "$5", "$6")+`
				LIMIT 1 FOR UPDATE OF t SKIP LOCKED)
			RETURNING id`, counter.Branch_id, counter.ID, agent_id, Ints(order.Service_ids),
			order.By_priority, order.Priority_first).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return 0, nil
		}
		return id, err
	})
}

// Call_ticket calls a given ticket of the counter's branch: waiting, or
// missed within its grace period. Err_current_active when the counter's
// current ticket is still called, Err_not_callable for any other ticket.
func (t *Ticket_table) Call_ticket(counter Counter_table, agent_id *int, ticket_id int64) (*Ticket_table, error) {
	return in_tx(func(tx *sql.Tx) (int64, error) {
		cur, err := current(tx, counter.ID)
		if err != nil {
			return 0, err
		}
		if cur != nil && cur.Status == Ticket_called {
			return 0, Err_current_active
		}
		if cur != nil {
			if _, err := tx.Exec(`UPDATE tickets SET status = 'done', finished_at = now() WHERE id = $1`, cur.ID); err != nil {
				return 0, err
			}
		}
		res, err := tx.Exec(`
			UPDATE tickets SET status = 'called', counter_id = $2, agent_user_id = $3, called_at = now(),
			       first_called_at = COALESCE(first_called_at, now()), grace_until = NULL, finished_at = NULL
			WHERE id = $1 AND branch_id = $4
			  AND (status = 'waiting' OR (status = 'missed' AND grace_until > now()))`,
			ticket_id, counter.ID, agent_id, counter.Branch_id)
		if err != nil {
			return 0, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return 0, Err_not_callable
		}
		return ticket_id, nil
	})
}

// On_current applies change to the counter's current ticket if its status
// is one of statuses (Err_no_current otherwise). change gets the locked
// ticket and returns the SQL SET clause and its arguments ($2...; $1 is
// the ticket id).
func (t *Ticket_table) On_current(counter_id int, statuses []string,
	change func(cur *Ticket_table) (set string, args []any, err error)) (*Ticket_table, error) {
	return in_tx(func(tx *sql.Tx) (int64, error) {
		cur, err := current(tx, counter_id)
		if err != nil {
			return 0, err
		}
		if cur == nil || !contains(statuses, cur.Status) {
			return 0, Err_no_current
		}
		set, args, err := change(cur)
		if err != nil {
			return 0, err
		}
		if _, err := tx.Exec(`UPDATE tickets SET `+set+` WHERE id = $1`, append([]any{cur.ID}, args...)...); err != nil {
			return 0, err
		}
		return cur.ID, nil
	})
}

// Queue_time_after returns the queued_at that puts a ticket after the
// first n waiting tickets of a branch's service (now when fewer wait).
func (t *Ticket_table) Queue_time_after(branch_id, service_id, n int, by_priority bool) (time.Time, error) {
	if n <= 0 {
		return t.Queue_front(branch_id, service_id)
	}
	var at time.Time
	err := PG.QueryRow(`
		SELECT COALESCE((
			SELECT t.queued_at + interval '1 microsecond' FROM tickets t
			LEFT JOIN priority_categories pc ON pc.id = t.priority_category_id
			WHERE t.branch_id = $1 AND t.service_id = $2 AND t.status = 'waiting'
			`+dispatch_order("ARRAY[$2::bigint]", "$4", "FALSE")+`
			OFFSET $3 - 1 LIMIT 1), now())`, branch_id, service_id, n, by_priority).Scan(&at)
	return at, err
}

// Queue_front returns a queued_at before every waiting ticket of a
// branch's service.
func (t *Ticket_table) Queue_front(branch_id, service_id int) (time.Time, error) {
	var at time.Time
	err := PG.QueryRow(`
		SELECT COALESCE(min(queued_at) - interval '1 millisecond', now()) FROM tickets
		WHERE branch_id = $1 AND service_id = $2 AND status = 'waiting'`, branch_id, service_id).Scan(&at)
	return at, err
}

// Cancel cancels a waiting, called or missed ticket (reason manual).
func (t *Ticket_table) Cancel(id int64) (*Ticket_table, error) {
	return in_tx(func(tx *sql.Tx) (int64, error) {
		res, err := tx.Exec(`
			UPDATE tickets SET status = 'cancelled', cancel_reason = 'manual', finished_at = now(),
			       grace_until = NULL, auto_recall_left = 0, next_auto_recall_at = NULL
			WHERE id = $1 AND status IN ('waiting', 'called', 'missed')`, id)
		if err != nil {
			return 0, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return 0, Err_not_cancelable
		}
		return id, nil
	})
}

// Reset_queue cancels every waiting ticket of a branch's service (reason
// queueReset) and returns how many.
func (t *Ticket_table) Reset_queue(branch_id, service_id int) (int, error) {
	res, err := PG.Exec(`
		UPDATE tickets SET status = 'cancelled', cancel_reason = 'queueReset', finished_at = now()
		WHERE branch_id = $1 AND service_id = $2 AND status = 'waiting'`, branch_id, service_id)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return int(n), nil
}

// Close_day cancels (reason dayClose) a branch's unserved tickets issued
// before day, and those issued before closed_at (the day's close moment;
// nil = not reached yet). Unserved: waiting, called, or missed within a
// grace period. It returns how many.
func (t *Ticket_table) Close_day(branch_id int, day string, closed_at *time.Time) (int, error) {
	res, err := PG.Exec(`
		UPDATE tickets SET status = 'cancelled', cancel_reason = 'dayClose', finished_at = now(),
		       grace_until = NULL, auto_recall_left = 0, next_auto_recall_at = NULL
		WHERE branch_id = $1 AND (issued_on < $2 OR issued_at < $3)
		  AND (status IN ('waiting', 'called') OR (status = 'missed' AND grace_until IS NOT NULL))`,
		branch_id, day, closed_at)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return int(n), nil
}

// Expire_grace cancels (reason graceExpired) missed tickets whose grace
// period ended.
func (t *Ticket_table) Expire_grace() error {
	_, err := PG.Exec(`
		UPDATE tickets SET status = 'cancelled', cancel_reason = 'graceExpired', finished_at = now(), grace_until = NULL
		WHERE status = 'missed' AND grace_until <= now()`)
	return err
}

// Auto_recall_due returns the called tickets whose next automatic recall
// (missed-call policy autoRecall) is due.
func (t *Ticket_table) Auto_recall_due() ([]Ticket_table, error) {
	return query_list(scan_ticket, select_ticket+`
		WHERE t.status = 'called' AND t.next_auto_recall_at <= now()`)
}

// Auto_recall announces the ticket again (left > 0, next after interval)
// or, with no recall left, makes it a final missed.
func (t *Ticket_table) Auto_recall(id int64, interval time.Duration) error {
	_, err := PG.Exec(`
		UPDATE tickets SET
			called_at           = CASE WHEN auto_recall_left > 0 THEN now() ELSE called_at END,
			recall_count        = recall_count + CASE WHEN auto_recall_left > 0 THEN 1 ELSE 0 END,
			status              = CASE WHEN auto_recall_left > 0 THEN status ELSE 'missed' END,
			finished_at         = CASE WHEN auto_recall_left > 0 THEN NULL ELSE now() END,
			next_auto_recall_at = CASE WHEN auto_recall_left > 0 THEN now() + $2 * interval '1 second' ELSE NULL END,
			auto_recall_left    = GREATEST(auto_recall_left - 1, 0)
		WHERE id = $1 AND status = 'called' AND next_auto_recall_at IS NOT NULL`, id, interval.Seconds())
	return err
}

// Purge deletes tickets issued more than days ago (0 = keep forever).
func (t *Ticket_table) Purge(days int) error {
	if days <= 0 {
		return nil
	}
	_, err := PG.Exec(`DELETE FROM tickets WHERE issued_on < current_date - $1::int
		AND status IN ('done', 'missed', 'cancelled')`, days)
	return err
}

// Open_days returns, per branch with unserved tickets, the oldest day they
// were issued on (the day close cancels those of past days).
func (t *Ticket_table) Open_days() (map[int]string, error) {
	rows, err := PG.Query(`SELECT branch_id, min(issued_on)::text FROM tickets
		WHERE status IN ('waiting', 'called') OR (status = 'missed' AND grace_until IS NOT NULL)
		GROUP BY branch_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int]string{}
	for rows.Next() {
		var id int
		var day string
		if err := rows.Scan(&id, &day); err != nil {
			return nil, err
		}
		out[id] = day
	}
	return out, rows.Err()
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}
