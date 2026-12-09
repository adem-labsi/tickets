package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"time"

	"ticket/internal/db"
	"ticket/internal/queue"
	"ticket/internal/serializers"
)

type Counter_view struct{}

var Counter Counter_view

// Error codes of the queue (contract openapi.yaml).
const (
	code_service_inactive      = "service_inactive"
	code_daily_limit_reached   = "daily_limit_reached"
	code_branch_closed         = "branch_closed"
	code_counter_not_open      = "counter_not_open"
	code_current_ticket_active = "current_ticket_active"
)

var (
	prefix_re = regexp.MustCompile(`^[A-Z]{1,2}$`)
	color_re  = regexp.MustCompile(`^#[0-9A-Fa-f]{6}$`)
)

// ---------------------------------------------------------------- services

// List answers the active services (public: the kiosk uses it too).
// GET /services
func (v *Service_view) List(w http.ResponseWriter, req *http.Request) {
	services, err := db.Service.List_active()
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, services)
}

// validate_service checks every field of s.
func validate_service(s db.Service_table) error {
	var errs []error
	errs = append(errs, serializers.Field_serializer_map{
		"label": &serializers.String_serializer{Value: s.Label, Serialize: func(x *serializers.String_serializer) {
			x.Min(1).Max(100)
		}},
		"sort_order": &serializers.Int_serializer{Value: s.Sort_order, Serialize: func(x *serializers.Int_serializer) {
			x.Min(0).Max(1000)
		}},
	}.Map_serialize())
	if !prefix_re.MatchString(s.Prefix) {
		errs = append(errs, serializers.Field_error("prefix", "invalid_format", "1 or 2 capital letters, e.g. A"))
	}
	if !color_re.MatchString(s.Color) {
		errs = append(errs, serializers.Field_error("color", "invalid_format", "must be a color like #0B3D91"))
	}
	if s.Icon_asset_id != nil {
		a, err := db.Asset.By_id(int64(*s.Icon_asset_id))
		if err != nil {
			return err
		}
		if a == nil {
			errs = append(errs, serializers.Field_error("icon_asset_id", "asset_not_found", "no such asset"))
		} else if a.Kind != "icon" {
			errs = append(errs, serializers.Field_error("icon_asset_id", "asset_kind", "the asset must be an icon"))
		}
	}
	return serializers.Join(errs...)
}

type service_body struct {
	Prefix        *string `json:"prefix"`
	Label         *string `json:"label"`
	Active        *bool   `json:"active"`
	Sort_order    *int    `json:"sort_order"`
	Color         *string `json:"color"`
	Icon_asset_id *int    `json:"icon_asset_id"`
	// clear_icon removes the icon (icon_asset_id null can't be told apart
	// from "not sent").
	Clear_icon bool `json:"clear_icon"`
}

func (b service_body) apply(s *db.Service_table) {
	if b.Prefix != nil {
		s.Prefix = *b.Prefix
	}
	if b.Label != nil {
		s.Label = *b.Label
	}
	if b.Active != nil {
		s.Active = *b.Active
	}
	if b.Sort_order != nil {
		s.Sort_order = *b.Sort_order
	}
	if b.Color != nil {
		s.Color = *b.Color
	}
	if b.Icon_asset_id != nil {
		s.Icon_asset_id = b.Icon_asset_id
	}
	if b.Clear_icon {
		s.Icon_asset_id = nil
	}
}

// save_service validates and writes s. A prefix already used by an active
// service is a validation error (duplicate_item).
func save_service(w http.ResponseWriter, s db.Service_table, create bool) {
	err := validate_service(s)
	var ve *serializers.Validation_error
	if err != nil && !errors.As(err, &ve) {
		internal_error(w, err)
		return
	}
	if err != nil {
		invalid(w, err)
		return
	}
	var saved *db.Service_table
	if create {
		saved, err = db.Service.Create(s)
	} else {
		saved, err = db.Service.Save(s)
	}
	if db.Is_unique_violation(err) {
		invalid_field(w, "prefix", "duplicate_item", "another active service has this prefix")
		return
	}
	if err != nil {
		internal_error(w, err)
		return
	}
	if saved == nil {
		not_found(w, "service not found")
		return
	}
	status := http.StatusOK
	if create {
		status = http.StatusCreated
	}
	write_json(w, status, saved)
}

