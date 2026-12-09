// Package queue has the queue rules (contract README sections 3-5):
// dispatch order (priority modes), wait estimates, numbering, opening
// hours, the missed-call policies, transfers, and the timed rules (grace
// expiry, automatic recalls, day close, retention).
package queue

import (
	"fmt"
	"log"
	"math"
	"time"

	"ticket/internal/db"
	"ticket/internal/settings"
)

// default_service_sec is the time one ticket is assumed to take before any
// ticket of the day was done (then the day's own average is used).
const default_service_sec = 300

// Location returns the time zone of a branch (UTC when unknown).
func Location(b db.Branch_table) *time.Location {
	if loc, err := time.LoadLocation(b.Timezone); err == nil {
		return loc
	}
	return time.UTC
}

// Day returns the branch's local date now, YYYY-MM-DD.
func Day(b db.Branch_table) string { return time.Now().In(Location(b)).Format("2006-01-02") }

// By_priority reports whether heavier priority categories are called first
// in the branch (priority.mode = categories).
func By_priority(branch_id int) bool {
	return settings.String("priority.mode", branch_id, 0) == "categories"
}

// Order returns how a counter of the branch serving service_ids (preferred
// first) calls its next ticket.
func Order(b db.Branch_table, service_ids []int) (db.Call_order, error) {
	order := db.Call_order{Service_ids: service_ids, By_priority: By_priority(b.ID)}
	if settings.String("priority.mode", b.ID, 0) == "ratio" {
		n, err := db.Ticket.Normal_calls_since_priority(b.ID, Day(b), service_ids)
		if err != nil {
			return order, err
		}
		order.Priority_first = n >= settings.Int("priority.ratio_normal_per_priority", b.ID, 0)
	}
	return order, nil
}

// Estimator estimates waiting times from today's service times and the
// open counters of a branch.
type Estimator struct {
	service_sec map[int]int // average seconds per ticket, per service
	day_average int
	open        map[int]int // open counters per service
}

// New_estimator reads the branch's figures of the day.
func New_estimator(b db.Branch_table) (*Estimator, error) {
	sec, err := db.Ticket.Service_seconds(b.ID, Day(b))
	if err != nil {
		return nil, err
	}
	open, err := db.Counter.Open_counts_by_service(b.ID)
	if err != nil {
		return nil, err
	}
	e := &Estimator{service_sec: sec, open: open, day_average: default_service_sec}
	if len(sec) > 0 {
		total := 0
		for _, s := range sec {
			total += s
		}
		e.day_average = total / len(sec)
	}
	return e, nil
}

// Wait_sec is the estimated wait of the ticket at position (1 = next) in a
// service's queue.
func (e *Estimator) Wait_sec(service_id, position int) int {
	per, ok := e.service_sec[service_id]
	if !ok {
		per = e.day_average
	}
	counters := max(e.open[service_id], 1)
	return int(math.Ceil(float64(position*per) / float64(counters)))
}

// Annotate sets position and estimated wait on waiting tickets listed in
// dispatch order, the first one at position first.
func (e *Estimator) Annotate(tickets []db.Ticket_table, first int) {
	for i := range tickets {
		pos := first + i
		wait := e.Wait_sec(tickets[i].Service_id, pos)
		tickets[i].Position, tickets[i].Estimated_wait_sec = &pos, &wait
	}
}

// Annotate_one sets position and estimated wait on one ticket, if waiting.
func Annotate_one(b db.Branch_table, t *db.Ticket_table) error {
	if t.Status != db.Ticket_waiting {
		return nil
	}
	pos, err := db.Ticket.Position_of(t.ID, By_priority(t.Branch_id))
	if err != nil || pos == 0 {
		return err
	}
	e, err := New_estimator(b)
	if err != nil {
		return err
	}
	wait := e.Wait_sec(t.Service_id, pos)
	t.Position, t.Estimated_wait_sec = &pos, &wait
	return nil
}

