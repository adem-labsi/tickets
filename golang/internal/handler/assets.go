package handler

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"

	"ticket/internal/catalog"
	"ticket/internal/db"
	"ticket/internal/media"
	"ticket/internal/serializers"
)

type Asset_view struct{}

var Asset Asset_view

// List answers every asset.
// GET /assets
func (v *Asset_view) List(w http.ResponseWriter, req *http.Request) {
	assets, err := db.Asset.List()
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, assets)
}

// Create uploads a branding file. The file part must come after kind and
// language, so it can be checked while it streams to disk.
// POST /assets multipart: kind, name, language (voicePack only), file
func (v *Asset_view) Create(w http.ResponseWriter, req *http.Request) {
	req.Body = http.MaxBytesReader(w, req.Body, media.Max_upload_bytes)
	mr, err := req.MultipartReader()
	if err != nil {
		invalid(w, errors.New("expected multipart/form-data"))
		return
	}
	var kind, name, language string
	var upload *media.Upload
	defer func() { upload.Discard() }()
	fail := func(err error) {
		var max_err *http.MaxBytesError
		if errors.As(err, &max_err) {
			write_error(w, http.StatusRequestEntityTooLarge, code_payload_too_large,
				fmt.Sprintf("upload larger than %d MB", media.Max_upload_bytes>>20), nil)
			return
		}
		invalid(w, err)
	}
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			fail(err)
			return
		}
		switch part.FormName() {
		case "file":
			if upload != nil {
				fail(serializers.Field_error("file", "invalid_value", "only one file allowed"))
				return
			}
			if !slices.Contains(media.Asset_kinds, kind) {
				fail(serializers.Field_error("kind", "not_in_options", "send kind (one of "+strings.Join(media.Asset_kinds, ", ")+") before the file"))
				return
			}
			if kind == "voicePack" && !slices.Contains(catalog.Languages, language) {
				fail(serializers.Field_error("language", "required", "a voice pack needs language (fr, en or ar) before the file"))
				return
			}
			if upload, err = media.Save_asset(kind, language, part); err != nil {
				fail(err)
				return
			}
		case "kind", "name", "language":
			raw, err := io.ReadAll(io.LimitReader(part, 1024))
			if err != nil {
				fail(err)
				return
			}
			value := strings.TrimSpace(string(raw))
			switch part.FormName() {
			case "kind":
				kind = value
			case "name":
				name = value
			case "language":
				language = value
			}
		default:
			fail(serializers.Field_error(part.FormName(), "unknown_key", "unknown field"))
			return
		}
	}
	errs := []error{serializers.Field_serializer_map{
		"name": &serializers.String_serializer{Value: name, Serialize: func(s *serializers.String_serializer) {
			s.Min(1).Max(120)
		}},
		"kind": &serializers.String_serializer{Value: kind, Serialize: func(s *serializers.String_serializer) {
			s.One_of(media.Asset_kinds...)
		}},
	}.Map_serialize()}
	if kind != "voicePack" && language != "" {
		errs = append(errs, serializers.Field_error("language", "invalid_value", "only voice packs have a language"))
	}
	if upload == nil {
		errs = append(errs, serializers.Field_error("file", "file_missing", "file is required"))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	if err := upload.Keep(); err != nil {
		internal_error(w, err)
		return
	}
	a, err := db.Asset.Create(db.Asset_table{Kind: kind, Name: name, Mime_type: upload.Mime_type,
		Size_bytes: upload.Size_bytes, Sha256: upload.Sha256, Language: language, File_name: upload.File_name})
	if err != nil {
		media.Remove(upload.File_name)
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusCreated, a)
}

// Delete removes an asset and its file. 409 asset_in_use, with where it is
// used, while a setting or a service icon refers to it.
// DELETE /assets/{id}
func (v *Asset_view) Delete(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	refs, err := db.Asset.References(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	// Integer settings can hold the same number: keep asset settings only.
	refs = slices.DeleteFunc(refs, func(r map[string]any) bool {
		if r["kind"] != "setting" {
			return false
		}
		def := catalog.Setting_by_key(r["key"].(string))
		return def == nil || def.Type != "asset"
	})
	if len(refs) > 0 {
		write_error(w, http.StatusConflict, "asset_in_use", "the asset is still used", refs)
		return
	}
	file_name, err := db.Asset.Delete(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if file_name == nil {
		not_found(w, "asset not found")
		return
	}
	media.Remove(*file_name)
	w.WriteHeader(http.StatusNoContent)
}
