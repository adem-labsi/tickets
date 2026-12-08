// Package ads manages the ads shown on the Monitor Preview: the rows in the
// ads table and their mp4 files in the media directory. Go only stores and
// deletes the files; it does not serve them.
package ads

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"ticket/internal/db"
	"ticket/internal/handler"
	"ticket/internal/serializers"
)

// Ad is one ads row. URL is MEDIA_URL + file name, for players to fetch.
type Ad struct {
	ID        int        `json:"id"`
	Title     string     `json:"title"`
	FileName  string     `json:"file_name"`
	URL       string     `json:"url"`
	Position  int        `json:"position"`
	Active    bool       `json:"active"`
	StartAt   *time.Time `json:"start_at"`
	EndAt     *time.Time `json:"end_at"`
	CreatedAt time.Time  `json:"created_at"`
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

var (
	mediaDir = env("MEDIA_DIR", "/var/lib/tickets/media")
	mediaURL = env("MEDIA_URL", "/media/")
)

// maxUploadBytes caps one upload request (MAX_UPLOAD_MB, default 1024).
var maxUploadBytes = func() int64 {
	mb, err := strconv.ParseInt(env("MAX_UPLOAD_MB", "1024"), 10, 64)
	if err != nil || mb < 1 {
		log.Fatal("MAX_UPLOAD_MB must be a positive integer")
	}
	return mb << 20
}()

// Setup makes sure the media directory exists.
func Setup() {
	if err := os.MkdirAll(mediaDir, 0o755); err != nil {
		log.Fatal("media dir: ", err)
	}
}

const selectAd = `SELECT id, title, file_name, position, active, start_at, end_at, created_at FROM ads `

type scanner interface{ Scan(dest ...any) error }

func scanAd(row scanner) (Ad, error) {
	var a Ad
	err := row.Scan(&a.ID, &a.Title, &a.FileName, &a.Position, &a.Active, &a.StartAt, &a.EndAt, &a.CreatedAt)
	a.URL = mediaURL + a.FileName
	return a, err
}

func listAds(w http.ResponseWriter, query string) {
	rows, err := db.PG.Query(selectAd + query)
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	defer rows.Close()
	list := []Ad{}
	for rows.Next() {
		a, err := scanAd(rows)
		if err != nil {
			handler.InternalError(w, err)
			return
		}
		list = append(list, a)
	}
	if err := rows.Err(); err != nil {
		handler.InternalError(w, err)
		return
	}
	handler.WriteJSON(w, http.StatusOK, list)
}

// List returns every ad for the Admin, in play order.
// GET /ads
func List(w http.ResponseWriter, r *http.Request) {
	listAds(w, `ORDER BY position, id`)
}

// MonitorList returns the ads to play now: active and inside their schedule.
// GET /monitor/ads
func MonitorList(w http.ResponseWriter, r *http.Request) {
	listAds(w, `
		WHERE active
		  AND (start_at IS NULL OR start_at <= now())
		  AND (end_at IS NULL OR end_at > now())
		ORDER BY position, id`)
}

// adForm is a parsed multipart request. A nil field was not sent.
type adForm struct {
	title    *string
	position *int
	active   *bool
	startAt  **time.Time // set to a nil *time.Time when sent empty (clears it)
	endAt    **time.Time
	tmpFile  string // uploaded mp4 in mediaDir, "" when no file was sent
	fileName string // final name tmpFile gets renamed to
}

// removeTmp deletes the uploaded file if it wasn't kept.
func (f *adForm) removeTmp() {
	if f.tmpFile != "" {
		os.Remove(f.tmpFile)
	}
}

func newFileName() string {
	b := make([]byte, 16)
	rand.Read(b)
	return hex.EncodeToString(b) + ".mp4"
}

// saveMP4 streams the part to a temp file in mediaDir and checks it is an
// mp4 (an "ftyp" box at the start of the file).
func saveMP4(part *multipart.Part, f *adForm) error {
	if !strings.EqualFold(filepath.Ext(part.FileName()), ".mp4") {
		return errors.New("file: only .mp4 files are allowed")
	}
	br := bufio.NewReader(part)
	head, _ := br.Peek(12)
	if len(head) < 12 || !bytes.Equal(head[4:8], []byte("ftyp")) {
		return errors.New("file: not a valid mp4")
	}
	f.fileName = newFileName()
	f.tmpFile = filepath.Join(mediaDir, f.fileName+".part")
	out, err := os.OpenFile(f.tmpFile, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, br)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	return err
}

func parseTime(v string) (*time.Time, error) {
	if v == "" {
		return nil, nil
	}
	t, err := time.Parse(time.RFC3339, v)
	if err != nil {
		return nil, errors.New("must be RFC3339, e.g. 2026-12-31T08:00:00+01:00")
	}
	return &t, nil
}

// parseForm reads the multipart body part by part, so a large video goes
// straight to disk instead of memory. On error the temp file is removed.
func parseForm(w http.ResponseWriter, r *http.Request) (*adForm, error) {
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadBytes)
	mr, err := r.MultipartReader()
	if err != nil {
		return nil, errors.New("expected multipart/form-data")
	}
	f := &adForm{}
	fail := func(err error) (*adForm, error) {
		f.removeTmp()
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return nil, fmt.Errorf("upload larger than %d MB", maxUploadBytes>>20)
		}
		return nil, err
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
			if f.tmpFile != "" {
				return fail(errors.New("file: only one file allowed"))
			}
			if err := saveMP4(part, f); err != nil {
				return fail(err)
			}
			continue
		}
		raw, err := io.ReadAll(io.LimitReader(part, 1024))
		if err != nil {
			return fail(err)
		}
		v := strings.TrimSpace(string(raw))
		switch name {
		case "title":
			f.title = &v
		case "position":
			n, err := strconv.Atoi(v)
			if err != nil {
				return fail(errors.New("position: must be an integer"))
			}
			f.position = &n
		case "active":
			b, err := strconv.ParseBool(v)
			if err != nil {
				return fail(errors.New("active: must be true or false"))
			}
			f.active = &b
		case "start_at", "end_at":
			t, err := parseTime(v)
			if err != nil {
				return fail(fmt.Errorf("%s: %w", name, err))
			}
			if name == "start_at" {
				f.startAt = &t
			} else {
				f.endAt = &t
			}
		default:
			return fail(fmt.Errorf("unknown field %q", name))
		}
	}
	return f, nil
}

