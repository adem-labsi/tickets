package handler

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"ticket/internal/catalog"
	"ticket/internal/db"
	"ticket/internal/queue"
	"ticket/internal/serializers"
)

func itoa(i int) string { return strconv.Itoa(i) }

func validate_i18n(path string, v any, max_length int) []serializers.Issue {
	return catalog.Validate_i18n(path, v, max_length, false)
}

// ---------------------------------------------------------------- branches

// List answers the branches the caller can access (all, for devices).
// GET /branches
func (v *Branch_view) List(w http.ResponseWriter, req *http.Request) {
	list, err := accessible_branches(current_user(req))
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, list)
}

// Get answers one branch.
// GET /branches/{id}
func (v *Branch_view) Get(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	b, ok := load_branch(w, current_user(req), id)
	if ok {
		write_json(w, http.StatusOK, b)
	}
}

// Status answers whether the branch issues tickets now (kiosk "closed" screen).
// GET /branches/{id}/status
func (v *Branch_view) Status(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	b, ok := load_branch(w, nil, id)
	if ok {
		write_json(w, http.StatusOK, queue.Branch_status(b, time.Now()))
	}
}

type branch_body struct {
	Code     *string         `json:"code"`
	Name     json.RawMessage `json:"name"`
	Timezone *string         `json:"timezone"`
	Active   *bool           `json:"active"`
}

func (v *Branch_view) save(w http.ResponseWriter, req *http.Request, b db.Branch_table, body branch_body) {
	before := b
	var errs []error
	if body.Code != nil {
		b.Code = strings.TrimSpace(*body.Code)
	}
	errs = append(errs, serializers.Field_serializer_map{
		"code": &serializers.String_serializer{Value: b.Code, Serialize: func(s *serializers.String_serializer) {
			s.Min(1).Max(16).No_shell_chars().No_path_traversal()
		}},
	}.Map_serialize())
	if body.Name != nil {
		b.Name = body.Name
	}
	errs = append(errs, i18n_name("name", b.Name, 100))
	if body.Timezone != nil {
		b.Timezone = *body.Timezone
	}
	if _, err := time.LoadLocation(b.Timezone); err != nil || b.Timezone == "" {
		errs = append(errs, serializers.Field_error("timezone", "invalid_value", "unknown IANA time zone"))
	}
	if body.Active != nil {
		b.Active = *body.Active
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	saved, err := db.Branch.Save(b)
	if db.Is_unique_violation(err) {
		conflict(w, code_duplicate_code, "another branch has this code", nil)
		return
	}
	if err != nil {
		internal_error(w, err)
		return
	}
	if saved == nil {
		not_found(w, "branch not found")
		return
	}
	if b.ID == 0 {
		audit(req, "branch.create", "branch", saved.ID, nil, saved, saved.ID)
		write_json(w, http.StatusCreated, saved)
		return
	}
	audit(req, "branch.update", "branch", saved.ID, before, saved, saved.ID)
	write_json(w, http.StatusOK, saved)
}

// Create adds a branch (central-server deployments).
// POST /branches {code, name, timezone?, active?}
func (v *Branch_view) Create(w http.ResponseWriter, req *http.Request) {
	var body branch_body
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	b := db.Branch_table{Active: true, Timezone: "Africa/Algiers"}
	if main, err := db.Branch.List(); err == nil && len(main) > 0 {
		b.Timezone = main[0].Timezone // same country as the first branch, unless sent
	}
	if body.Code == nil {
		body.Code = new(string)
	}
	v.save(w, req, b, body)
}

// Update changes the fields sent.
// PATCH /branches/{id} {code?, name?, timezone?, active?}
func (v *Branch_view) Update(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	var body branch_body
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	b, ok := load_branch(w, current_user(req), id)
	if ok {
		v.save(w, req, b, body)
	}
}

// ---------------------------------------------------------------- services

var (
	code_re  = regexp.MustCompile(`^[A-Z]{1,2}$`)
	color_re = regexp.MustCompile(`^#[0-9A-Fa-f]{6}$`)
)

// List answers the services (bank-wide, kiosk order). Devices and agents
// see the active ones; staff see all.
// GET /services
func (v *Service_view) List(w http.ResponseWriter, req *http.Request) {
	u := current_user(req)
	services, err := db.Service.List(u == nil)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, services)
}

// Get answers one service.
// GET /services/{id}
func (v *Service_view) Get(w http.ResponseWriter, req *http.Request) {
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
	write_json(w, http.StatusOK, s)
}

type service_body struct {
	Code       *string         `json:"code"`
	Name       json.RawMessage `json:"name"`
	Active     *bool           `json:"active"`
	Sort_order *int            `json:"sort_order"`
	Color      json.RawMessage `json:"color"` // null = the default colour
	Icon       json.RawMessage `json:"icon"`  // asset id, or null = no icon
}

