// Package queue has the queue rules: dispatch order (priority modes),
// position and wait estimates of waiting tickets, numbering, and whether
// the branch is open to issue tickets.
package queue

import (
	"fmt"
	"math"
	"time"

	"ticket/internal/db"
	"ticket/internal/settings"
)

// default_service_sec is the time one ticket is assumed to take before any
// ticket of the day was served (then the day's own average is used).
const default_service_sec = 300

// By_priority reports whether heavier priority categories are called first
// (setting priority.mode = categories).
func By_priority() bool {
	return settings.String("priority.mode", 0) == "categories"
}

// Order returns how a counter serving service_i_ds (preferred first) calls
// its next ticket.
func Order(service_i_ds []int64) (db.Call_order, error) {
	order := db.Call_order{Service_i_ds: service_i_ds, By_priority: By_priority()}
	if settings.String("priority.mode", 0) == "ratio" {
		n, err := db.Ticket.Normal_calls_since_priority(service_i_ds)
		if err != nil {
			return order, err
		}
		order.Priority_first = n >= settings.Int("priority.ratio_normal_per_priority", 0)
	}
	return order, nil
}

// Estimator estimates waiting times from today's service times and the
// open counters.
type Estimator struct {
	service_sec map[int]int // average seconds per ticket, per service
	day_average int
	open        map[int]int // open counters per service
}

// New_estimator reads today's figures.
func New_estimator() (*Estimator, error) {
	sec, err := db.Ticket.Service_seconds()
	if err != nil {
		return nil, err
	}
	open, err := db.Counter.Open_counts_by_service()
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
// dispatch order (as db.Ticket.Waiting returns them), starting at first.
func (e *Estimator) Annotate(tickets []db.Ticket_table, first int) {
	for i := range tickets {
		tickets[i].Position = first + i
		tickets[i].Estimated_wait_sec = e.Wait_sec(tickets[i].Service_id, first+i)
	}
}

// Annotate_one sets position and estimated wait on one ticket, if waiting.
func Annotate_one(t *db.Ticket_table) error {
	if t.Status != db.Ticket_waiting {
		return nil
	}
	pos, err := db.Ticket.Position_of(t.ID, By_priority())
	if err != nil {
		return err
	}
	e, err := New_estimator()
	if err != nil {
		return err
	}
	t.Position = pos
	t.Estimated_wait_sec = e.Wait_sec(t.Service_id, pos)
	return nil
}

// Issue_rules returns the numbering settings of a service.
func Issue_rules(service_id int) db.Issue_rules {
	return db.Issue_rules{
		Start_number: settings.Int("numbering.start_number", service_id),
		Daily_reset:  settings.Bool("numbering.daily_reset", service_id),
		Max_per_day:  settings.Int("numbering.max_per_day", service_id),
		Digits:       settings.Int("numbering.digits", service_id),
	}
}

// Closed returns why the branch issues no ticket now ("" when open):
// "holiday", "closed_today", "before_opening", "after_closing". Only when
// hours.enforce is on.
func Closed(now time.Time, timezone string) string {
	if !settings.Bool("hours.enforce", 0) {
		return ""
	}
	if loc, err := time.LoadLocation(timezone); err == nil {
		now = now.In(loc)
	}
	today := now.Format("2006-01-02")
	if holidays, ok := settings.Get("hours.holidays", 0).([]any); ok {
		for _, h := range holidays {
			if m, ok := h.(map[string]any); ok && m["date"] == today {
				return "holiday"
			}
		}
	}
	weekly, _ := settings.Get("hours.weekly", 0).(map[string]any)
	ranges, _ := weekly[fmt.Sprint(int(now.Weekday()))].([]any)
	if len(ranges) == 0 {
		return "closed_today"
	}
	last_ticket := time.Duration(settings.Int("hours.last_ticket_minutes_before_close", 0)) * time.Minute
	clock := now.Format("15:04")
	before := true
	for _, r := range ranges {
		m, _ := r.(map[string]any)
		from, _ := m["from"].(string)
		to, _ := m["to"].(string)
		end, err := time.Parse("15:04", to)
		if err != nil {
			continue
		}
		last_issue := end.Add(-last_ticket).Format("15:04")
		if clock >= from && clock < last_issue {
			return ""
		}
		if clock >= from {
			before = false
		}
	}
	if before {
		return "before_opening"
	}
	return "after_closing"
}
