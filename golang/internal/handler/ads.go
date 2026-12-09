package handler

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"ticket/internal/db"
	"ticket/internal/media"
	"ticket/internal/serializers"
)

// List answers every ad, in play order.
// GET /ads
func (v *Ad_view) List(w http.ResponseWriter, req *http.Request) {
	ads, err := db.Ad.List()
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, ads)
}

// ad_form is a parsed multipart request. A nil field was not sent.
type ad_form struct {
	title    *string
	position *int
	active   *bool
	start_at **time.Time // set to a nil *time.Time when sent empty (clears it)
	end_at   **time.Time
	upload   *media.Upload // nil when no file was sent
	info     db.File_info  // read from the uploaded file
}

func parse_time(path, v string) (*time.Time, error) {
	if v == "" {
		return nil, nil
	}
	t, err := time.Parse(time.RFC3339, v)
	if err != nil {
		return nil, serializers.Field_error(path, "invalid_format", "must be RFC3339, e.g. 2026-12-31T08:00:00+01:00")
	}
	return &t, nil
}

// parse_ad_form reads the multipart body part by part, so a large video goes
// straight to disk instead of memory. On error the upload is discarded and
// the error response is written; ok reports whether the caller should go on.
func parse_ad_form(w http.ResponseWriter, req *http.Request) (f *ad_form, ok bool) {
	req.Body = http.MaxBytesReader(w, req.Body, media.Max_upload_bytes)
	f = &ad_form{}
	fail := func(err error) (*ad_form, bool) {
		f.upload.Discard()
		var max_err *http.MaxBytesError
		if errors.As(err, &max_err) {
			write_error(w, http.StatusRequestEntityTooLarge, code_payload_too_large,
				fmt.Sprintf("upload larger than %d MB", media.Max_upload_bytes>>20), nil)
			return nil, false
		}
		invalid(w, err)
		return nil, false
	}
	mr, err := req.MultipartReader()
	if err != nil {
		return fail(errors.New("expected multipart/form-data"))
	}
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			return fail(err)
		}
		name := part.FormName()
		if name == "file" {
			if f.upload != nil {
				return fail(serializers.Field_error("file", "invalid_value", "only one file allowed"))
			}
			if f.upload, f.info, err = media.Save_mp4(part.FileName(), part); err != nil {
				return fail(err)
			}
			continue
		}
		raw, err := io.ReadAll(io.LimitReader(part, 1024))
		if err != nil {
			return fail(err)
		}
		value := strings.TrimSpace(string(raw))
		switch name {
		case "title":
			f.title = &value
		case "position":
			n, err := strconv.Atoi(value)
			if err != nil {
				return fail(serializers.Field_error("position", "invalid_type", "must be an integer"))
			}
			f.position = &n
		case "active":
			b, err := strconv.ParseBool(value)
			if err != nil {
				return fail(serializers.Field_error("active", "invalid_type", "must be true or false"))
			}
			f.active = &b
		case "start_at", "end_at":
			t, err := parse_time(name, value)
			if err != nil {
				return fail(err)
			}
			if name == "start_at" {
				f.start_at = &t
			} else {
				f.end_at = &t
			}
		default:
			return fail(serializers.Field_error(name, "unknown_key", fmt.Sprintf("unknown field %q", name)))
		}
	}
	return f, true
}

// apply copies the sent fields onto a and validates the result.
func (f *ad_form) apply(a *db.Ad_table) error {
	if f.title != nil {
		a.Title = *f.title
	}
	if f.position != nil {
		a.Position = *f.position
	}
	if f.active != nil {
		a.Active = *f.active
	}
	if f.start_at != nil {
		a.Start_at = *f.start_at
	}
	if f.end_at != nil {
		a.End_at = *f.end_at
	}
	err := serializers.Field_serializer_map{
		"title": &serializers.String_serializer{Value: a.Title, Serialize: func(s *serializers.String_serializer) {
			s.Min(1).Max(200)
		}},
		"position": &serializers.Int_serializer{Value: a.Position, Serialize: func(s *serializers.Int_serializer) {
			s.Min(0).Max(100000)
		}},
	}.Map_serialize()
	var order error
	if a.Start_at != nil && a.End_at != nil && !a.End_at.After(*a.Start_at) {
		order = serializers.Field_error("end_at", "range_order", "must be after start_at")
	}
	return serializers.Join(err, order)
}

// use_file puts the uploaded file and what was read from it on a.
func (f *ad_form) use_file(a *db.Ad_table) {
	a.File_name = f.upload.File_name
	a.Mime_type, a.Size_bytes, a.Sha256 = f.info.Mime_type, f.info.Size_bytes, f.info.Sha256
	a.Duration_sec, a.Width, a.Height = f.info.Duration_sec, f.info.Width, f.info.Height
}

// Create uploads an mp4 and adds the ad; it joins the default playlist.
// POST /ads multipart: file (required, .mp4), title (required), position,
// active, start_at, end_at (RFC3339)
func (v *Ad_view) Create(w http.ResponseWriter, req *http.Request) {
	f, ok := parse_ad_form(w, req)
	if !ok {
		return
	}
	defer f.upload.Discard()
	if f.upload == nil {
		invalid_field(w, "file", "required", "file is required")
		return
	}
	a := db.Ad_table{Active: true}
	if err := f.apply(&a); err != nil {
		invalid(w, err)
		return
	}
	if err := f.upload.Keep(); err != nil {
		internal_error(w, err)
		return
	}
	f.use_file(&a)
	created, err := db.Ad.Create(a)
	if err != nil {
		media.Remove(a.File_name)
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusCreated, created)
}

// Update changes the sent fields, with the ad's row locked so two admins
// can't overwrite each other. A new file replaces the old one, which is
// deleted once the change is saved. Send start_at or end_at empty to clear it.
// PUT /ads/{id} multipart: file?, title?, position?, active?, start_at?, end_at?
func (v *Ad_view) Update(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	f, ok := parse_ad_form(w, req)
	if !ok {
		return
	}
	defer f.upload.Discard()

	var old_file string
	var invalid_err error
	updated, err := db.Ad.Update_locked(id, func(a *db.Ad_table) error {
		old_file = a.File_name
		if err := f.apply(a); err != nil {
			invalid_err = err
			return err
		}
		if f.upload != nil {
			if err := f.upload.Keep(); err != nil {
				return err
			}
			f.use_file(a)
		}
		return nil
	})
	if invalid_err != nil {
		invalid(w, invalid_err)
		return
	}
	if err != nil || updated == nil {
		if f.upload != nil && f.upload.File_name != old_file {
			media.Remove(f.upload.File_name) // kept but not saved
		}
		if err != nil {
			internal_error(w, err)
		} else {
			not_found(w, "ad not found")
		}
		return
	}
	if f.upload != nil {
		media.Remove(old_file)
	}
	write_json(w, http.StatusOK, updated)
}

// Delete removes the ad and its file. 409 ad_in_use with {playlist_ids}
// while a playlist other than the default one plays it.
// DELETE /ads/{id}
func (v *Ad_view) Delete(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	playlists, err := db.Ad.Playlists_of(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if len(playlists) > 0 {
		write_error(w, http.StatusConflict, "ad_in_use", "playlists play this ad",
			map[string]any{"playlist_ids": playlists})
		return
	}
	file_name, err := db.Ad.Delete(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if file_name == nil {
		not_found(w, "ad not found")
		return
	}
	media.Remove(*file_name)
	w.WriteHeader(http.StatusNoContent)
}
