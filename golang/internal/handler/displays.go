package handler

import (
	"encoding/json"
	"net/http"

	"ticket/internal/catalog"
	"ticket/internal/db"
	"ticket/internal/serializers"
	"ticket/internal/status"
)

// with_status sets d.Status from the open /events streams.
func with_status(d *db.Display_table) *db.Display_table {
	if status.Is_online(d.Key) {
		d.Status = "online"
	}
	return d
}

func displays_with_status() ([]db.Display_table, error) {
	displays, err := db.Display.List()
	for i := range displays {
		with_status(&displays[i])
	}
	return displays, err
}

// List answers every display, online or not.
// GET /displays
func (v *Display_view) List(w http.ResponseWriter, req *http.Request) {
	displays, err := displays_with_status()
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, displays)
}

// validate_overrides checks layout_overrides: an object of display settings
// (audience display, group display) with valid values.
func validate_overrides(raw json.RawMessage) error {
	var obj map[string]any
	if err := json.Unmarshal(raw, &obj); err != nil || obj == nil {
		return serializers.Field_error("layout_overrides", "invalid_type", "must be an object of display settings")
	}
	var issues []serializers.Issue
	for key, value := range obj {
		path := "layout_overrides." + key
		def := catalog.Setting_by_key(key)
		if def == nil || def.Group != "display" || !catalog.For(def.Audience, "display") {
			issues = append(issues, serializers.Issue{Path: path, Code: "not_overridable", Message: "not a display setting"})
			continue
		}
		issues = append(issues, catalog.Validate_setting(def, path, value, asset_lookup)...)
	}
	if len(issues) > 0 {
		return &serializers.Validation_error{Issues: issues}
	}
	return nil
}

// Update renames, relocates, gives a playlist or display settings to a
// display, and marks it reviewed (is_new false).
// PATCH /displays/{id} {name?, location?, playlist_id?, layout_overrides?}
func (v *Display_view) Update(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	var body struct {
		Name             *string         `json:"name"`
		Location         *string         `json:"location"`
		Playlist_id      *int64          `json:"playlist_id"`
		Layout_overrides json.RawMessage `json:"layout_overrides"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	var errs []error
	if body.Playlist_id != nil {
		p, err := db.Playlist.By_id(*body.Playlist_id)
		if err != nil {
			internal_error(w, err)
			return
		}
		if p == nil {
			errs = append(errs, serializers.Field_error("playlist_id", "unknown_reference", "no such playlist"))
		}
	}
	if body.Layout_overrides != nil {
		errs = append(errs, validate_overrides(body.Layout_overrides))
	}
	fields := serializers.Field_serializer_map{}
	if body.Name != nil {
		fields["name"] = &serializers.String_serializer{Value: *body.Name, Serialize: func(s *serializers.String_serializer) {
			s.Min(1).Max(100)
		}}
	}
	if body.Location != nil {
		fields["location"] = &serializers.String_serializer{Value: *body.Location, Serialize: func(s *serializers.String_serializer) {
			s.Max(200)
		}}
	}
	if err := serializers.Join(append(errs, fields.Map_serialize())...); err != nil {
		invalid(w, err)
		return
	}
	d, err := db.Display.Update(id, db.Display_change{Name: body.Name, Location: body.Location,
		Playlist_id: body.Playlist_id, Layout_overrides: body.Layout_overrides})
	if err != nil {
		internal_error(w, err)
		return
	}
	if d == nil {
		not_found(w, "display not found")
		return
	}
	write_json(w, http.StatusOK, with_status(d))
}

// Delete forgets a display. If it is still running it registers again, as
// new, on its next /live read.
// DELETE /displays/{id}
func (v *Display_view) Delete(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	found, err := db.Display.Delete(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if !found {
		not_found(w, "display not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Command sends a command to an online display. It gets it, once, in the
// commands of its next /live read (the display_commands event wakes it).
// 409 display_offline when the display isn't connected.
// POST /displays/{id}/command {command, args?}
func (v *Display_view) Command(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	var body struct {
		Command string          `json:"command"`
		Args    json.RawMessage `json:"args"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if err := (serializers.Field_serializer_map{
		"command": &serializers.String_serializer{Value: body.Command, Serialize: func(s *serializers.String_serializer) {
			s.One_of(db.Display_command_names...)
		}},
	}).Map_serialize(); err != nil {
		invalid(w, err)
		return
	}
	if string(body.Args) == "null" {
		body.Args = nil
	}
	if len(body.Args) > 0 && body.Args[0] != '{' {
		invalid_field(w, "args", "invalid_type", "must be an object")
		return
	}

	d, err := db.Display.By_id(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if d == nil {
		not_found(w, "display not found")
		return
	}
	if !status.Is_online(d.Key) {
		conflict(w, code_display_offline, "display is offline")
		return
	}
	c, err := db.Display_command.Create(id, body.Command, body.Args)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusAccepted, c)
}
