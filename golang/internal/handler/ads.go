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
func (v *AdView) List(w http.ResponseWriter, req *http.Request) {
	ads, err := db.Ad.List()
	if err != nil {
		internalError(w, err)
		return
	}
	writeList(w, ads)
}

// adForm is a parsed multipart request. A nil field was not sent.
type adForm struct {
	title    *string
	position *int
	active   *bool
	startAt  **time.Time // set to a nil *time.Time when sent empty (clears it)
	endAt    **time.Time
	upload   *media.Upload // nil when no file was sent
}

func parseTime(path, v string) (*time.Time, error) {
	if v == "" {
		return nil, nil
	}
	t, err := time.Parse(time.RFC3339, v)
	if err != nil {
		return nil, serializers.FieldError(path, "invalid_format", "must be RFC3339, e.g. 2026-12-31T08:00:00+01:00")
	}
	return &t, nil
}

// parseAdForm reads the multipart body part by part, so a large video goes
// straight to disk instead of memory. On error the upload is discarded and
// the error response is written; ok reports whether the caller should go on.
func parseAdForm(w http.ResponseWriter, req *http.Request) (f *adForm, ok bool) {
	req.Body = http.MaxBytesReader(w, req.Body, media.MaxUploadBytes)
	f = &adForm{}
	fail := func(err error) (*adForm, bool) {
		f.upload.Discard()
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeError(w, http.StatusRequestEntityTooLarge, codePayloadTooLarge,
				fmt.Sprintf("upload larger than %d MB", media.MaxUploadBytes>>20), nil)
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
				return fail(serializers.FieldError("file", "invalid_value", "only one file allowed"))
			}
			if f.upload, err = media.SaveMP4(part.FileName(), part); err != nil {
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
				return fail(serializers.FieldError("position", "invalid_type", "must be an integer"))
			}
			f.position = &n
		case "active":
			b, err := strconv.ParseBool(value)
			if err != nil {
				return fail(serializers.FieldError("active", "invalid_type", "must be true or false"))
			}
			f.active = &b
		case "start_at", "end_at":
			t, err := parseTime(name, value)
			if err != nil {
				return fail(err)
			}
			if name == "start_at" {
				f.startAt = &t
			} else {
				f.endAt = &t
			}
		default:
			return fail(serializers.FieldError(name, "unknown_key", fmt.Sprintf("unknown field %q", name)))
		}
	}
	return f, true
}

// apply copies the sent fields onto a and validates the result.
func (f *adForm) apply(a *db.AdTable) error {
	if f.title != nil {
		a.Title = *f.title
	}
	if f.position != nil {
		a.Position = *f.position
	}
	if f.active != nil {
		a.Active = *f.active
	}
	if f.startAt != nil {
		a.StartAt = *f.startAt
	}
	if f.endAt != nil {
		a.EndAt = *f.endAt
	}
	err := serializers.FieldSerializerMap{
		"title": &serializers.StringSerializer{Value: a.Title, Serialize: func(s *serializers.StringSerializer) {
			s.Min(1).Max(200)
		}},
		"position": &serializers.IntSerializer{Value: a.Position, Serialize: func(s *serializers.IntSerializer) {
			s.Min(0).Max(100000)
		}},
	}.MapSerialize()
	var order error
	if a.StartAt != nil && a.EndAt != nil && !a.EndAt.After(*a.StartAt) {
		order = serializers.FieldError("end_at", "range_order", "must be after start_at")
	}
	return serializers.Join(err, order)
}

// Create uploads an mp4 and adds the ad.
// POST /ads multipart: file (required, .mp4), title (required), position,
// active, start_at, end_at (RFC3339)
func (v *AdView) Create(w http.ResponseWriter, req *http.Request) {
	f, ok := parseAdForm(w, req)
	if !ok {
		return
	}
	defer f.upload.Discard()
	if f.upload == nil {
		invalidField(w, "file", "required", "file is required")
		return
	}
	a := db.AdTable{Active: true}
	if err := f.apply(&a); err != nil {
		invalid(w, err)
		return
	}
	if err := f.upload.Keep(); err != nil {
		internalError(w, err)
		return
	}
	a.FileName = f.upload.FileName
	created, err := db.Ad.Create(a)
	if err != nil {
		media.Remove(a.FileName)
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

// Update changes the sent fields. A new file replaces the old one, which is
// deleted after the change is saved. Send start_at or end_at empty to clear it.
// PUT /ads/{id} multipart: file?, title?, position?, active?, start_at?, end_at?
func (v *AdView) Update(w http.ResponseWriter, req *http.Request) {
	id, ok := pathID(w, req)
	if !ok {
		return
	}
	f, ok := parseAdForm(w, req)
	if !ok {
		return
	}
	defer f.upload.Discard()

	a, err := db.Ad.ByID(id)
	if err != nil {
		internalError(w, err)
		return
	}
	if a == nil {
		notFound(w, "ad not found")
		return
	}
	oldFile := a.FileName
	if err := f.apply(a); err != nil {
		invalid(w, err)
		return
	}
	if f.upload != nil {
		if err := f.upload.Keep(); err != nil {
			internalError(w, err)
			return
		}
		a.FileName = f.upload.FileName
	}
	updated, err := db.Ad.Update(*a)
	if err != nil || updated == nil {
		if f.upload != nil {
			media.Remove(f.upload.FileName)
		}
		if err != nil {
			internalError(w, err)
		} else {
			notFound(w, "ad not found")
		}
		return
	}
	if f.upload != nil {
		media.Remove(oldFile)
	}
	writeJSON(w, http.StatusOK, updated)
}

// Delete removes the ad and its file.
// DELETE /ads/{id}
func (v *AdView) Delete(w http.ResponseWriter, req *http.Request) {
	id, ok := pathID(w, req)
	if !ok {
		return
	}
	fileName, err := db.Ad.Delete(id)
	if err != nil {
		internalError(w, err)
		return
	}
	if fileName == nil {
		notFound(w, "ad not found")
		return
	}
	media.Remove(*fileName)
	w.WriteHeader(http.StatusNoContent)
}
