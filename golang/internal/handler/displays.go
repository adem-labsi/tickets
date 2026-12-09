package handler

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"sort"
	"strings"

	"ticket/internal/catalog"
	"ticket/internal/db"
	"ticket/internal/media"
	"ticket/internal/serializers"
	"ticket/internal/status"
)

// ---------------------------------------------------------------- displays

// with_status sets d.Status from the open /events streams.
func with_status(d *db.Display_table) *db.Display_table {
	if status.Is_online(d.Key) {
		d.Status = "online"
	}
	return d
}

func displays_with_status(branch_id int) ([]db.Display_table, error) {
	list, err := db.Display.List(branch_id)
	for i := range list {
		with_status(&list[i])
	}
	return list, err
}

// List answers the displays of a branch with their live status.
// GET /displays?branch_id=
func (v *Display_view) List(w http.ResponseWriter, req *http.Request) {
	b, ok := resolve_branch(w, req)
	if !ok {
		return
	}
	list, err := displays_with_status(b.ID)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, list)
}

func load_display(w http.ResponseWriter, req *http.Request) (*db.Display_table, bool) {
	id, ok := path_id(w, req)
	if !ok {
		return nil, false
	}
	d, err := db.Display.By_id(id)
	if err != nil {
		internal_error(w, err)
		return nil, false
	}
	if d == nil {
		not_found(w, "display not found")
		return nil, false
	}
	if !can_access(current_user(req), d.Branch_id) {
		forbidden(w, "no access to this branch")
		return nil, false
	}
	return with_status(d), true
}

// Get answers one display.
// GET /displays/{id}
func (v *Display_view) Get(w http.ResponseWriter, req *http.Request) {
	if d, ok := load_display(w, req); ok {
		write_json(w, http.StatusOK, d)
	}
}