// apply copies the sent fields onto a and validates the result.
func (f *adForm) apply(a *Ad) error {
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
	if err == nil && a.StartAt != nil && a.EndAt != nil && !a.EndAt.After(*a.StartAt) {
		err = errors.New("end_at: must be after start_at")
	}
	return err
}

// keepFile moves the temp upload to its final name.
func (f *adForm) keepFile() error {
	if err := os.Rename(f.tmpFile, filepath.Join(mediaDir, f.fileName)); err != nil {
		return err
	}
	f.tmpFile = ""
	return nil
}

func removeMedia(fileName string) {
	if err := os.Remove(filepath.Join(mediaDir, fileName)); err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Println("remove media file:", err)
	}
}

// Create uploads an mp4 and adds the ad.
// POST /ads multipart: file (required, .mp4), title (required), position,
// active, start_at, end_at (RFC3339)
func Create(w http.ResponseWriter, r *http.Request) {
	f, err := parseForm(w, r)
	if err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	defer f.removeTmp()
	if f.tmpFile == "" {
		handler.WriteError(w, http.StatusBadRequest, "file: required")
		return
	}
	a := Ad{Active: true}
	if err := f.apply(&a); err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := f.keepFile(); err != nil {
		handler.InternalError(w, err)
		return
	}
	a, err = scanAd(db.PG.QueryRow(`
		INSERT INTO ads (title, file_name, position, active, start_at, end_at)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, title, file_name, position, active, start_at, end_at, created_at`,
		a.Title, f.fileName, a.Position, a.Active, a.StartAt, a.EndAt))
	if err != nil {
		removeMedia(f.fileName)
		handler.InternalError(w, err)
		return
	}
	handler.WriteJSON(w, http.StatusCreated, a)
}

// Update changes the sent fields. A new file replaces the old one, which is
// deleted after the change is saved. Send start_at or end_at empty to clear it.
// PUT /ads/{id} multipart: file?, title?, position?, active?, start_at?, end_at?
func Update(w http.ResponseWriter, r *http.Request) {
	id, err := handler.PathID(r)
	if err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	f, err := parseForm(w, r)
	if err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	defer f.removeTmp()

	tx, err := db.PG.Begin()
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	defer tx.Rollback()

	a, err := scanAd(tx.QueryRow(selectAd+`WHERE id = $1 FOR UPDATE`, id))
	if errors.Is(err, sql.ErrNoRows) {
		handler.WriteError(w, http.StatusNotFound, "ad not found")
		return
	}
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	oldFile := a.FileName
	if err := f.apply(&a); err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	newFile := f.tmpFile != ""
	if newFile {
		if err := f.keepFile(); err != nil {
			handler.InternalError(w, err)
			return
		}
		a.FileName = f.fileName
	}
	a, err = scanAd(tx.QueryRow(`
		UPDATE ads SET title = $2, file_name = $3, position = $4, active = $5, start_at = $6, end_at = $7
		WHERE id = $1
		RETURNING id, title, file_name, position, active, start_at, end_at, created_at`,
		id, a.Title, a.FileName, a.Position, a.Active, a.StartAt, a.EndAt))
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		if newFile {
			removeMedia(f.fileName)
		}
		handler.InternalError(w, err)
		return
	}
	if newFile {
		removeMedia(oldFile)
	}
	handler.WriteJSON(w, http.StatusOK, a)
}

// Delete removes the ad and its file.
// DELETE /ads/{id}
func Delete(w http.ResponseWriter, r *http.Request) {
	id, err := handler.PathID(r)
	if err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	var fileName string
	err = db.PG.QueryRow(`DELETE FROM ads WHERE id = $1 RETURNING file_name`, id).Scan(&fileName)
	if errors.Is(err, sql.ErrNoRows) {
		handler.WriteError(w, http.StatusNotFound, "ad not found")
		return
	}
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	removeMedia(fileName)
	w.WriteHeader(http.StatusNoContent)
}
