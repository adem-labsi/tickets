// Package media stores the ads' videos and the branding assets in
// MEDIA_DIR. Go writes and deletes them; nginx serves the directory under
// MEDIA_URL.
package media

import (
	"archive/zip"
	"bufio"
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"ticket/internal/db"
	"ticket/internal/serializers"
	"ticket/internal/shared"
)

// Dir holds the media files.
var Dir = shared.Env("MEDIA_DIR", "/var/lib/tickets/media")

// Max_upload_bytes caps one upload request (MAX_UPLOAD_MB, default 1024).
var Max_upload_bytes = func() int64 {
	mb, err := strconv.ParseInt(shared.Env("MAX_UPLOAD_MB", "1024"), 10, 64)
	if err != nil || mb < 1 {
		log.Fatal("MAX_UPLOAD_MB must be a positive integer")
	}
	return mb << 20
}()

// Setup makes sure the media directory exists and fills size, hash and
// duration of ads uploaded before they were stored.
func Setup() {
	if err := os.MkdirAll(Dir, 0o755); err != nil {
		log.Fatal("media dir: ", err)
	}
	ads, err := db.Ad.Without_info()
	if err != nil {
		log.Fatal("media: ", err)
	}
	for _, a := range ads {
		info, err := file_info(filepath.Join(Dir, a.File_name))
		if err != nil {
			log.Printf("media: ad %d (%s): %v", a.ID, a.File_name, err)
			continue
		}
		if err := db.Ad.Set_info(a.ID, info); err != nil {
			log.Fatal("media: ", err)
		}
	}
}

func file_info(path string) (db.File_info, error) {
	f, err := os.Open(path)
	if err != nil {
		return db.File_info{}, err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return db.File_info{}, err
	}
	m, err := read_mp4(path)
	if err != nil {
		return db.File_info{}, err
	}
	return db.File_info{Mime_type: "video/mp4", Size_bytes: n, Sha256: hex.EncodeToString(h.Sum(nil)),
		Duration_sec: m.duration_sec, Width: m.width, Height: m.height}, nil
}

// Upload is a file being received. It lives under a temporary name until
// Keep; Discard removes it if it wasn't kept.
type Upload struct {
	File_name  string // final name: random hex + extension, so caches never serve a stale file
	Mime_type  string
	Size_bytes int64
	Sha256     string
	tmp_path   string
}

// save streams r to a temp file in Dir, hashing it on the way.
func save(r io.Reader, ext, mime_type string) (*Upload, error) {
	b := make([]byte, 16)
	rand.Read(b)
	u := &Upload{File_name: hex.EncodeToString(b) + ext, Mime_type: mime_type}
	u.tmp_path = filepath.Join(Dir, u.File_name+".part")
	out, err := os.OpenFile(u.tmp_path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return nil, err
	}
	h := sha256.New()
	u.Size_bytes, err = io.Copy(io.MultiWriter(out, h), r)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		u.Discard()
		return nil, err
	}
	u.Sha256 = hex.EncodeToString(h.Sum(nil))
	return u, nil
}

// Save_mp4 receives an ad video. name is the client's file name; it must end
// in .mp4, start with an "ftyp" box and have a readable duration.
// Validation errors are serializers issues on "file".
func Save_mp4(name string, r io.Reader) (*Upload, db.File_info, error) {
	if !strings.EqualFold(filepath.Ext(name), ".mp4") {
		return nil, db.File_info{}, serializers.Field_error("file", "invalid_format", "only .mp4 files are allowed")
	}
	br := bufio.NewReader(r)
	head, _ := br.Peek(12)
	if len(head) < 12 || !bytes.Equal(head[4:8], []byte("ftyp")) {
		return nil, db.File_info{}, serializers.Field_error("file", "invalid_format", "not a valid mp4")
	}
	u, err := save(br, ".mp4", "video/mp4")
	if err != nil {
		return nil, db.File_info{}, err
	}
	m, err := read_mp4(u.tmp_path)
	if err != nil {
		u.Discard()
		return nil, db.File_info{}, serializers.Field_error("file", "invalid_format", "not a valid mp4: "+err.Error())
	}
	return u, db.File_info{Mime_type: u.Mime_type, Size_bytes: u.Size_bytes, Sha256: u.Sha256,
		Duration_sec: m.duration_sec, Width: m.width, Height: m.height}, nil
}

// asset_types are the file types each asset kind accepts.
var asset_types = map[string][]string{
	"logo":       {"image/png", "image/svg+xml"},
	"logoMono":   {"image/png", "image/svg+xml"},
	"icon":       {"image/png", "image/svg+xml"},
	"ticketLogo": {"image/png"},
	"background": {"image/png", "image/jpeg"},
	"font":       {"font/ttf", "font/otf"},
	"voicePack":  {"application/zip"},
}

