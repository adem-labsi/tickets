package handler

import (
	"errors"
	"net/http"
	"slices"
	"strconv"
	"time"

	"ticket/internal/catalog"
	"ticket/internal/db"
	"ticket/internal/queue"
	"ticket/internal/serializers"
)

// Issue gives a new ticket (kiosk, no auth): 201 with its position and
// estimated wait for printing. 409 branch_inactive, service_inactive,
// branch_closed (details {reason}: outsideHours | holiday, only with
// hours.enforce) or daily_limit_reached.
// POST /tickets {branch_id, service_id, priority_category_id?, lang?}
func (v *Ticket_view) Issue(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Branch_id            int    `json:"branch_id"`
		Service_id           int    `json:"service_id"`
		Priority_category_id *int   `json:"priority_category_id"`
		Lang                 string `json:"lang"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	b, err := db.Branch.By_id(body.Branch_id)
	if err != nil {
		internal_error(w, err)
		return
	}
	s, err := db.Service.By_id(body.Service_id)
	if err != nil {
		internal_error(w, err)
		return
	}
	var errs []error
	if b == nil {
		errs = append(errs, serializers.Field_error("branch_id", "unknown_reference", "no such branch"))
	}
	if s == nil {
		errs = append(errs, serializers.Field_error("service_id", "unknown_reference", "no such service"))
	}
	if body.Priority_category_id != nil {
		p, err := db.Priority_category.By_id(*body.Priority_category_id)
		if err != nil {
			internal_error(w, err)
			return
		}
		if p == nil || !p.Active {
			errs = append(errs, serializers.Field_error("priority_category_id", "unknown_reference", "no such active priority category"))
		}
	}
	if body.Lang != "" && !slices.Contains(catalog.Languages, body.Lang) {
		errs = append(errs, serializers.Field_error("lang", "not_in_options", "fr, en or ar"))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	if !b.Active {
		conflict(w, code_branch_inactive, "the branch is not active", nil)
		return
	}
	if !s.Active {
		conflict(w, code_service_inactive, "the service is closed", nil)
		return
	}
	if st := queue.Branch_status(*b, time.Now()); !st.Open {
		conflict(w, code_branch_closed, "the branch is closed", map[string]any{"reason": st.Reason})
		return
	}
	t, err := db.Ticket.Issue(b.ID, *s, body.Priority_category_id, body.Lang, queue.Day(*b), queue.Issue_rules(b.ID, s.ID))
	if errors.Is(err, db.Err_daily_limit) {
		conflict(w, code_daily_limit_reached, "the service issued its last ticket for today", nil)
		return
	}
	if err != nil {
		internal_error(w, err)
		return
	}
	if err := queue.Annotate_one(*b, t); err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusCreated, t)
}

// load_ticket returns the ticket if the user may see its branch.
func load_ticket(w http.ResponseWriter, req *http.Request) (*db.Ticket_table, *db.Branch_table, bool) {
	id, ok := path_id(w, req)
	if !ok {
		return nil, nil, false
	}
	t, err := db.Ticket.By_id(int64(id))
	if err != nil {
		internal_error(w, err)
		return nil, nil, false
	}
	if t == nil {
		not_found(w, "ticket not found")
		return nil, nil, false
	}
	b, ok := load_branch(w, current_user(req), t.Branch_id)
	if !ok {
		return nil, nil, false
	}
	return t, &b, true
}

// Get answers one ticket, with its position and estimated wait while waiting.
// GET /tickets/{id}
func (v *Ticket_view) Get(w http.ResponseWriter, req *http.Request) {
	t, b, ok := load_ticket(w, req)
	if !ok {
		return
	}
	if err := queue.Annotate_one(*b, t); err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusOK, t)
}

// List answers a page of the branch's tickets of today, in issue order.
// next_cursor (null on the last page) is passed back as cursor.
// GET /tickets?branch_id=&status=&service_id=&number=&limit=&cursor=
func (v *Ticket_view) List(w http.ResponseWriter, req *http.Request) {
	b, ok := resolve_branch(w, req)
	if !ok {
		return
	}
	q := req.URL.Query()
	service_id, ok := query_int(w, req, "service_id")
	if !ok {
		return
	}
	limit, ok := query_int(w, req, "limit")
	if !ok {
		return
	}
	if limit == 0 {
		limit = 100
	}
	var errs []error
	if limit > 500 {
		errs = append(errs, serializers.Field_error("limit", "out_of_range", "1-500"))
	}
	statuses := []string{db.Ticket_waiting, db.Ticket_called, db.Ticket_serving, db.Ticket_done, db.Ticket_missed, db.Ticket_cancelled}
	if st := q.Get("status"); st != "" && !slices.Contains(statuses, st) {
		errs = append(errs, serializers.Field_error("status", "not_in_options", "unknown status"))
	}
	var after int64
	if c := q.Get("cursor"); c != "" {
		n, err := strconv.ParseInt(c, 10, 64)
		if err != nil || n < 0 {
			errs = append(errs, serializers.Field_error("cursor", "invalid_value", "use next_cursor of the previous page"))
		}
		after = n
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	page, err := db.Ticket.List(db.Ticket_filter{Branch_id: b.ID, Day: queue.Day(b), Status: q.Get("status"),
		Service_id: service_id, Number: q.Get("number"), Limit: limit + 1, After_id: after})
	if err != nil {
		internal_error(w, err)
		return
	}
	var next *string
	if len(page) > limit {
		page = page[:limit]
		c := strconv.FormatInt(page[limit-1].ID, 10)
		next = &c
	}
	if err := annotate_waiting(b, page); err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusOK, struct {
		Items       []db.Ticket_table `json:"items"`
		Next_cursor *string           `json:"next_cursor"`
	}{page, next})
}

// annotate_waiting sets position and estimate on the waiting tickets.
func annotate_waiting(b db.Branch_table, tickets []db.Ticket_table) error {
	for i := range tickets {
		if tickets[i].Status == db.Ticket_waiting {
			if err := queue.Annotate_one(b, &tickets[i]); err != nil {
				return err
			}
		}
	}
	return nil
}

// Cancel cancels a waiting, called or missed ticket (reason manual): 409
// ticket_not_cancellable otherwise.
// POST /tickets/{id}/cancel  (branch_manager+)
func (v *Ticket_view) Cancel(w http.ResponseWriter, req *http.Request) {
	t, _, ok := load_ticket(w, req)
	if !ok {
		return
	}
	saved, err := db.Ticket.Cancel(t.ID)
	if errors.Is(err, db.Err_not_cancelable) {
		conflict(w, code_ticket_not_cancellable, "the ticket is "+t.Status, nil)
		return
	}
	if err != nil {
		internal_error(w, err)
		return
	}
	audit(req, "ticket.cancel", "ticket", int(t.ID), t, saved, t.Branch_id)
	write_json(w, http.StatusOK, saved)
}

// recent_call is a call as displays announce it (contract RecentCall).
type recent_call struct {
	Ticket_id      int64     `json:"ticket_id"`
	Number         string    `json:"number"`
	Service_id     int       `json:"service_id"`
	Counter_id     *int      `json:"counter_id"`
	Counter_number *int      `json:"counter_number"`
	Called_at      time.Time `json:"called_at"`
	Recall         bool      `json:"recall"`
}

func to_recent_call(t db.Ticket_table) recent_call {
	return recent_call{Ticket_id: t.ID, Number: t.Number, Service_id: t.Service_id, Counter_id: t.Counter_id,
		Counter_number: t.Counter_number, Called_at: *t.Called_at, Recall: t.Recall_count > 0}
}

// queue_summary is one service's queue in a branch (contract QueueSummary).
type queue_summary struct {
	Branch_id          int               `json:"branch_id"`
	Service_id         int               `json:"service_id"`
	Waiting_count      int               `json:"waiting_count"`
	Estimated_wait_sec *int              `json:"estimated_wait_sec"` // for a ticket issued now
	Next_tickets       []db.Ticket_table `json:"next_tickets"`
	Last_call          *recent_call      `json:"last_call"` // NULL = nobody called today
}

// recent_calls_limit is how many calls /live returns: a display announces
// the calls it didn't have in its previous read.
const recent_calls_limit = 20

// queues builds the queue summary of each active service of a branch, and
// the branch's recent calls.
func queues(b db.Branch_table, services []db.Service_table) ([]queue_summary, []recent_call, error) {
	calls, err := db.Ticket.Recent_calls(b.ID, queue.Day(b), recent_calls_limit)
	if err != nil {
		return nil, nil, err
	}
	recent := make([]recent_call, len(calls))
	for i, t := range calls {
		recent[i] = to_recent_call(t)
	}
	counts, err := db.Ticket.Waiting_counts(b.ID)
	if err != nil {
		return nil, nil, err
	}
	est, err := queue.New_estimator(b)
	if err != nil {
		return nil, nil, err
	}
	by_priority := queue.By_priority(b.ID)
	out := make([]queue_summary, 0, len(services))
	for _, s := range services {
		wait := est.Wait_sec(s.ID, counts[s.ID]+1)
		q := queue_summary{Branch_id: b.ID, Service_id: s.ID, Waiting_count: counts[s.ID], Estimated_wait_sec: &wait}
		if q.Next_tickets, err = db.Ticket.Waiting(b.ID, s.ID, by_priority, 20); err != nil {
			return nil, nil, err
		}
		est.Annotate(q.Next_tickets, 1)
		if i := slices.IndexFunc(recent, func(c recent_call) bool { return c.Service_id == s.ID }); i >= 0 {
			q.Last_call = &recent[i]
		}
		out = append(out, q)
	}
	return out, recent, nil
}

// Queues answers the queue summary of each active service of a branch.
// GET /queues?branch_id=
func (v *Ticket_view) Queues(w http.ResponseWriter, req *http.Request) {
	b, ok := resolve_branch(w, req)
	if !ok {
		return
	}
	services, err := db.Service.List(true)
	if err != nil {
		internal_error(w, err)
		return
	}
	q, _, err := queues(b, services)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, q)
}
