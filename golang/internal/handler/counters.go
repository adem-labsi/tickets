package handler

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"

	"ticket/internal/auth"
	"ticket/internal/db"
	"ticket/internal/queue"
	"ticket/internal/serializers"
	"ticket/internal/settings"
)

// List answers the counters of a branch.
// GET /counters?branch_id=
func (v *Counter_view) List(w http.ResponseWriter, req *http.Request) {
	b, ok := resolve_branch(w, req)
	if !ok {
		return
	}
	list, err := db.Counter.List(b.ID, false)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, list)
}

// load_counter returns the counter if the user may see its branch (404 /
// 403 written otherwise).
func load_counter(w http.ResponseWriter, req *http.Request) (*db.Counter_table, bool) {
	id, ok := path_id(w, req)
	if !ok {
		return nil, false
	}
	c, err := db.Counter.By_id(id)
	if err != nil {
		internal_error(w, err)
		return nil, false
	}
	if c == nil {
		not_found(w, "counter not found")
		return nil, false
	}
	if !can_access(current_user(req), c.Branch_id) {
		forbidden(w, "no access to this branch")
		return nil, false
	}
	return c, true
}

// Get answers one counter.
// GET /counters/{id}
func (v *Counter_view) Get(w http.ResponseWriter, req *http.Request) {
	if c, ok := load_counter(w, req); ok {
		write_json(w, http.StatusOK, c)
	}
}

type counter_body struct {
	Branch_id     *int            `json:"branch_id"`
	Number        *int            `json:"number"`
	Name          json.RawMessage `json:"name"`
	Service_ids   []int           `json:"service_ids"`
	Agent_user_id json.RawMessage `json:"agent_user_id"` // user id or null
	Active        *bool           `json:"active"`
}

