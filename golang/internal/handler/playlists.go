package handler

import (
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"time"

	"ticket/internal/db"
	"ticket/internal/serializers"
)

type Playlist_view struct{}

var Playlist Playlist_view

var hhmm = regexp.MustCompile(`^([01][0-9]|2[0-3]):[0-5][0-9]$`)

// validate_items checks playlist items: each ad exists, weight 1-10, a
// duration >= 0, days 0-6, dates and times well formed and in order.
func validate_items(items []db.Playlist_item) error {
	var issues []serializers.Issue
	add := func(path, code, msg string) {
		issues = append(issues, serializers.Issue{Path: path, Code: code, Message: msg})
	}
	for i, it := range items {
		p := fmt.Sprintf("items.%d", i)
		ad, err := db.Ad.By_id(int64(it.Ad_id))
		if err != nil {
			return err
		}
		if ad == nil {
			add(p+".ad_id", "unknown_reference", "no such ad")
		}
		if it.Weight < 1 || it.Weight > 10 {
			add(p+".weight", "out_of_range", "must be 1-10")
		}
		if it.Duration_sec < 0 || it.Duration_sec > 3600 {
			add(p+".duration_sec", "out_of_range", "must be 0 (whole video) to 3600")
		}
		seen := map[int]bool{}
		for j, d := range it.Schedule.Days_of_week {
			if d < 0 || d > 6 {
				add(fmt.Sprintf("%s.schedule.days_of_week.%d", p, j), "out_of_range", "days are 0 (Sunday) to 6")
			}
			if seen[d] {
				add(fmt.Sprintf("%s.schedule.days_of_week.%d", p, j), "duplicate_item", "day listed twice")
			}
			seen[d] = true
		}
		s := it.Schedule
		for name, v := range map[string]*string{"start_date": s.Start_date, "end_date": s.End_date} {
			if v != nil {
				if _, err := time.Parse("2006-01-02", *v); err != nil {
					add(p+".schedule."+name, "invalid_format", "must be YYYY-MM-DD")
				}
			}
		}
		for name, v := range map[string]*string{"start_time": s.Start_time, "end_time": s.End_time} {
			if v != nil && !hhmm.MatchString(*v) {
				add(p+".schedule."+name, "invalid_format", "must be HH:MM")
			}
		}
		if s.Start_date != nil && s.End_date != nil && *s.End_date < *s.Start_date {
			add(p+".schedule.end_date", "range_order", "must not be before start_date")
		}
		if s.Start_time != nil && s.End_time != nil && *s.End_time <= *s.Start_time {
			add(p+".schedule.end_time", "range_order", "must be after start_time")
		}
	}
	if len(issues) > 0 {
		return &serializers.Validation_error{Issues: issues}
	}
	return nil
}

func normalize_items(items []db.Playlist_item) {
	for i := range items {
		if items[i].Weight == 0 {
			items[i].Weight = 1
		}
		if items[i].Schedule.Days_of_week == nil {
			items[i].Schedule.Days_of_week = []int{}
		}
	}
}

func name_serializer(name string) error {
	return serializers.Field_serializer_map{
		"name": &serializers.String_serializer{Value: name, Serialize: func(s *serializers.String_serializer) {
			s.Min(1).Max(100)
		}},
	}.Map_serialize()
}

// List answers every playlist with its items.
// GET /playlists
func (v *Playlist_view) List(w http.ResponseWriter, req *http.Request) {
	list, err := db.Playlist.List()
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, list)
}

// Create adds a playlist.
// POST /playlists {name, items: [{ad_id, duration_sec, weight, schedule}]}
func (v *Playlist_view) Create(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Name  string             `json:"name"`
		Items []db.Playlist_item `json:"items"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if body.Items == nil {
		body.Items = []db.Playlist_item{}
	}
	normalize_items(body.Items)
	items_err := validate_items(body.Items)
	var ve *serializers.Validation_error
	if items_err != nil && !errors.As(items_err, &ve) {
		internal_error(w, items_err)
		return
	}
	if err := serializers.Join(name_serializer(body.Name), items_err); err != nil {
		invalid(w, err)
		return
	}
	p, err := db.Playlist.Save(0, &body.Name, body.Items)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusCreated, p)
}

// Update renames a playlist and/or replaces its items.
// PATCH /playlists/{id} {name?, items?}
func (v *Playlist_view) Update(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	var body struct {
		Name  *string            `json:"name"`
		Items []db.Playlist_item `json:"items"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	var errs []error
	if body.Name != nil {
		errs = append(errs, name_serializer(*body.Name))
	}
	if body.Items != nil {
		normalize_items(body.Items)
		items_err := validate_items(body.Items)
		var ve *serializers.Validation_error
		if items_err != nil && !errors.As(items_err, &ve) {
			internal_error(w, items_err)
			return
		}
		errs = append(errs, items_err)
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	p, err := db.Playlist.Save(id, body.Name, body.Items)
	if err != nil {
		internal_error(w, err)
		return
	}
	if p == nil {
		not_found(w, "playlist not found")
		return
	}
	write_json(w, http.StatusOK, p)
}

// Delete removes a playlist. The default one can't be deleted; one that a
// display plays gives 409 playlist_in_use with {display_ids}.
// DELETE /playlists/{id}
func (v *Playlist_view) Delete(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	if id == db.Default_playlist_id {
		invalid_field(w, "id", "immutable", "the default playlist can't be deleted")
		return
	}
	used, err := db.Playlist.Used_by(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if len(used) > 0 {
		write_error(w, http.StatusConflict, "playlist_in_use", "displays play this playlist",
			map[string]any{"display_ids": used})
		return
	}
	found, err := db.Playlist.Delete(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if !found {
		not_found(w, "playlist not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
