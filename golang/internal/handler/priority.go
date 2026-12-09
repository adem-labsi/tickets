package handler

import (
	"encoding/json"
	"net/http"

	"ticket/internal/catalog"
	"ticket/internal/db"
	"ticket/internal/serializers"
)

type Priority_view struct{}

var Priority Priority_view

func validate_i18n_name(raw json.RawMessage) error {
	var name any
	if err := json.Unmarshal(raw, &name); err != nil {
		return serializers.Field_error("name", "invalid_type", "must be an object {fr, en, ar}")
	}
	if found := catalog.Validate_i18n("name", name, 60, false); len(found) > 0 {
		return &serializers.Validation_error{Issues: found}
	}
	return nil
}

func weight_serializer(weight int) serializers.Field_serializer_map {
	return serializers.Field_serializer_map{
		"weight": &serializers.Int_serializer{Value: weight, Serialize: func(s *serializers.Int_serializer) {
			s.Min(1).Max(10)
		}},
	}
}

// List answers every priority category, heaviest first.
// GET /priority-categories
func (v *Priority_view) List(w http.ResponseWriter, req *http.Request) {
	list, err := db.Priority_category.List(false)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, list)
}

// Create adds a category.
// POST /priority-categories {name: {fr, en?, ar?}, weight: 1-10}
func (v *Priority_view) Create(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Name   json.RawMessage `json:"name"`
		Weight int             `json:"weight"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if err := serializers.Join(validate_i18n_name(body.Name), weight_serializer(body.Weight).Map_serialize()); err != nil {
		invalid(w, err)
		return
	}
	p, err := db.Priority_category.Create(body.Name, body.Weight)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusCreated, p)
}

// Update changes a category. The normal category (1) can't be deactivated.
// PATCH /priority-categories/{id} {name?, weight?, active?}
func (v *Priority_view) Update(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	var body struct {
		Name   json.RawMessage `json:"name"`
		Weight *int            `json:"weight"`
		Active *bool           `json:"active"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	var errs []error
	if body.Name != nil {
		errs = append(errs, validate_i18n_name(body.Name))
	}
	if body.Weight != nil {
		errs = append(errs, weight_serializer(*body.Weight).Map_serialize())
	}
	if id == db.Normal_priority_id && body.Active != nil && !*body.Active {
		errs = append(errs, serializers.Field_error("active", "immutable", "the normal category stays active"))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	p, err := db.Priority_category.Update(id, body.Name, body.Weight, body.Active)
	if err != nil {
		internal_error(w, err)
		return
	}
	if p == nil {
		not_found(w, "priority category not found")
		return
	}
	write_json(w, http.StatusOK, p)
}