// Create adds a service.
// POST /services {prefix, label, sort_order?, color?, icon_asset_id?}
func (v *Service_view) Create(w http.ResponseWriter, req *http.Request) {
	var body service_body
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	s := db.Service_table{Active: true, Color: "#0B3D91"}
	if body.Prefix == nil {
		body.Prefix = new(string)
	}
	if body.Label == nil {
		body.Label = new(string)
	}
	body.apply(&s)
	save_service(w, s, true)
}

// Update changes the fields sent.
// PATCH /services/{id} {prefix?, label?, active?, sort_order?, color?, icon_asset_id?, clear_icon?}
func (v *Service_view) Update(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	var body service_body
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	s, err := db.Service.By_id(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if s == nil {
		not_found(w, "service not found")
		return
	}
	body.apply(s)
	save_service(w, *s, false)
}

// Delete deactivates a service; its tickets stay linked to it.
// DELETE /services/{id}
func (v *Service_view) Delete(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	s, err := db.Service.By_id(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if s == nil {
		not_found(w, "service not found")
		return
	}
	s.Active = false
	if _, err := db.Service.Save(*s); err != nil {
		internal_error(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Queue answers today's waiting tickets of a service, in dispatch order,
// with their position and estimated wait.
// GET /services/{id}/queue
func (v *Service_view) Queue(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	tickets, err := db.Ticket.Waiting(id, queue.By_priority(), 0)
	if err != nil {
		internal_error(w, err)
		return
	}
	e, err := queue.New_estimator()
	if err != nil {
		internal_error(w, err)
		return
	}
	e.Annotate(tickets, 1)
	write_list(w, tickets)
}

// Call_next calls the next waiting ticket of this service to the counter
// with the given number (see Counter_view.Call_next for the rules).
// POST /services/{id}/queue/next {counter}
func (v *Service_view) Call_next(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	var body struct {
		Counter int `json:"counter"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	c, err := db.Counter.By_number(body.Counter)
	if err != nil {
		internal_error(w, err)
		return
	}
	if c == nil {
		invalid_field(w, "counter", "unknown_reference", "no active counter with this number")
		return
	}
	call_next(w, c, []int64{id})
}

// ---------------------------------------------------------------- tickets

// Issue gives a new ticket for a service (kiosk, public). 409
// service_inactive, branch_closed (details {reason}) or daily_limit_reached.
// POST /tickets {service_id, priority_category_id?}
func (v *Ticket_view) Issue(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Service_id           int64 `json:"service_id"`
		Priority_category_id int64 `json:"priority_category_id"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if body.Priority_category_id == 0 {
		body.Priority_category_id = db.Normal_priority_id
	}
	s, err := db.Service.By_id(body.Service_id)
	if err != nil {
		internal_error(w, err)
		return
	}
	p, err := db.Priority_category.By_id(body.Priority_category_id)
	if err != nil {
		internal_error(w, err)
		return
	}
	var errs []error
	if s == nil {
		errs = append(errs, serializers.Field_error("service_id", "unknown_reference", "no such service"))
	}
	if p == nil || !p.Active {
		errs = append(errs, serializers.Field_error("priority_category_id", "unknown_reference", "no such active priority category"))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	if !s.Active {
		conflict(w, code_service_inactive, "the service is closed")
		return
	}
	b, err := db.Branch.Main()
	if err != nil {
		internal_error(w, err)
		return
	}
	if reason := queue.Closed(time.Now(), b.Timezone); reason != "" {
		write_error(w, http.StatusConflict, code_branch_closed, "the branch is closed", map[string]string{"reason": reason})
		return
	}

	t, err := db.Ticket.Issue(body.Service_id, body.Priority_category_id, queue.Issue_rules(s.ID))
	if errors.Is(err, db.Err_daily_limit) {
		conflict(w, code_daily_limit_reached, "the service issued its last ticket for today")
		return
	}
	if err != nil {
		internal_error(w, err)
		return
	}
	if err := queue.Annotate_one(t); err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusCreated, t)
}

// Get answers one ticket, with its position and estimated wait while
// waiting (public: the kiosk shows them).
// GET /tickets/{id}
func (v *Ticket_view) Get(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	t, err := db.Ticket.By_id(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if t == nil {
		not_found(w, "ticket not found")
		return
	}
	if err := queue.Annotate_one(t); err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusOK, t)
}

// write_called answers t, or the reason it is nil: 404 when the ticket
// doesn't exist, 409 ticket_not_callable when it isn't in called status.
func write_called(w http.ResponseWriter, id int64, t *db.Ticket_table) {
	if t != nil {
		write_json(w, http.StatusOK, t)
		return
	}
	existing, err := db.Ticket.By_id(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if existing == nil {
		not_found(w, "ticket not found")
		return
	}
	conflict(w, code_ticket_not_callable, "ticket is "+existing.Status+", not called")
}

// Recall calls an already called ticket again, so displays show and
// announce it once more.
// POST /tickets/{id}/recall
func (v *Ticket_view) Recall(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	t, err := db.Ticket.Recall(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_called(w, id, t)
}

// Finish marks a called ticket as served or skipped.
// PATCH /tickets/{id} {status: "served" | "skipped"}
func (v *Ticket_view) Finish(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	var body struct {
		Status string `json:"status"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if err := (serializers.Field_serializer_map{
		"status": &serializers.String_serializer{Value: body.Status, Serialize: func(s *serializers.String_serializer) {
			s.One_of(db.Ticket_served, db.Ticket_skipped)
		}},
	}).Map_serialize(); err != nil {
		invalid(w, err)
		return
	}
	t, err := db.Ticket.Finish(id, body.Status)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_called(w, id, t)
}

// ---------------------------------------------------------------- counters

// List answers the active counters.
// GET /counters
func (v *Counter_view) List(w http.ResponseWriter, req *http.Request) {
	list, err := db.Counter.List(false)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, list)
}

type counter_body struct {
	Number       *int            `json:"number"`
	Name         json.RawMessage `json:"name"`
	Service_i_ds []int64         `json:"service_ids"`
	Active       *bool           `json:"active"`
}

func (b counter_body) validate() error {
	var errs []error
	if b.Number != nil {
		errs = append(errs, serializers.Field_serializer_map{
			"number": &serializers.Int_serializer{Value: *b.Number, Serialize: func(s *serializers.Int_serializer) {
				s.Min(1).Max(999)
			}},
		}.Map_serialize())
	}
	if b.Name != nil {
		errs = append(errs, validate_i18n_name(b.Name))
	}
	seen := map[int64]bool{}
	for i, id := range b.Service_i_ds {
		path := "service_ids." + strconv.Itoa(i)
		s, err := db.Service.By_id(id)
		if err != nil {
			return err
		}
		if s == nil || !s.Active {
			errs = append(errs, serializers.Field_error(path, "unknown_reference", "no such active service"))
		}
		if seen[id] {
			errs = append(errs, serializers.Field_error(path, "duplicate_item", "listed twice"))
		}
		seen[id] = true
	}
	return serializers.Join(errs...)
}

func save_counter(w http.ResponseWriter, b counter_body, c db.Counter_table, create bool) {
	err := b.validate()
	var ve *serializers.Validation_error
	if err != nil && !errors.As(err, &ve) {
		internal_error(w, err)
		return
	}
	if err != nil {
		invalid(w, err)
		return
	}
	if b.Number != nil {
		c.Number = *b.Number
	}
	if b.Name != nil {
		c.Name = b.Name
	}
	if b.Service_i_ds != nil {
		c.Service_i_ds = b.Service_i_ds
	}
	if b.Active != nil {
		c.Active = *b.Active
	}
	saved, err := db.Counter.Save(c)
	if db.Is_unique_violation(err) {
		invalid_field(w, "number", "duplicate_item", "another counter has this number")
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
	status := http.StatusOK
	if create {
		status = http.StatusCreated
	}
	write_json(w, status, saved)
}

// Create adds a counter.
// POST /counters {number, name: {fr, en?, ar?}, service_ids}
func (v *Counter_view) Create(w http.ResponseWriter, req *http.Request) {
	var body counter_body
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	var missing []error
	if body.Number == nil {
		missing = append(missing, serializers.Field_error("number", "required", "missing"))
	}
	if body.Name == nil {
		missing = append(missing, serializers.Field_error("name", "required", "missing"))
	}
	if len(body.Service_i_ds) == 0 {
		missing = append(missing, serializers.Field_error("service_ids", "required", "at least one service"))
	}
	if err := serializers.Join(missing...); err != nil {
		invalid(w, err)
		return
	}
	save_counter(w, body, db.Counter_table{Active: true}, true)
}

// Update changes the fields sent; active false decommissions the counter.
// PATCH /counters/{id} {number?, name?, service_ids?, active?}
func (v *Counter_view) Update(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	var body counter_body
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if body.Service_i_ds != nil && len(body.Service_i_ds) == 0 {
		invalid_field(w, "service_ids", "required", "at least one service")
		return
	}
	c, err := db.Counter.By_id(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if c == nil {
		not_found(w, "counter not found")
		return
	}
	save_counter(w, body, *c, false)
}

func (v *Counter_view) set_status(w http.ResponseWriter, req *http.Request, status string) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	c, err := db.Counter.Set_status(id, status, current_user(req).ID)
	if err != nil {
		internal_error(w, err)
		return
	}
	if c == nil {
		not_found(w, "counter not found")
		return
	}
	write_json(w, http.StatusOK, c)
}

// Open opens the counter with the logged-in user as its agent.
// POST /counters/{id}/open
func (v *Counter_view) Open(w http.ResponseWriter, req *http.Request) {
	v.set_status(w, req, db.Counter_open)
}

// Pause stops calling for a while; the agent stays.
// POST /counters/{id}/pause
func (v *Counter_view) Pause(w http.ResponseWriter, req *http.Request) {
	v.set_status(w, req, db.Counter_paused)
}

// Close closes the counter; it has no agent any more.
// POST /counters/{id}/close
func (v *Counter_view) Close(w http.ResponseWriter, req *http.Request) {
	v.set_status(w, req, db.Counter_closed)
}

// Call_next calls the counter's next ticket from its services.
// POST /counters/{id}/call-next
func (v *Counter_view) Call_next(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	c, err := db.Counter.By_id(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if c == nil || !c.Active {
		not_found(w, "counter not found")
		return
	}
	call_next(w, c, c.Service_i_ds)
}

// call_next calls the next waiting ticket of service_i_ds to counter c. The
// counter must be open (409 counter_not_open) and done with its current
// ticket (409 current_ticket_active); 409 queue_empty when nobody waits.
func call_next(w http.ResponseWriter, c *db.Counter_table, service_i_ds []int64) {
	if c.Status != db.Counter_open {
		conflict(w, code_counter_not_open, "the counter is "+c.Status)
		return
	}
	if c.Current_ticket_id != nil {
		write_error(w, http.StatusConflict, code_current_ticket_active, "finish the current ticket first",
			map[string]int64{"ticket_id": *c.Current_ticket_id})
		return
	}
	order, err := queue.Order(service_i_ds)
	if err != nil {
		internal_error(w, err)
		return
	}
	t, err := db.Ticket.Call_next(c.ID, order)
	if err != nil {
		internal_error(w, err)
		return
	}
	if t == nil {
		conflict(w, code_queue_empty, "no waiting tickets")
		return
	}
	write_json(w, http.StatusOK, t)
}

// ---------------------------------------------------------------- monitor

// Tickets answers the last 10 tickets called today, most recent call first.
// GET /monitor/tickets
func (v *Monitor_view) Tickets(w http.ResponseWriter, req *http.Request) {
	tickets, err := db.Ticket.Recent_calls(10)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, tickets)
}

// Ads answers the ads to play now.
// GET /monitor/ads
func (v *Monitor_view) Ads(w http.ResponseWriter, req *http.Request) {
	ads, err := db.Ad.Playing()
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, ads)
}
