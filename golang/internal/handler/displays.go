package handler

import (
	"encoding/json"
	"net/http"

	"ticket/internal/db"
	"ticket/internal/serializers"
	"ticket/internal/status"
)

// withStatus sets d.Status from the open /events streams.
func withStatus(d *db.DisplayTable) *db.DisplayTable {
	if status.IsOnline(d.Key) {
		d.Status = "online"
	}
	return d
}

func displaysWithStatus() ([]db.DisplayTable, error) {
	displays, err := db.Display.List()
	for i := range displays {
		withStatus(&displays[i])
	}
	return displays, err
}

// List answers every display, online or not.
// GET /displays
func (v *DisplayView) List(w http.ResponseWriter, req *http.Request) {
	displays, err := displaysWithStatus()
	if err != nil {
		internalError(w, err)
		return
	}
	writeList(w, displays)
}

// Update renames or relocates a display and marks it reviewed (is_new false).
// PATCH /displays/{id} {name?, location?}
func (v *DisplayView) Update(w http.ResponseWriter, req *http.Request) {
	id, ok := pathID(w, req)
	if !ok {
		return
	}
	var body struct {
		Name     *string `json:"name"`
		Location *string `json:"location"`
	}
	if err := readJSON(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	fields := serializers.FieldSerializerMap{}
	if body.Name != nil {
		fields["name"] = &serializers.StringSerializer{Value: *body.Name, Serialize: func(s *serializers.StringSerializer) {
			s.Min(1).Max(100)
		}}
	}
	if body.Location != nil {
		fields["location"] = &serializers.StringSerializer{Value: *body.Location, Serialize: func(s *serializers.StringSerializer) {
			s.Max(200)
		}}
	}
	if err := fields.MapSerialize(); err != nil {
		invalid(w, err)
		return
	}
	d, err := db.Display.Update(id, body.Name, body.Location)
	if err != nil {
		internalError(w, err)
		return
	}
	if d == nil {
		notFound(w, "display not found")
		return
	}
	writeJSON(w, http.StatusOK, withStatus(d))
}

// Delete forgets a display. If it is still running it registers again, as
// new, on its next /live read.
// DELETE /displays/{id}
func (v *DisplayView) Delete(w http.ResponseWriter, req *http.Request) {
	id, ok := pathID(w, req)
	if !ok {
		return
	}
	found, err := db.Display.Delete(id)
	if err != nil {
		internalError(w, err)
		return
	}
	if !found {
		notFound(w, "display not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Command sends a command to an online display. It gets it, once, in the
// commands of its next /live read (the display_commands event wakes it).
// 409 display_offline when the display isn't connected.
// POST /displays/{id}/command {command, args?}
func (v *DisplayView) Command(w http.ResponseWriter, req *http.Request) {
	id, ok := pathID(w, req)
	if !ok {
		return
	}
	var body struct {
		Command string          `json:"command"`
		Args    json.RawMessage `json:"args"`
	}
	if err := readJSON(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if err := (serializers.FieldSerializerMap{
		"command": &serializers.StringSerializer{Value: body.Command, Serialize: func(s *serializers.StringSerializer) {
			s.OneOf(db.DisplayCommandNames...)
		}},
	}).MapSerialize(); err != nil {
		invalid(w, err)
		return
	}
	if string(body.Args) == "null" {
		body.Args = nil
	}
	if len(body.Args) > 0 && body.Args[0] != '{' {
		invalidField(w, "args", "invalid_type", "must be an object")
		return
	}

	d, err := db.Display.ByID(id)
	if err != nil {
		internalError(w, err)
		return
	}
	if d == nil {
		notFound(w, "display not found")
		return
	}
	if !status.IsOnline(d.Key) {
		conflict(w, codeDisplayOffline, "display is offline")
		return
	}
	c, err := db.DisplayCommand.Create(id, body.Command, body.Args)
	if err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, c)
}