func (v *Service_view) save(w http.ResponseWriter, req *http.Request, s db.Service_table, body service_body) {
	before := s
	if body.Code != nil {
		s.Code = *body.Code
	}
	if body.Name != nil {
		s.Name = body.Name
	}
	if body.Active != nil {
		s.Active = *body.Active
	}
	if body.Sort_order != nil {
		s.Sort_order = *body.Sort_order
	} else if s.ID == 0 { // a new service goes last
		n, err := db.Service.Next_sort_order()
		if err != nil {
			internal_error(w, err)
			return
		}
		s.Sort_order = n
	}
	var errs []error
	if body.Color != nil {
		if is_null(body.Color) {
			s.Color = "#0B3D91"
		} else if json.Unmarshal(body.Color, &s.Color) != nil || !color_re.MatchString(s.Color) {
			errs = append(errs, serializers.Field_error("color", "invalid_format", "must be a color like #0B3D91"))
		}
	}
	if body.Icon != nil {
		s.Icon = nil
		if !is_null(body.Icon) {
			var id int
			if json.Unmarshal(body.Icon, &id) != nil {
				errs = append(errs, serializers.Field_error("icon", "invalid_type", "must be an asset id or null"))
			} else {
				a, err := db.Asset.By_id(id)
				if err != nil {
					internal_error(w, err)
					return
				}
				switch {
				case a == nil:
					errs = append(errs, serializers.Field_error("icon", "asset_not_found", "no such asset"))
				case a.Kind != "icon":
					errs = append(errs, serializers.Field_error("icon", "asset_kind", "the asset must be an icon"))
				default:
					s.Icon = &id
				}
			}
		}
	}
	if !code_re.MatchString(s.Code) {
		errs = append(errs, serializers.Field_error("code", "invalid_format", "1 or 2 capital letters, e.g. A"))
	}
	errs = append(errs, i18n_name("name", s.Name, 60))
	if s.Sort_order < 0 {
		errs = append(errs, serializers.Field_error("sort_order", "out_of_range", "must be 0 or more"))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	saved, err := db.Service.Save(s)
	if db.Is_unique_violation(err) {
		conflict(w, code_duplicate_code, "another service has this code", nil)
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
	if s.ID == 0 {
		audit(req, "service.create", "service", saved.ID, nil, saved, 0)
		write_json(w, http.StatusCreated, saved)
		return
	}
	audit(req, "service.update", "service", saved.ID, before, saved, 0)
	write_json(w, http.StatusOK, saved)
}

// Create adds a service.
// POST /services {code, name, active?, sort_order?, color?, icon?}
func (v *Service_view) Create(w http.ResponseWriter, req *http.Request) {
	var body service_body
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	v.save(w, req, db.Service_table{Active: true, Color: "#0B3D91"}, body)
}

// Update changes the fields sent.
// PATCH /services/{id}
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
	v.save(w, req, *s, body)
}

// Delete removes a service: 409 service_has_waiting_tickets while tickets
// wait for it. One with past tickets is hidden, not erased.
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
	waiting, err := db.Service.Waiting_count(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if waiting > 0 {
		conflict(w, code_service_has_waiting, "tickets are waiting for this service", nil)
		return
	}
	if _, err := db.Service.Delete(id); err != nil {
		internal_error(w, err)
		return
	}
	audit(req, "service.delete", "service", id, s, nil, 0)
	w.WriteHeader(http.StatusNoContent)
}

// Reset cancels every waiting ticket of the service in a branch (reason
// queueReset).
// POST /services/{id}/reset?branch_id=  (branch_manager+)
func (v *Service_view) Reset(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	b, ok := resolve_branch(w, req)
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
	n, err := db.Ticket.Reset_queue(b.ID, id)
	if err != nil {
		internal_error(w, err)
		return
	}
	audit(req, "queue.reset", "service", id, map[string]int{"waiting": n}, nil, b.ID)
	write_json(w, http.StatusOK, map[string]int{"cancelled": n})
}

// ---------------------------------------------------------------- priority categories

// List answers the priority categories (bank-wide, heaviest first).
// Devices see the active ones.
// GET /priority-categories
func (v *Priority_view) List(w http.ResponseWriter, req *http.Request) {
	list, err := db.Priority_category.List(current_user(req) == nil)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, list)
}

type priority_body struct {
	Name   json.RawMessage `json:"name"`
	Weight *int            `json:"weight"`
	Active *bool           `json:"active"`
}

func (v *Priority_view) save(w http.ResponseWriter, req *http.Request, p db.Priority_category_table, body priority_body) {
	before := p
	if body.Name != nil {
		p.Name = body.Name
	}
	if body.Weight != nil {
		p.Weight = *body.Weight
	}
	if body.Active != nil {
		p.Active = *body.Active
	}
	errs := []error{i18n_name("name", p.Name, 60)}
	if p.Weight < 1 || p.Weight > 10 {
		errs = append(errs, serializers.Field_error("weight", "out_of_range", "must be 1-10"))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	saved, err := db.Priority_category.Save(p)
	if err != nil {
		internal_error(w, err)
		return
	}
	if saved == nil {
		not_found(w, "priority category not found")
		return
	}
	if p.ID == 0 {
		audit(req, "priority_category.create", "priority_category", saved.ID, nil, saved, 0)
		write_json(w, http.StatusCreated, saved)
		return
	}
	audit(req, "priority_category.update", "priority_category", saved.ID, before, saved, 0)
	write_json(w, http.StatusOK, saved)
}

// Create adds a category.
// POST /priority-categories {name, weight?, active?}
func (v *Priority_view) Create(w http.ResponseWriter, req *http.Request) {
	var body priority_body
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	v.save(w, req, db.Priority_category_table{Weight: 1, Active: true}, body)
}

// Update changes the fields sent.
// PATCH /priority-categories/{id}
func (v *Priority_view) Update(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	var body priority_body
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	p, err := db.Priority_category.By_id(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if p == nil {
		not_found(w, "priority category not found")
		return
	}
	v.save(w, req, *p, body)
}

// Delete removes a category; its tickets keep no category.
// DELETE /priority-categories/{id}
func (v *Priority_view) Delete(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	p, err := db.Priority_category.By_id(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if p == nil {
		not_found(w, "priority category not found")
		return
	}
	if _, err := db.Priority_category.Delete(id); err != nil {
		internal_error(w, err)
		return
	}
	audit(req, "priority_category.delete", "priority_category", id, p, nil, 0)
	w.WriteHeader(http.StatusNoContent)
}