func (v *Counter_view) save(w http.ResponseWriter, req *http.Request, c db.Counter_table, body counter_body) {
	before := c
	var errs []error
	if body.Number != nil {
		c.Number = *body.Number
	}
	if c.Number < 1 || c.Number > 999 {
		errs = append(errs, serializers.Field_error("number", "out_of_range", "must be 1-999"))
	}
	if body.Name != nil {
		c.Name = body.Name
	}
	if c.Name == nil {
		c.Name = json.RawMessage(fmt.Sprintf(`{"fr": "Guichet %d", "en": "Counter %d", "ar": "الشباك %d"}`, c.Number, c.Number, c.Number))
	}
	errs = append(errs, i18n_name("name", c.Name, 60))
	if body.Service_ids != nil {
		c.Service_ids = body.Service_ids
	}
	if len(c.Service_ids) == 0 {
		errs = append(errs, serializers.Field_error("service_ids", "required", "at least one service"))
	}
	seen := map[int]bool{}
	for i, id := range c.Service_ids {
		path := "service_ids." + itoa(i)
		s, err := db.Service.By_id(id)
		if err != nil {
			internal_error(w, err)
			return
		}
		if s == nil {
			errs = append(errs, serializers.Field_error(path, "unknown_reference", "no such service"))
		}
		if seen[id] {
			errs = append(errs, serializers.Field_error(path, "duplicate_item", "listed twice"))
		}
		seen[id] = true
	}
	if body.Agent_user_id != nil {
		c.Agent_user_id = nil
		if !is_null(body.Agent_user_id) {
			var id int
			if json.Unmarshal(body.Agent_user_id, &id) != nil {
				errs = append(errs, serializers.Field_error("agent_user_id", "invalid_type", "must be a user id or null"))
			} else if u, err := db.User.By_id(id); err != nil {
				internal_error(w, err)
				return
			} else if u == nil {
				errs = append(errs, serializers.Field_error("agent_user_id", "unknown_reference", "no such user"))
			} else {
				c.Agent_user_id = &id
			}
		}
	}
	if body.Active != nil {
		c.Active = *body.Active
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	saved, err := db.Counter.Save(c)
	if db.Is_unique_violation(err) {
		conflict(w, code_duplicate_number, "another counter of the branch has this number", nil)
		return
	}
	if err != nil {
		internal_error(w, err)
		return
	}
	if saved == nil {
		not_found(w, "counter not found")
		return
	}
	if c.ID == 0 {
		audit(req, "counter.create", "counter", saved.ID, nil, saved, saved.Branch_id)
		write_json(w, http.StatusCreated, saved)
		return
	}
	audit(req, "counter.update", "counter", saved.ID, before, saved, saved.Branch_id)
	write_json(w, http.StatusOK, saved)
}

// Create adds a counter.
// POST /counters {branch_id, number, service_ids, name?, agent_user_id?, active?}
func (v *Counter_view) Create(w http.ResponseWriter, req *http.Request) {
	var body counter_body
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if body.Branch_id == nil {
		invalid_field(w, "branch_id", "required", "missing")
		return
	}
	b, ok := load_branch(w, current_user(req), *body.Branch_id)
	if !ok {
		return
	}
	if body.Number == nil {
		invalid_field(w, "number", "required", "missing")
		return
	}
	v.save(w, req, db.Counter_table{Branch_id: b.ID, Active: true}, body)
}

// Update changes the fields sent.
// PATCH /counters/{id} {number?, name?, service_ids?, agent_user_id?, active?}
func (v *Counter_view) Update(w http.ResponseWriter, req *http.Request) {
	var body counter_body
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if body.Branch_id != nil {
		invalid_field(w, "branch_id", "immutable", "a counter stays in its branch")
		return
	}
	if c, ok := load_counter(w, req); ok {
		v.save(w, req, *c, body)
	}
}

// Delete removes a counter: 409 counter_open unless it is closed.
// DELETE /counters/{id}
func (v *Counter_view) Delete(w http.ResponseWriter, req *http.Request) {
	c, ok := load_counter(w, req)
	if !ok {
		return
	}
	if c.Status != db.Counter_closed {
		conflict(w, code_counter_open, "close the counter first", nil)
		return
	}
	if _, err := db.Counter.Delete(c.ID); err != nil {
		internal_error(w, err)
		return
	}
	audit(req, "counter.delete", "counter", c.ID, c, nil, c.Branch_id)
	w.WriteHeader(http.StatusNoContent)
}

// working loads the counter for an action: the agent of this counter, or
// branch_manager and above with access to its branch.
func working(w http.ResponseWriter, req *http.Request) (*db.Counter_table, *db.User_table, bool) {
	c, ok := load_counter(w, req)
	if !ok {
		return nil, nil, false
	}
	u := current_user(req)
	mine := (c.Agent_user_id != nil && *c.Agent_user_id == u.ID) || (u.Counter_id != nil && *u.Counter_id == c.ID)
	if !mine && !auth.At_least(u.Role, auth.Role_branch_manager) {
		forbidden(w, "only the agent of this counter or a branch manager")
		return nil, nil, false
	}
	if !c.Active {
		not_found(w, "counter not found")
		return nil, nil, false
	}
	return c, u, true
}

// Open opens the counter. An agent opens it for themselves; a manager may
// name the agent (agent_user_id).
// POST /counters/{id}/open {agent_user_id?}
func (v *Counter_view) Open(w http.ResponseWriter, req *http.Request) {
	c, u, ok := working(w, req)
	if !ok {
		return
	}
	var body struct {
		Agent_user_id *int `json:"agent_user_id"`
	}
	if req.ContentLength != 0 {
		if err := read_json(w, req, &body); err != nil {
			invalid(w, err)
			return
		}
	}
	agent := 0
	if u.Role == auth.Role_agent {
		agent = u.ID
	} else if body.Agent_user_id != nil {
		a, err := db.User.By_id(*body.Agent_user_id)
		if err != nil {
			internal_error(w, err)
			return
		}
		if a == nil || !a.Active {
			invalid_field(w, "agent_user_id", "unknown_reference", "no such active user")
			return
		}
		agent = a.ID
	}
	set_status(w, req, c, db.Counter_open, agent)
}

// Pause stops the counter receiving calls; the current ticket is unaffected.
// POST /counters/{id}/pause
func (v *Counter_view) Pause(w http.ResponseWriter, req *http.Request) {
	if c, _, ok := working(w, req); ok {
		set_status(w, req, c, db.Counter_paused, 0)
	}
}

// Close closes the counter: 409 current_ticket_active while it has a
// called or serving ticket.
// POST /counters/{id}/close
func (v *Counter_view) Close(w http.ResponseWriter, req *http.Request) {
	c, _, ok := working(w, req)
	if !ok {
		return
	}
	if c.Current_ticket_id != nil {
		conflict(w, code_current_ticket_active, "finish the current ticket first", nil)
		return
	}
	set_status(w, req, c, db.Counter_closed, 0)
}

func set_status(w http.ResponseWriter, req *http.Request, c *db.Counter_table, status string, agent int) {
	saved, err := db.Counter.Set_status(c.ID, status, agent)
	if err != nil {
		internal_error(w, err)
		return
	}
	if saved == nil {
		not_found(w, "counter not found")
		return
	}
	write_json(w, http.StatusOK, saved)
}

// write_ticket answers a ticket after a counter action, or the 409 its
// error means.
func write_ticket(w http.ResponseWriter, t *db.Ticket_table, err error) {
	switch {
	case errors.Is(err, db.Err_current_active):
		conflict(w, code_current_ticket_active, "start, miss or transfer the current ticket first", nil)
	case errors.Is(err, db.Err_no_current):
		conflict(w, code_no_current_ticket, "the counter has no ticket in a state that allows this", nil)
	case errors.Is(err, db.Err_not_callable):
		conflict(w, code_ticket_not_callable, "only a waiting ticket, or a missed one within its grace period, can be called", nil)
	case err != nil:
		internal_error(w, err)
	case t == nil:
		conflict(w, code_queue_empty, "no waiting tickets", nil)
	default:
		if t.Status == db.Ticket_waiting {
			if b, e := db.Branch.By_id(t.Branch_id); e == nil && b != nil {
				queue.Annotate_one(*b, t)
			}
		}
		write_json(w, http.StatusOK, t)
	}
}

// open_counter checks the counter can call (409 counter_not_open).
func open_counter(w http.ResponseWriter, c *db.Counter_table) bool {
	if c.Status != db.Counter_open {
		conflict(w, code_counter_not_open, "the counter is "+c.Status, nil)
		return false
	}
	return true
}

// Call_next calls the counter's next ticket from its services (dispatch
// per priority.mode). A serving current ticket is completed first; a
// called one gives 409 current_ticket_active.
// POST /counters/{id}/call-next
func (v *Counter_view) Call_next(w http.ResponseWriter, req *http.Request) {
	c, u, ok := working(w, req)
	if !ok || !open_counter(w, c) {
		return
	}
	b, err := db.Branch.By_id(c.Branch_id)
	if err != nil {
		internal_error(w, err)
		return
	}
	order, err := queue.Order(*b, c.Service_ids)
	if err != nil {
		internal_error(w, err)
		return
	}
	t, err := db.Ticket.Call_next(*c, agent_of(c, u), order)
	write_ticket(w, t, err)
}

// agent_of is who calls: the counter's agent, else the caller.
func agent_of(c *db.Counter_table, u *db.User_table) *int {
	if c.Agent_user_id != nil {
		return c.Agent_user_id
	}
	return &u.ID
}

// Call_ticket calls a given ticket: waiting, or missed within its grace period.
// POST /counters/{id}/call-ticket {ticket_id}
func (v *Counter_view) Call_ticket(w http.ResponseWriter, req *http.Request) {
	c, u, ok := working(w, req)
	if !ok || !open_counter(w, c) {
		return
	}
	var body struct {
		Ticket_id int64 `json:"ticket_id"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if body.Ticket_id < 1 {
		invalid_field(w, "ticket_id", "required", "missing")
		return
	}
	t, err := db.Ticket.Call_ticket(*c, agent_of(c, u), body.Ticket_id)
	write_ticket(w, t, err)
}

// Recall announces the current called ticket again.
// POST /counters/{id}/recall
func (v *Counter_view) Recall(w http.ResponseWriter, req *http.Request) {
	if c, _, ok := working(w, req); ok {
		t, err := db.Ticket.On_current(c.ID, []string{db.Ticket_called}, func(*db.Ticket_table) (string, []any, error) {
			return `called_at = now(), recall_count = recall_count + 1`, nil, nil
		})
		write_ticket(w, t, err)
	}
}

// Start: the customer arrived, serving begins.
// POST /counters/{id}/start
func (v *Counter_view) Start(w http.ResponseWriter, req *http.Request) {
	if c, _, ok := working(w, req); ok {
		t, err := db.Ticket.On_current(c.ID, []string{db.Ticket_called}, func(*db.Ticket_table) (string, []any, error) {
			return `status = 'serving', serving_at = now(), auto_recall_left = 0, next_auto_recall_at = NULL`, nil, nil
		})
		write_ticket(w, t, err)
	}
}

// Complete finishes the current ticket (called or serving).
// POST /counters/{id}/complete
func (v *Counter_view) Complete(w http.ResponseWriter, req *http.Request) {
	if c, _, ok := working(w, req); ok {
		t, err := db.Ticket.On_current(c.ID, []string{db.Ticket_called, db.Ticket_serving}, func(*db.Ticket_table) (string, []any, error) {
			return `status = 'done', finished_at = now(), auto_recall_left = 0, next_auto_recall_at = NULL`, nil, nil
		})
		write_ticket(w, t, err)
	}
}

// Miss marks the current called ticket as a no-show; missed_call.policy
// says what happens next.
// POST /counters/{id}/miss
func (v *Counter_view) Miss(w http.ResponseWriter, req *http.Request) {
	if c, _, ok := working(w, req); ok {
		t, err := queue.Miss(*c)
		write_ticket(w, t, err)
	}
}

// Transfer moves the current ticket to another service of the branch, at
// the front or back of its queue (transfer.position unless sent). 403
// transfer_disabled when transfer.enabled is off.
// POST /counters/{id}/transfer {to_service_id, position?: front|back}
func (v *Counter_view) Transfer(w http.ResponseWriter, req *http.Request) {
	c, _, ok := working(w, req)
	if !ok {
		return
	}
	var body struct {
		To_service_id int    `json:"to_service_id"`
		Position      string `json:"position"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if !settings.Bool("transfer.enabled", c.Branch_id, 0) {
		write_error(w, http.StatusForbidden, code_transfer_disabled, "transfers are disabled", nil)
		return
	}
	var errs []error
	s, err := db.Service.By_id(body.To_service_id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if s == nil || !s.Active {
		errs = append(errs, serializers.Field_error("to_service_id", "unknown_reference", "no such active service"))
	}
	if body.Position != "" && !slices.Contains([]string{"front", "back"}, body.Position) {
		errs = append(errs, serializers.Field_error("position", "not_in_options", "front or back"))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	t, err := queue.Transfer(*c, body.To_service_id, body.Position)
	write_ticket(w, t, err)
}