// Issue_rules returns the numbering settings of a service in a branch.
func Issue_rules(branch_id, service_id int) db.Issue_rules {
	return db.Issue_rules{
		Start_number: settings.Int("numbering.start_number", branch_id, service_id),
		Daily_reset:  settings.Bool("numbering.daily_reset", branch_id, service_id),
		Max_per_day:  settings.Int("numbering.max_per_day", branch_id, service_id),
		Digits:       settings.Int("numbering.digits", branch_id, service_id),
	}
}

// Status is whether a branch issues tickets now (GET /branches/{id}/status).
type Status struct {
	Branch_id   int       `json:"branch_id"`
	Open        bool      `json:"open"`
	Reason      *string   `json:"reason"` // outsideHours or holiday; NULL when open
	Enforced    bool      `json:"enforced"`
	Server_time time.Time `json:"server_time"`
	Local_time  string    `json:"local_time"` // HH:MM in the branch time zone
}

// Branch_status computes the status from hours.weekly, hours.holidays and
// hours.last_ticket_minutes_before_close in the branch time zone. With
// hours.enforce off the branch is always open.
func Branch_status(b db.Branch_table, now time.Time) Status {
	local := now.In(Location(b))
	st := Status{Branch_id: b.ID, Open: true, Enforced: settings.Bool("hours.enforce", b.ID, 0),
		Server_time: now, Local_time: local.Format("15:04")}
	closed := func(reason string) Status {
		st.Open, st.Reason = false, &reason
		return st
	}
	if !b.Active {
		return closed("outsideHours")
	}
	today := local.Format("2006-01-02")
	if holidays, ok := settings.Get("hours.holidays", b.ID, 0).([]any); ok {
		for _, h := range holidays {
			if m, ok := h.(map[string]any); ok && m["date"] == today {
				if !st.Enforced {
					return st
				}
				return closed("holiday")
			}
		}
	}
	weekly, _ := settings.Get("hours.weekly", b.ID, 0).(map[string]any)
	ranges, _ := weekly[fmt.Sprint(int(local.Weekday()))].([]any)
	last_ticket := time.Duration(settings.Int("hours.last_ticket_minutes_before_close", b.ID, 0)) * time.Minute
	clock := local.Format("15:04")
	for _, r := range ranges {
		m, _ := r.(map[string]any)
		from, _ := m["from"].(string)
		to, _ := m["to"].(string)
		end, err := time.Parse("15:04", to)
		if err != nil {
			continue
		}
		if clock >= from && clock < end.Add(-last_ticket).Format("15:04") {
			return st
		}
	}
	if !st.Enforced {
		return st
	}
	return closed("outsideHours")
}

// Miss applies missed_call.policy (service -> branch -> global) to the
// counter's current called ticket.
func Miss(counter db.Counter_table) (*db.Ticket_table, error) {
	return db.Ticket.On_current(counter.ID, []string{db.Ticket_called}, func(t *db.Ticket_table) (string, []any, error) {
		b, s := t.Branch_id, t.Service_id
		final := `status = 'missed', finished_at = now(), miss_count = miss_count + 1,
			auto_recall_left = 0, next_auto_recall_at = NULL`
		switch settings.String("missed_call.policy", b, s) {
		case "autoRecall":
			if t.Next_auto != nil {
				return final, nil, nil // pressed again during the automatic recalls
			}
			interval := settings.Int("missed_call.auto_recall_interval_sec", b, s)
			return `miss_count = miss_count + 1, auto_recall_left = $2,
				next_auto_recall_at = now() + $3 * interval '1 second'`,
				[]any{settings.Int("missed_call.auto_recall_count", b, s), interval}, nil
		case "grace":
			return `status = 'missed', miss_count = miss_count + 1,
				grace_until = now() + $2 * interval '1 minute'`,
				[]any{settings.Int("missed_call.grace_minutes", b, s)}, nil
		case "reinsert", "moveToEnd":
			if t.Requeue_count >= settings.Int("missed_call.max_requeues", b, s) {
				return final, nil, nil
			}
			at := time.Now()
			if settings.String("missed_call.policy", b, s) == "reinsert" {
				var err error
				at, err = db.Ticket.Queue_time_after(b, s, settings.Int("missed_call.reinsert_after", b, s), By_priority(b))
				if err != nil {
					return "", nil, err
				}
			}
			return `status = 'waiting', queued_at = $2, miss_count = miss_count + 1,
				requeue_count = requeue_count + 1, counter_id = NULL, agent_user_id = NULL`, []any{at}, nil
		default: // cancel
			return final, nil, nil
		}
	})
}