// validate_overrides checks layout_overrides: settings whose audience
// includes display, not assets, not deprecated, with valid values.
func validate_overrides(raw json.RawMessage) error {
	var obj map[string]any
	if err := json.Unmarshal(raw, &obj); err != nil || obj == nil {
		return serializers.Field_error("layout_overrides", "invalid_type", "must be an object of display settings")
	}
	keys := make([]string, 0, len(obj))
	for k := range obj {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var issues []serializers.Issue
	for _, key := range keys {
		path := "layout_overrides." + key
		def := catalog.Setting_by_key(key)
		switch {
		case def == nil:
			issues = append(issues, serializers.Issue{Path: path, Code: "unknown_key", Message: "no such setting"})
		case def.Replaced_by != "":
			issues = append(issues, serializers.Issue{Path: path, Code: "deprecated_key", Message: "use " + def.Replaced_by})
		case !catalog.For(def.Audience, "display") || def.Type == "asset":
			issues = append(issues, serializers.Issue{Path: path, Code: "not_overridable", Message: "not a display setting"})
		default:
			issues = append(issues, catalog.Validate_setting(def, path, obj[key], asset_lookup)...)
		}
	}
	if len(issues) > 0 {
		return &serializers.Validation_error{Issues: issues}
	}
	return nil
}

// Update renames, relocates, gives a playlist (null = none) or per-display
// settings to a display, and marks it reviewed (is_new false).
// PATCH /displays/{id} {name?, location?, playlist_id?, layout_overrides?}
func (v *Display_view) Update(w http.ResponseWriter, req *http.Request) {
	d, ok := load_display(w, req)
	if !ok {
		return
	}
	var body struct {
		Name             *string         `json:"name"`
		Location         *string         `json:"location"`
		Playlist_id      json.RawMessage `json:"playlist_id"`
		Layout_overrides json.RawMessage `json:"layout_overrides"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	change := db.Display_change{Name: body.Name, Location: body.Location, Layout_overrides: body.Layout_overrides}
	var errs []error
	if body.Name != nil {
		errs = append(errs, serializers.Field_serializer_map{
			"name": &serializers.String_serializer{Value: strings.TrimSpace(*body.Name), Serialize: func(s *serializers.String_serializer) {
				s.Min(1).Max(100)
			}},
		}.Map_serialize())
	}
	if body.Location != nil && len(*body.Location) > 200 {
		errs = append(errs, serializers.Field_error("location", "too_long", "max length 200"))
	}
	if body.Playlist_id != nil {
		change.Set_playlist = true
		if !is_null(body.Playlist_id) {
			var id int
			if json.Unmarshal(body.Playlist_id, &id) != nil {
				errs = append(errs, serializers.Field_error("playlist_id", "invalid_type", "must be a playlist id or null"))
			} else if p, err := db.Playlist.By_id(id); err != nil {
				internal_error(w, err)
				return
			} else if p == nil || p.Branch_id != d.Branch_id {
				errs = append(errs, serializers.Field_error("playlist_id", "unknown_reference", "no such playlist in this branch"))
			} else {
				change.Playlist_id = &id
			}
		}
	}
	if body.Layout_overrides != nil {
		errs = append(errs, validate_overrides(body.Layout_overrides))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	saved, err := db.Display.Update(d.ID, change)
	if err != nil {
		internal_error(w, err)
		return
	}
	if saved == nil {
		not_found(w, "display not found")
		return
	}
	audit(req, "display.update", "display", d.ID, d, saved, d.Branch_id)
	write_json(w, http.StatusOK, with_status(saved))
}

// Delete forgets a display; it registers again if it connects.
// DELETE /displays/{id}
func (v *Display_view) Delete(w http.ResponseWriter, req *http.Request) {
	d, ok := load_display(w, req)
	if !ok {
		return
	}
	if _, err := db.Display.Delete(d.ID); err != nil {
		internal_error(w, err)
		return
	}
	audit(req, "display.delete", "display", d.ID, d, nil, d.Branch_id)
	w.WriteHeader(http.StatusNoContent)
}

// Command sends a command to a connected display: it gets it, once, in
// the commands of its next /live read. 202; 409 display_offline.
// POST /displays/{id}/command {command, args?}
func (v *Display_view) Command(w http.ResponseWriter, req *http.Request) {
	d, ok := load_display(w, req)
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
	var errs []error
	if !slices.Contains(db.Display_command_names, body.Command) {
		errs = append(errs, serializers.Field_error("command", "not_in_options", "reload, identify, restartApp or clearCache"))
	}
	if is_null(body.Args) {
		body.Args = nil
	}
	if len(body.Args) > 0 && body.Args[0] != '{' {
		errs = append(errs, serializers.Field_error("args", "invalid_type", "must be an object"))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	if d.Status != "online" {
		conflict(w, code_display_offline, "the display is offline", nil)
		return
	}
	c, err := db.Display_command.Create(d.ID, body.Command, body.Args)
	if err != nil {
		internal_error(w, err)
		return
	}
	audit(req, "display.command", "display", d.ID, nil, c, d.Branch_id)
	w.WriteHeader(http.StatusAccepted)
}

// ---------------------------------------------------------------- ads

// List answers the ads of a branch, newest first.
// GET /ads?branch_id=
func (v *Ad_view) List(w http.ResponseWriter, req *http.Request) {
	b, ok := resolve_branch(w, req)
	if !ok {
		return
	}
	list, err := db.Ad.List(b.ID)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, list)
}

// upload_error answers an upload failure: 413 too_large, 415
// unsupported_media, or 400.
func upload_error(w http.ResponseWriter, err error, limit int64) {
	var max_err *http.MaxBytesError
	var unsupported *media.Err_unsupported
	switch {
	case errors.As(err, &max_err):
		write_error(w, http.StatusRequestEntityTooLarge, code_too_large, fmt.Sprintf("larger than %d MB", limit>>20), nil)
	case errors.As(err, &unsupported):
		write_error(w, http.StatusUnsupportedMediaType, code_unsupported_media, err.Error(), nil)
	default:
		invalid(w, err)
	}
}

// read_form reads a multipart body: text fields into fields (max 1 KB
// each), the "file" part through save. Fields must come before the file
// when save needs them.
func read_form(w http.ResponseWriter, req *http.Request, limit int64, names []string,
	save func(file_name string, r io.Reader, fields map[string]string) error) (map[string]string, error) {
	req.Body = http.MaxBytesReader(w, req.Body, limit)
	mr, err := req.MultipartReader()
	if err != nil {
		return nil, errors.New("expected multipart/form-data")
	}
	fields := map[string]string{}
	got_file := false
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		name := part.FormName()
		if name == "file" {
			if got_file {
				return nil, serializers.Field_error("file", "invalid_value", "only one file")
			}
			got_file = true
			if err := save(part.FileName(), part, fields); err != nil {
				return nil, err
			}
			continue
		}
		if !slices.Contains(names, name) {
			return nil, serializers.Field_error(name, "unknown_key", "unknown field")
		}
		raw, err := io.ReadAll(io.LimitReader(part, 1024))
		if err != nil {
			return nil, err
		}
		fields[name] = strings.TrimSpace(string(raw))
	}
	if !got_file {
		return nil, serializers.Field_error("file", "file_missing", "file is required")
	}
	return fields, nil
}

// Create uploads an ad to a branch: video/mp4 (duration and size read from
// it), image/png or image/jpeg; max 500 MB.
// POST /ads multipart: branch_id, file, title?, duration_sec? (ignored for
// videos: read from the file)
func (v *Ad_view) Create(w http.ResponseWriter, req *http.Request) {
	var upload *media.Upload
	defer func() { upload.Discard() }()
	var client_name string
	fields, err := read_form(w, req, media.Max_ad_bytes, []string{"branch_id", "title", "duration_sec"},
		func(name string, r io.Reader, _ map[string]string) error {
			client_name = name
			var err error
			upload, err = media.Save_ad(r)
			return err
		})
	if err != nil {
		upload_error(w, err, media.Max_ad_bytes)
		return
	}
	var errs []error
	branch_id := 0
	if fields["branch_id"] == "" {
		errs = append(errs, serializers.Field_error("branch_id", "required", "missing"))
	} else if _, err := fmt.Sscan(fields["branch_id"], &branch_id); err != nil {
		errs = append(errs, serializers.Field_error("branch_id", "invalid_type", "must be a branch id"))
	}
	title := fields["title"]
	if title == "" {
		title = strings.TrimSuffix(client_name, filepath_ext(client_name))
	}
	if title == "" {
		title = "ad"
	}
	if len(title) > 200 {
		errs = append(errs, serializers.Field_error("title", "too_long", "max length 200"))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	b, ok := load_branch(w, current_user(req), branch_id)
	if !ok {
		return
	}
	a := db.Ad_table{Branch_id: b.ID, Title: title, Kind: "image", Mime_type: upload.Mime_type,
		Size_bytes: upload.Size_bytes, Sha256: upload.Sha256, Duration_sec: upload.Duration_sec,
		Width: upload.Width, Height: upload.Height, File_name: upload.File_name}
	if upload.Mime_type == "video/mp4" {
		a.Kind = "video"
	}
	if err := upload.Keep(); err != nil {
		internal_error(w, err)
		return
	}
	created, err := db.Ad.Create(a)
	if err != nil {
		media.Remove(a.File_name)
		internal_error(w, err)
		return
	}
	audit(req, "ad.create", "ad", created.ID, nil, created, b.ID)
	write_json(w, http.StatusCreated, created)
}

func filepath_ext(name string) string {
	if i := strings.LastIndex(name, "."); i >= 0 {
		return name[i:]
	}
	return ""
}

func load_ad(w http.ResponseWriter, req *http.Request, check_access bool) (*db.Ad_table, bool) {
	id, ok := path_id(w, req)
	if !ok {
		return nil, false
	}
	a, err := db.Ad.By_id(id)
	if err != nil {
		internal_error(w, err)
		return nil, false
	}
	if a == nil {
		not_found(w, "ad not found")
		return nil, false
	}
	if check_access && !can_access(current_user(req), a.Branch_id) {
		forbidden(w, "no access to this branch")
		return nil, false
	}
	return a, true
}

// Delete removes an ad and its file: 409 ad_in_use (details
// {playlist_ids}) while a playlist plays it.
// DELETE /ads/{id}
func (v *Ad_view) Delete(w http.ResponseWriter, req *http.Request) {
	a, ok := load_ad(w, req, true)
	if !ok {
		return
	}
	playlists, err := db.Ad.Playlists_of(a.ID)
	if err != nil {
		internal_error(w, err)
		return
	}
	if len(playlists) > 0 {
		conflict(w, code_ad_in_use, "playlists play this ad", map[string]any{"playlist_ids": playlists})
		return
	}
	if _, err := db.Ad.Delete(a.ID); err != nil {
		internal_error(w, err)
		return
	}
	media.Remove(a.File_name)
	audit(req, "ad.delete", "ad", a.ID, a, nil, a.Branch_id)
	w.WriteHeader(http.StatusNoContent)
}

// File sends the ad's file (no auth; Range and ETag = sha256).
// GET /ads/{id}/file
func (v *Ad_view) File(w http.ResponseWriter, req *http.Request) {
	a, ok := load_ad(w, req, false)
	if ok && !media.Serve(w, req, a.File_name, a.Mime_type, a.Sha256) {
		not_found(w, "file missing")
	}
}

// ---------------------------------------------------------------- playlists

// List answers the playlists of a branch.
// GET /playlists?branch_id=
func (v *Playlist_view) List(w http.ResponseWriter, req *http.Request) {
	b, ok := resolve_branch(w, req)
	if !ok {
		return
	}
	list, err := db.Playlist.List(b.ID)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, list)
}

func load_playlist(w http.ResponseWriter, req *http.Request) (*db.Playlist_table, bool) {
	id, ok := path_id(w, req)
	if !ok {
		return nil, false
	}
	p, err := db.Playlist.By_id(id)
	if err != nil {
		internal_error(w, err)
		return nil, false
	}
	if p == nil {
		not_found(w, "playlist not found")
		return nil, false
	}
	if !can_access(current_user(req), p.Branch_id) {
		forbidden(w, "no access to this branch")
		return nil, false
	}
	return p, true
}

// Get answers one playlist.
// GET /playlists/{id}
func (v *Playlist_view) Get(w http.ResponseWriter, req *http.Request) {
	if p, ok := load_playlist(w, req); ok {
		write_json(w, http.StatusOK, p)
	}
}

// validate_items checks playlist items: ads of the same branch, weight
// 1-10, duration required for images, schedule well formed and in order.
func validate_items(branch_id int, items []db.Playlist_item) ([]serializers.Issue, error) {
	var issues []serializers.Issue
	add := func(path, code, msg string) {
		issues = append(issues, serializers.Issue{Path: path, Code: code, Message: msg})
	}
	for i := range items {
		it := &items[i]
		p := "items." + itoa(i)
		a, err := db.Ad.By_id(it.Ad_id)
		if err != nil {
			return nil, err
		}
		if a == nil || a.Branch_id != branch_id {
			add(p+".ad_id", "unknown_reference", "no such ad in this branch")
		}
		if it.Weight == 0 {
			it.Weight = 1
		}
		if it.Weight < 1 || it.Weight > 10 {
			add(p+".weight", "out_of_range", "must be 1-10")
		}
		if it.Duration_sec != nil && (*it.Duration_sec < 1 || *it.Duration_sec > 3600) {
			add(p+".duration_sec", "out_of_range", "must be 1-3600 seconds")
		}
		if a != nil && a.Kind == "image" && it.Duration_sec == nil {
			add(p+".duration_sec", "duration_required", "an image needs a duration")
		}
		if s := it.Schedule; s != nil {
			if s.Days_of_week == nil {
				s.Days_of_week = []int{}
			}
			seen := map[int]bool{}
			for j, d := range s.Days_of_week {
				dp := fmt.Sprintf("%s.schedule.days_of_week.%d", p, j)
				if d < 0 || d > 6 {
					add(dp, "out_of_range", "days are 0 (Sunday) to 6")
				}
				if seen[d] {
					add(dp, "duplicate_item", "day listed twice")
				}
				seen[d] = true
			}
			for name, v := range map[string]*string{"start_date": s.Start_date, "end_date": s.End_date} {
				if v != nil && !date_re.MatchString(*v) {
					add(p+".schedule."+name, "invalid_format", "must be YYYY-MM-DD")
				}
			}
			for name, v := range map[string]*string{"start_time": s.Start_time, "end_time": s.End_time} {
				if v != nil && !hhmm_re.MatchString(*v) {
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
	}
	sort.SliceStable(issues, func(i, j int) bool { return issues[i].Path < issues[j].Path })
	return issues, nil
}

func save_playlist(w http.ResponseWriter, req *http.Request, before *db.Playlist_table, branch_id int, name *string, items []db.Playlist_item) {
	var issues []serializers.Issue
	if name != nil {
		trimmed := strings.TrimSpace(*name)
		name = &trimmed
		if trimmed == "" || len(trimmed) > 100 {
			issues = append(issues, serializers.Issue{Path: "name", Code: "too_short", Message: "1-100 characters"})
		}
	}
	if items != nil {
		found, err := validate_items(branch_id, items)
		if err != nil {
			internal_error(w, err)
			return
		}
		issues = append(issues, found...)
	}
	if len(issues) > 0 {
		invalid(w, &serializers.Validation_error{Issues: issues})
		return
	}
	id := 0
	if before != nil {
		id = before.ID
	}
	saved, err := db.Playlist.Save(id, branch_id, name, items)
	if err != nil {
		internal_error(w, err)
		return
	}
	if saved == nil {
		not_found(w, "playlist not found")
		return
	}
	if before == nil {
		audit(req, "playlist.create", "playlist", saved.ID, nil, saved, branch_id)
		write_json(w, http.StatusCreated, saved)
		return
	}
	audit(req, "playlist.update", "playlist", saved.ID, before, saved, branch_id)
	write_json(w, http.StatusOK, saved)
}

// Create adds a playlist to a branch; items may only use its ads.
// POST /playlists {branch_id, name, items: [{ad_id, duration_sec, weight, schedule}]}
func (v *Playlist_view) Create(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Branch_id int                `json:"branch_id"`
		Name      *string            `json:"name"`
		Items     []db.Playlist_item `json:"items"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if body.Name == nil {
		body.Name = new(string)
	}
	if body.Items == nil {
		body.Items = []db.Playlist_item{}
	}
	b, ok := load_branch(w, current_user(req), body.Branch_id)
	if ok {
		save_playlist(w, req, nil, b.ID, body.Name, body.Items)
	}
}

// Update renames a playlist and/or replaces its items.
// PATCH /playlists/{id} {name?, items?}
func (v *Playlist_view) Update(w http.ResponseWriter, req *http.Request) {
	p, ok := load_playlist(w, req)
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
	save_playlist(w, req, p, p.Branch_id, body.Name, body.Items)
}

// Delete removes a playlist: 409 playlist_in_use (details {display_ids})
// while a display plays it.
// DELETE /playlists/{id}
func (v *Playlist_view) Delete(w http.ResponseWriter, req *http.Request) {
	p, ok := load_playlist(w, req)
	if !ok {
		return
	}
	used, err := db.Playlist.Used_by(p.ID)
	if err != nil {
		internal_error(w, err)
		return
	}
	if len(used) > 0 {
		conflict(w, code_playlist_in_use, "displays play this playlist", map[string]any{"display_ids": used})
		return
	}
	if _, err := db.Playlist.Delete(p.ID); err != nil {
		internal_error(w, err)
		return
	}
	audit(req, "playlist.delete", "playlist", p.ID, p, nil, p.Branch_id)
	w.WriteHeader(http.StatusNoContent)
}