// Asset_kinds are the asset kinds.
var Asset_kinds = []string{"logo", "logoMono", "ticketLogo", "icon", "background", "font", "voicePack"}

var extensions = map[string]string{
	"image/png": ".png", "image/svg+xml": ".svg", "image/jpeg": ".jpg",
	"font/ttf": ".ttf", "font/otf": ".otf", "application/zip": ".zip",
}

// sniff returns the file type from its first bytes, or "".
func sniff(head []byte) string {
	switch {
	case bytes.HasPrefix(head, []byte("\x89PNG\r\n\x1a\n")):
		return "image/png"
	case bytes.HasPrefix(head, []byte{0xFF, 0xD8, 0xFF}):
		return "image/jpeg"
	case bytes.HasPrefix(head, []byte{0, 1, 0, 0}), bytes.HasPrefix(head, []byte("true")):
		return "font/ttf"
	case bytes.HasPrefix(head, []byte("OTTO")):
		return "font/otf"
	case bytes.HasPrefix(head, []byte("PK\x03\x04")):
		return "application/zip"
	case bytes.Contains(bytes.ToLower(head), []byte("<svg")):
		return "image/svg+xml"
	}
	return ""
}

// Save_asset receives a branding file of the given kind. The type is read
// from the content, not the name. A voice pack must hold pack.json whose
// "lang" is language.
func Save_asset(kind, language string, r io.Reader) (*Upload, error) {
	br := bufio.NewReaderSize(r, 1024)
	head, _ := br.Peek(1024)
	mime_type := sniff(head)
	if !slices.Contains(asset_types[kind], mime_type) {
		return nil, serializers.Field_error("file", "asset_kind",
			fmt.Sprintf("a %s must be %s", kind, strings.Join(asset_types[kind], " or ")))
	}
	u, err := save(br, extensions[mime_type], mime_type)
	if err != nil {
		return nil, err
	}
	if kind == "voicePack" {
		if err := check_voice_pack(u.tmp_path, language); err != nil {
			u.Discard()
			return nil, err
		}
	}
	return u, nil
}

// check_voice_pack checks the zip holds pack.json for language and every
// clip pack.json lists.
func check_voice_pack(path, language string) error {
	z, err := zip.OpenReader(path)
	if err != nil {
		return serializers.Field_error("file", "voice_pack_invalid", "not a readable zip")
	}
	defer z.Close()
	files := map[string]*zip.File{}
	for _, f := range z.File {
		files[f.Name] = f
	}
	pf, ok := files["pack.json"]
	if !ok {
		return serializers.Field_error("file", "voice_pack_invalid", "pack.json missing at the root")
	}
	rc, err := pf.Open()
	if err != nil {
		return serializers.Field_error("file", "voice_pack_invalid", "pack.json unreadable")
	}
	defer rc.Close()
	var pack struct {
		Lang  string         `json:"lang"`
		Clips map[string]any `json:"clips"`
	}
	if err := json.NewDecoder(io.LimitReader(rc, 1<<20)).Decode(&pack); err != nil {
		return serializers.Field_error("file", "voice_pack_invalid", "pack.json: "+err.Error())
	}
	if pack.Lang != language {
		return serializers.Field_error("language", "voice_pack_language",
			fmt.Sprintf("pack.json speaks %q, not %q", pack.Lang, language))
	}
	var missing []string
	var walk func(v any)
	walk = func(v any) {
		switch x := v.(type) {
		case string:
			if strings.HasSuffix(x, ".wav") || strings.HasSuffix(x, ".ogg") || strings.HasSuffix(x, ".mp3") || strings.HasSuffix(x, ".opus") {
				if _, ok := files[x]; !ok {
					missing = append(missing, x)
				}
			}
		case map[string]any:
			for _, e := range x {
				walk(e)
			}
		case []any:
			for _, e := range x {
				walk(e)
			}
		}
	}
	walk(pack.Clips)
	if len(missing) > 0 {
		slices.Sort(missing)
		return serializers.Field_error(missing[0], "voice_clip_missing", "clips missing from the zip: "+strings.Join(missing, ", "))
	}
	return nil
}

// Keep moves the upload to its final name.
func (u *Upload) Keep() error {
	if err := os.Rename(u.tmp_path, filepath.Join(Dir, u.File_name)); err != nil {
		return err
	}
	u.tmp_path = ""
	return nil
}

// Discard deletes the upload if it wasn't kept. Safe on a nil Upload.
func (u *Upload) Discard() {
	if u != nil && u.tmp_path != "" {
		os.Remove(u.tmp_path)
		u.tmp_path = ""
	}
}

// Remove deletes a kept file.
func Remove(file_name string) {
	if err := os.Remove(filepath.Join(Dir, file_name)); err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Println("remove media file:", err)
	}
}