// Transfer moves the counter's current ticket (called or serving) to
// another service of the branch, at the front or back of its queue
// (position "" = transfer.position). It keeps its number.
func Transfer(counter db.Counter_table, to_service int, position string) (*db.Ticket_table, error) {
	return db.Ticket.On_current(counter.ID, []string{db.Ticket_called, db.Ticket_serving},
		func(t *db.Ticket_table) (string, []any, error) {
			if position == "" {
				position = settings.String("transfer.position", t.Branch_id, 0)
			}
			at := time.Now()
			if position == "front" {
				var err error
				if at, err = db.Ticket.Queue_front(t.Branch_id, to_service); err != nil {
					return "", nil, err
				}
			}
			return `status = 'waiting', service_id = $2, transferred_from_service_id = service_id, queued_at = $3,
				counter_id = NULL, agent_user_id = NULL, serving_at = NULL,
				auto_recall_left = 0, next_auto_recall_at = NULL`, []any{to_service, at}, nil
		})
}

// Start runs the timed rules in the background: grace expiry and automatic
// recalls every second, day close and retention every minute. Unserved
// tickets of past days are closed at start-up.
func Start() {
	tick()
	go func() {
		last_minute := time.Time{}
		for range time.Tick(time.Second) {
			if err := db.Ticket.Expire_grace(); err != nil {
				log.Println("queue: grace:", err)
			}
			auto_recalls()
			if time.Since(last_minute) >= time.Minute {
				last_minute = time.Now()
				tick()
			}
		}
	}()
}

func auto_recalls() {
	due, err := db.Ticket.Auto_recall_due()
	if err != nil {
		log.Println("queue: auto recall:", err)
		return
	}
	for _, t := range due {
		interval := time.Duration(settings.Int("missed_call.auto_recall_interval_sec", t.Branch_id, t.Service_id)) * time.Second
		if err := db.Ticket.Auto_recall(t.ID, interval); err != nil {
			log.Println("queue: auto recall:", err)
		}
	}
}

var purged string // the day retention last ran

// tick closes the day of each branch: once day_close.auto_close_time has
// passed (branch time zone), unserved tickets issued before that moment are
// cancelled, unless day_close.unserved_action = keep. Tickets of past days
// are always closed. It runs every minute and is idempotent, so a changed
// close time applies at once. Old tickets and audit entries are purged once
// a day.
func tick() {
	branches, err := db.Branch.List()
	if err != nil {
		log.Println("queue: day close:", err)
		return
	}
	for _, b := range branches {
		if settings.String("day_close.unserved_action", b.ID, 0) == "keep" {
			continue
		}
		loc := Location(b)
		now := time.Now().In(loc)
		day := now.Format("2006-01-02")
		var closed_at *time.Time
		if at, err := time.ParseInLocation("2006-01-02 15:04", day+" "+settings.String("day_close.auto_close_time", b.ID, 0), loc); err == nil && !now.Before(at) {
			closed_at = &at
		}
		n, err := db.Ticket.Close_day(b.ID, day, closed_at)
		if err != nil {
			log.Println("queue: day close:", err)
			continue
		}
		if n > 0 {
			log.Printf("queue: day close of branch %s: %d unserved tickets cancelled", b.Code, n)
		}
	}
	today := time.Now().Format("2006-01-02")
	if purged != today {
		purged = today
		if err := db.Ticket.Purge(settings.Int("retention.tickets_days", 0, 0)); err != nil {
			log.Println("queue: retention:", err)
		}
		if err := db.Audit.Purge(settings.Int("retention.audit_days", 0, 0)); err != nil {
			log.Println("queue: retention:", err)
		}
	}
}
