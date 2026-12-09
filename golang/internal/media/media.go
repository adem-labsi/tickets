// Package media stores the ads' mp4 files in MEDIA_DIR. Go only writes and
// deletes them; nginx serves the directory under MEDIA_URL.
package media

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"log"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"ticket/internal/serializers"
	"ticket/internal/shared"
)

// Dir holds the media files.
var Dir = shared.Env("MEDIA_DIR", "/var/lib/tickets/media")

// MaxUploadBytes caps one upload request (MAX_UPLOAD_MB, default 1024).
var MaxUploadBytes = func() int64 {
	mb, err := strconv.ParseInt(shared.Env("MAX_UPLOAD_MB", "1024"), 10, 64)
	if err != nil || mb < 1 {
		log.Fatal("MAX_UPLOAD_MB must be a positive integer")
	}
	return mb << 20
}()

// Setup makes sure the media directory exists.
func Setup() {
	if err := os.MkdirAll(Dir, 0o755); err != nil {
		log.Fatal("media dir: ", err)
	}
}

// Upload is an mp4 being received. It lives under a temporary name until
// Keep; Discard removes it if it wasn't kept.
type Upload struct {
	FileName string // final name: a random hex + ".mp4", so caches never serve a stale video
	tmpPath  string
}

// SaveMP4 streams r to a temp file in Dir. name is the client's file name;
// it must end in .mp4 and the content must start with an "ftyp" box.
// Validation errors are serializers issues on "file".
func SaveMP4(name string, r io.Reader) (*Upload, error) {
	if !strings.EqualFold(filepath.Ext(name), ".mp4") {
		return nil, serializers.FieldError("file", "invalid_format", "only .mp4 files are allowed")
	}
	br := bufio.NewReader(r)
	head, _ := br.Peek(12)
	if len(head) < 12 || !bytes.Equal(head[4:8], []byte("ftyp")) {
		return nil, serializers.FieldError("file", "invalid_format", "not a valid mp4")
	}
	b := make([]byte, 16)
	rand.Read(b)
	u := &Upload{FileName: hex.EncodeToString(b) + ".mp4"}
	u.tmpPath = filepath.Join(Dir, u.FileName+".part")
	out, err := os.OpenFile(u.tmpPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return nil, err
	}
	_, err = io.Copy(out, br)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		u.Discard()
		return nil, err
	}
	return u, nil
}

// Keep moves the upload to its final name.
func (u *Upload) Keep() error {
	if err := os.Rename(u.tmpPath, filepath.Join(Dir, u.FileName)); err != nil {
		return err
	}
	u.tmpPath = ""
	return nil
}

// Discard deletes the upload if it wasn't kept. Safe on a nil Upload.
func (u *Upload) Discard() {
	if u != nil && u.tmpPath != "" {
		os.Remove(u.tmpPath)
		u.tmpPath = ""
	}
}

// Remove deletes a kept file.
func Remove(fileName string) {
	if err := os.Remove(filepath.Join(Dir, fileName)); err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Println("remove media file:", err)
	}
}
