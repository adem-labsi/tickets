// Package media stores the ad files and the branding assets in MEDIA_DIR
// and serves them (Range, ETag = sha256).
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
	"image"
	_ "image/jpeg" // image.DecodeConfig
	_ "image/png"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"ticket/internal/serializers"
	"ticket/internal/shared"
)

// Dir holds the files.
var Dir = shared.Env("MEDIA_DIR", "/var/lib/tickets/media")

// Upload limits (contract): ads 500 MB, assets 20 MB.
const (
	Max_ad_bytes    = 500 << 20
	Max_asset_bytes = 20 << 20
)

// Err_unsupported is a file whose type the kind doesn't accept (415).
type Err_unsupported struct{ Message string }

func (e *Err_unsupported) Error() string { return e.Message }

// Setup makes sure the media directory exists.
func Setup() {
	if err := os.MkdirAll(Dir, 0o755); err != nil {
		log.Fatal("media dir: ", err)
	}
}

// Upload is a file being received. It lives under a temporary name until
// Keep; Discard removes it if it wasn't kept.
type Upload struct {
	File_name    string // random hex + extension, never reused
	Mime_type    string
	Size_bytes   int64
	Sha256       string
	Duration_sec *int // videos
	Width        int  // videos and images
	Height       int
	tmp_path     string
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

var extensions = map[string]string{
	"image/png": ".png", "image/svg+xml": ".svg", "image/jpeg": ".jpg", "video/mp4": ".mp4",
	"font/ttf": ".ttf", "font/otf": ".otf", "application/zip": ".zip",
}

// sniff returns the file type from its first bytes, or "".
func sniff(head []byte) string {
	switch {
	case bytes.HasPrefix(head, []byte("\x89PNG\r\n\x1a\n")):
		return "image/png"
	case bytes.HasPrefix(head, []byte{0xFF, 0xD8, 0xFF}):
		return "image/jpeg"
	case len(head) >= 12 && bytes.Equal(head[4:8], []byte("ftyp")):
		return "video/mp4"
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

// Save_ad receives an ad: an mp4 video (duration and size read from it), or
// a PNG or JPEG image (size read from it). The type comes from the
// content. Another type gives *Err_unsupported.
func Save_ad(r io.Reader) (*Upload, error) {
	br := bufio.NewReaderSize(r, 1024)
	head, _ := br.Peek(1024)
	mime_type := sniff(head)
	if !slices.Contains([]string{"video/mp4", "image/png", "image/jpeg"}, mime_type) {
		return nil, &Err_unsupported{"ads must be video/mp4, image/png or image/jpeg"}
	}
	u, err := save(br, extensions[mime_type], mime_type)
	if err != nil {
		return nil, err
	}
	if mime_type == "video/mp4" {
		m, err := read_mp4(u.tmp_path)
		if err != nil {
			u.Discard()
			return nil, &Err_unsupported{"not a readable mp4: " + err.Error()}
		}
		u.Duration_sec, u.Width, u.Height = &m.duration_sec, m.width, m.height
		return u, nil
	}
	f, err := os.Open(u.tmp_path)
	if err != nil {
		u.Discard()
		return nil, err
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		u.Discard()
		return nil, &Err_unsupported{"not a readable image: " + err.Error()}
	}
	u.Width, u.Height = cfg.Width, cfg.Height
	return u, nil
}

// asset_types are the file types each asset kind accepts (contract AssetKind).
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

// Look_kinds are the kinds only the bank's look uses: superadmin only.
var Look_kinds = []string{"logo", "logoMono", "background", "font", "ticketLogo"}

// Save_asset receives a branding file of the given kind. The type comes
// from the content; one the kind doesn't accept gives *Err_unsupported. A
// voice pack must hold pack.json whose "lang" is language and every clip it
// lists (validation errors).
func Save_asset(kind, language string, r io.Reader) (*Upload, error) {
	br := bufio.NewReaderSize(r, 1024)
	head, _ := br.Peek(1024)
	mime_type := sniff(head)
	if !slices.Contains(asset_types[kind], mime_type) {
		return nil, &Err_unsupported{fmt.Sprintf("a %s must be %s", kind, strings.Join(asset_types[kind], " or "))}
	}
	u, err := save(br, extensions[mime_type], mime_type)
	if err != nil {
		return nil, err
	}
	if kind == "voicePack" {
		if err := Check_voice_pack(u.tmp_path, language); err != nil {
			u.Discard()
			return nil, err
		}
	}
	return u, nil
}

// Check_voice_pack checks the zip holds pack.json for language and every
// clip pack.json lists (one voice_clip_missing issue per missing clip).
func Check_voice_pack(path, language string) error {
	z, err := zip.OpenReader(path)
	if err != nil {
		return serializers.Field_error("file", "voice_pack_invalid", "not a readable zip")
	}
	defer z.Close()
	files := map[string]bool{}
	var pack_file *zip.File
	for _, f := range z.File {
		files[f.Name] = true
		if f.Name == "pack.json" {
			pack_file = f
		}
	}
	if pack_file == nil {
		return serializers.Field_error("file", "voice_pack_invalid", "pack.json missing at the root")
	}
	rc, err := pack_file.Open()
	if err != nil {
		return serializers.Field_error("file", "voice_pack_invalid", "pack.json unreadable")
	}
	defer rc.Close()
	var pack struct {
		Lang  string          `json:"lang"`
		Clips json.RawMessage `json:"clips"`
	}
	if err := json.NewDecoder(io.LimitReader(rc, 1<<20)).Decode(&pack); err != nil {
		return serializers.Field_error("file", "voice_pack_invalid", "pack.json: "+err.Error())
	}
	if pack.Lang != language {
		return &serializers.Validation_error{Issues: []serializers.Issue{{Path: "language", Code: "voice_pack_language",
			Message: fmt.Sprintf("pack.json speaks %q, not %q", pack.Lang, language), Params: map[string]any{"expected": language}}}}
	}
	// Every audio file name in "clips", in the order pack.json lists them.
	var missing []string
	if len(pack.Clips) > 0 {
		dec := json.NewDecoder(bytes.NewReader(pack.Clips))
		for {
			tok, err := dec.Token()
			if err != nil {
				break
			}
			x, ok := tok.(string)
			ext := strings.ToLower(filepath.Ext(x))
			if ok && slices.Contains([]string{".wav", ".ogg", ".mp3", ".opus", ".flac"}, ext) && !files[x] &&
				!slices.Contains(missing, x) {
				missing = append(missing, x)
			}
		}
	}
	if len(missing) == 0 {
		return nil
	}
	issues := make([]serializers.Issue, len(missing))
	for i, m := range missing {
		issues[i] = serializers.Issue{Path: m, Code: "voice_clip_missing", Message: "clip listed in pack.json but not in the zip",
			Params: map[string]any{"clip": m}}
	}
	return &serializers.Validation_error{Issues: issues}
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

// Path returns where a kept file is.
func Path(file_name string) string { return filepath.Join(Dir, file_name) }

// Serve sends a kept file with Range support and an ETag (its sha256), so
// devices download it once and resume a broken download. It reports false
// when the file is missing.
func Serve(w http.ResponseWriter, req *http.Request, file_name, mime_type, sha256 string) bool {
	f, err := os.Open(Path(file_name))
	if err != nil {
		return false
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return false
	}
	w.Header().Set("Content-Type", mime_type)
	w.Header().Set("ETag", `"`+sha256+`"`)
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeContent(w, req, "", st.ModTime(), f)
	return true
}

// Copy_in stores a file read from r (client profile import) and returns its
// upload, kept.
func Copy_in(r io.Reader, mime_type string) (*Upload, error) {
	u, err := save(r, extensions[mime_type], mime_type)
	if err != nil {
		return nil, err
	}
	if err := u.Keep(); err != nil {
		u.Discard()
		return nil, err
	}
	return u, nil
}
