package handler

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"sort"
	"strings"

	"ticket/internal/auth"
	"ticket/internal/catalog"
	"ticket/internal/db"
	"ticket/internal/media"
	"ticket/internal/serializers"
	"ticket/internal/settings"
)

var (
	date_re = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	hhmm_re = regexp.MustCompile(`^([01][0-9]|2[0-3]):[0-5][0-9]$`)
)

// asset_lookup lets the catalog check asset settings.
func asset_lookup(id int) (string, string, bool) {
	a, err := db.Asset.By_id(id)
	if err != nil || a == nil {
		return "", "", false
	}
	lang := ""
	if a.Language != nil {
		lang = *a.Language
	}
	return a.Kind, lang, true
}

// ---------------------------------------------------------------- settings

// Schema answers every setting definition.
// GET /settings/schema
func (v *Setting_view) Schema(w http.ResponseWriter, req *http.Request) {
	write_json(w, http.StatusOK, map[string]any{"version": catalog.Settings_version, "items": catalog.Settings})
}

// read_scope reads scope and scope_id (query or body) and checks the
// caller may see that scope. allowed lists the scopes.
func read_scope(w http.ResponseWriter, req *http.Request, scope string, scope_id *int, allowed []string) (int, bool) {
	if !slices.Contains(allowed, scope) {
		invalid_field(w, "scope", "not_in_options", strings.Join(allowed, ", "))
		return 0, false
	}
	if scope == "global" {
		return 0, true
	}
	if scope_id == nil {
		invalid_field(w, "scope_id", "required", "the branch or service id")
		return 0, false
	}
	switch scope {
	case "branch":
		if _, ok := load_branch(w, current_user(req), *scope_id); !ok {
			return 0, false
		}
	case "service":
		s, err := db.Service.By_id(*scope_id)
		if err != nil {
			internal_error(w, err)
			return 0, false
		}
		if s == nil {
			not_found(w, "service not found")
			return 0, false
		}
	}
	return *scope_id, true
}

func scope_query(w http.ResponseWriter, req *http.Request, allowed []string) (string, int, bool) {
	scope := req.URL.Query().Get("scope")
	var scope_id *int
	if req.URL.Query().Has("scope_id") {
		id, ok := query_int(w, req, "scope_id")
		if !ok {
			return "", 0, false
		}
		scope_id = &id
	}
	id, ok := read_scope(w, req, scope, scope_id, allowed)
	return scope, id, ok
}

// settings_answer is {values set at the scope, effective values}.
func settings_answer(w http.ResponseWriter, scope string, scope_id, branch_id int) {
	values, err := db.Setting.At(scope, scope_id)
	if err != nil {
		internal_error(w, err)
		return
	}
	var effective map[string]any
	switch scope {
	case "global":
		effective = settings.Effective("", 0, 0)
	case "branch":
		effective = settings.Effective("", scope_id, 0)
	default:
		effective = settings.Effective("", branch_id, scope_id)
	}
	write_json(w, http.StatusOK, map[string]any{"values": values, "effective": effective})
}

// Get answers the values set at one scope and the effective values there.
// GET /settings?scope=global|branch|service&scope_id=&branch_id= (branch
// context of a service scope)
func (v *Setting_view) Get(w http.ResponseWriter, req *http.Request) {
	scope, scope_id, ok := scope_query(w, req, []string{"global", "branch", "service"})
	if !ok {
		return
	}
	branch_id, ok := query_int(w, req, "branch_id")
	if ok {
		settings_answer(w, scope, scope_id, branch_id)
	}
}

// Update sets or clears (null) values at one scope. Everything is checked
// first; on any error nothing is saved. A key whose edit_role is above the
// caller's role makes the whole request 403.
// PATCH /settings {scope, scope_id?, values: {key: value | null}}
func (v *Setting_view) Update(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Scope    string                     `json:"scope"`
		Scope_id *int                       `json:"scope_id"`
		Values   map[string]json.RawMessage `json:"values"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	scope_id, ok := read_scope(w, req, body.Scope, body.Scope_id, []string{"global", "branch", "service"})
	if !ok {
		return
	}
	u := current_user(req)
	keys := make([]string, 0, len(body.Values))
	for k := range body.Values {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, key := range keys {
		if def := catalog.Setting_by_key(key); def != nil && !auth.At_least(u.Role, def.Edit_role_or_default()) {
			forbidden(w, fmt.Sprintf("%s needs role %s", key, def.Edit_role_or_default()))
			return
		}
	}
	issues, save := check_settings(body.Scope, body.Values)
	if len(issues) > 0 {
		invalid(w, &serializers.Validation_error{Issues: issues})
		return
	}
	before, err := stored_settings(body.Scope, scope_id, save)
	if err != nil {
		internal_error(w, err)
		return
	}
	if err := db.Setting.Save(nil, body.Scope, scope_id, save, &u.ID); err != nil {
		internal_error(w, err)
		return
	}
	if err := settings.Reload(); err != nil {
		internal_error(w, err)
		return
	}
	after, err := stored_settings(body.Scope, scope_id, save)
	if err != nil {
		internal_error(w, err)
		return
	}
	audit(req, "settings.update", body.Scope, scope_id, before, after, branch_of(body.Scope, scope_id))
	settings_answer(w, body.Scope, scope_id, 0)
}

func branch_of(scope string, id int) int {
	if scope == "branch" {
		return id
	}
	return 0
}

func service_of(scope string, id int) int {
	if scope == "service" {
		return id
	}
	return 0
}

// check_settings validates values for a scope; it returns the issues and
// the values to save (nil = clear).
func check_settings(scope string, values map[string]json.RawMessage) ([]serializers.Issue, map[string]json.RawMessage) {
	var issues []serializers.Issue
	save := map[string]json.RawMessage{}
	for key, raw := range values {
		def := catalog.Setting_by_key(key)
		switch {
		case def == nil:
			issues = append(issues, serializers.Issue{Path: key, Code: "unknown_key", Message: "no such setting"})
			continue
		case def.Replaced_by != "":
			issues = append(issues, serializers.Issue{Path: key, Code: "deprecated_key", Message: "set " + def.Replaced_by + " instead",
				Params: map[string]any{"replaced_by": def.Replaced_by}})
			continue
		case !slices.Contains(def.Scopes, scope):
			issues = append(issues, serializers.Issue{Path: key, Code: "scope_not_allowed", Message: "can't be set at scope " + scope,
				Params: map[string]any{"scopes": def.Scopes}})
			continue
		}
		if raw == nil || is_null(raw) {
			save[key] = nil
			continue
		}
		var value any
		if err := json.Unmarshal(raw, &value); err != nil {
			issues = append(issues, serializers.Issue{Path: key, Code: "invalid_type", Message: err.Error()})
			continue
		}
		if found := catalog.Validate_setting(def, key, value, asset_lookup); len(found) > 0 {
			issues = append(issues, found...)
			continue
		}
		save[key] = raw
	}
	sort.SliceStable(issues, func(i, j int) bool { return issues[i].Path < issues[j].Path })
	return issues, save
}

// ---------------------------------------------------------------- texts

// Catalog answers every customer-facing text with its default.
// GET /texts/catalog
func (v *Text_view) Catalog(w http.ResponseWriter, req *http.Request) {
	write_json(w, http.StatusOK, map[string]any{"version": catalog.Texts_version, "items": catalog.Texts})
}

func texts_answer(w http.ResponseWriter, scope string, scope_id int) {
	values, err := db.Text.At(scope, scope_id)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusOK, map[string]any{"values": values, "effective": settings.Effective_texts("", branch_of(scope, scope_id))})
}

// Get answers the overrides at one scope and the effective texts there.
// GET /texts?scope=global|branch&scope_id=
func (v *Text_view) Get(w http.ResponseWriter, req *http.Request) {
	scope, scope_id, ok := scope_query(w, req, []string{"global", "branch"})
	if ok {
		texts_answer(w, scope, scope_id)
	}
}

// Update replaces or removes (null) overrides at one scope. Each value is
// the whole override there: its languages replace the parent scope's.
// PATCH /texts {scope, scope_id?, values: {key: {fr?, en?, ar?} | null}}
func (v *Text_view) Update(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Scope    string                     `json:"scope"`
		Scope_id *int                       `json:"scope_id"`
		Values   map[string]json.RawMessage `json:"values"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	scope_id, ok := read_scope(w, req, body.Scope, body.Scope_id, []string{"global", "branch"})
	if !ok {
		return
	}
	issues, save := check_texts(body.Values)
	if len(issues) > 0 {
		invalid(w, &serializers.Validation_error{Issues: issues})
		return
	}
	before, err := stored_texts(body.Scope, scope_id, save)
	if err != nil {
		internal_error(w, err)
		return
	}
	if err := db.Text.Save(nil, body.Scope, scope_id, save, &current_user(req).ID); err != nil {
		internal_error(w, err)
		return
	}
	if err := settings.Reload(); err != nil {
		internal_error(w, err)
		return
	}
	after, err := stored_texts(body.Scope, scope_id, save)
	if err != nil {
		internal_error(w, err)
		return
	}
	audit(req, "texts.update", body.Scope, scope_id, before, after, branch_of(body.Scope, scope_id))
	texts_answer(w, body.Scope, scope_id)
}

// check_texts validates text overrides; it returns the issues and the
// overrides to save (nil = remove).
func check_texts(values map[string]json.RawMessage) ([]serializers.Issue, map[string]map[string]string) {
	var issues []serializers.Issue
	save := map[string]map[string]string{}
	for key, raw := range values {
		def := catalog.Text_by_key(key)
		if def == nil {
			issues = append(issues, serializers.Issue{Path: key, Code: "unknown_key", Message: "no such text"})
			continue
		}
		if raw == nil || is_null(raw) {
			save[key] = nil
			continue
		}
		var value any
		if err := json.Unmarshal(raw, &value); err != nil {
			issues = append(issues, serializers.Issue{Path: key, Code: "invalid_type", Message: err.Error()})
			continue
		}
		if found := catalog.Validate_text(def, key, value); len(found) > 0 {
			issues = append(issues, found...)
			continue
		}
		langs := map[string]string{}
		for lang, text := range value.(map[string]any) {
			langs[lang] = text.(string)
		}
		save[key] = langs
	}
	sort.SliceStable(issues, func(i, j int) bool { return issues[i].Path < issues[j].Path })
	return issues, save
}

// ---------------------------------------------------------------- assets

// List answers the bank's assets; kind keeps one kind.
// GET /assets[?kind=]
func (v *Asset_view) List(w http.ResponseWriter, req *http.Request) {
	kind := req.URL.Query().Get("kind")
	if kind != "" && !slices.Contains(media.Asset_kinds, kind) {
		invalid_field(w, "kind", "not_in_options", strings.Join(media.Asset_kinds, ", "))
		return
	}
	list, err := db.Asset.List(kind)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, list)
}

func load_asset(w http.ResponseWriter, req *http.Request) (*db.Asset_table, bool) {
	id, ok := path_id(w, req)
	if !ok {
		return nil, false
	}
	a, err := db.Asset.By_id(id)
	if err != nil {
		internal_error(w, err)
		return nil, false
	}
	if a == nil {
		not_found(w, "asset not found")
		return nil, false
	}
	return a, true
}

// Get answers one asset's metadata.
// GET /assets/{id}
func (v *Asset_view) Get(w http.ResponseWriter, req *http.Request) {
	if a, ok := load_asset(w, req); ok {
		write_json(w, http.StatusOK, a)
	}
}

// File sends the asset's file (no auth; Range and ETag = sha256).
// GET /assets/{id}/file
func (v *Asset_view) File(w http.ResponseWriter, req *http.Request) {
	if a, ok := load_asset(w, req); ok && !media.Serve(w, req, a.File_name, a.Mime_type, a.Sha256) {
		not_found(w, "file missing")
	}
}

// look_kind_allowed: the kinds of the bank's look are superadmin only.
func look_kind_allowed(u *db.User_table, kind string) bool {
	return !slices.Contains(media.Look_kinds, kind) || u.Role == auth.Role_superadmin
}

// Create uploads a branding file (max 20 MB; type read from the content:
// 415 unsupported_media when the kind doesn't take it). kind and language
// must come before the file.
// POST /assets multipart: kind, name?, language (voicePack), file
func (v *Asset_view) Create(w http.ResponseWriter, req *http.Request) {
	u := current_user(req)
	var upload *media.Upload
	defer func() { upload.Discard() }()
	var client_name string
	denied := false
	fields, err := read_form(w, req, media.Max_asset_bytes, []string{"kind", "name", "language"},
		func(name string, r io.Reader, fields map[string]string) error {
			client_name = name
			kind, lang := fields["kind"], fields["language"]
			var errs []error
			if !slices.Contains(media.Asset_kinds, kind) {
				errs = append(errs, serializers.Field_error("kind", "not_in_options", "send kind ("+strings.Join(media.Asset_kinds, ", ")+") before the file"))
			}
			if kind == "voicePack" && !slices.Contains(catalog.Languages, lang) {
				errs = append(errs, serializers.Field_error("language", "required", "a voice pack needs language (fr, en or ar) before the file"))
			}
			if kind != "voicePack" && lang != "" {
				errs = append(errs, serializers.Field_error("language", "invalid_value", "only voice packs have a language"))
			}
			if err := serializers.Join(errs...); err != nil {
				return err
			}
			if !look_kind_allowed(u, kind) {
				denied = true
				return fmt.Errorf("denied")
			}
			var err error
			upload, err = media.Save_asset(kind, lang, r)
			return err
		})
	if denied {
		forbidden(w, "only a superadmin changes the bank's look")
		return
	}
	if err != nil {
		upload_error(w, err, media.Max_asset_bytes)
		return
	}
	name := fields["name"]
	if name == "" {
		name = client_name
	}
	if name == "" || len(name) > 120 {
		invalid_field(w, "name", "too_long", "1-120 characters")
		return
	}
	var lang *string
	if l := fields["language"]; l != "" {
		lang = &l
	}
	if err := upload.Keep(); err != nil {
		internal_error(w, err)
		return
	}
	a, err := db.Asset.Create(db.Asset_table{Kind: fields["kind"], Name: name, Mime_type: upload.Mime_type,
		Size_bytes: upload.Size_bytes, Sha256: upload.Sha256, Language: lang, File_name: upload.File_name})
	if err != nil {
		media.Remove(upload.File_name)
		internal_error(w, err)
		return
	}
	audit(req, "asset.create", "asset", a.ID, nil, a, 0)
	write_json(w, http.StatusCreated, a)
}

// asset_setting_keys are the settings of type asset.
func asset_setting_keys() []string {
	var keys []string
	for _, s := range catalog.Settings {
		if s.Type == "asset" {
			keys = append(keys, s.Key)
		}
	}
	return keys
}

// Delete removes an asset: 409 asset_in_use (details: each reference)
// while a setting or a service uses it; 403 for the look's kinds below
// superadmin.
// DELETE /assets/{id}
func (v *Asset_view) Delete(w http.ResponseWriter, req *http.Request) {
	a, ok := load_asset(w, req)
	if !ok {
		return
	}
	if !look_kind_allowed(current_user(req), a.Kind) {
		forbidden(w, "only a superadmin changes the bank's look")
		return
	}
	refs, err := db.Asset.References(a.ID, asset_setting_keys())
	if err != nil {
		internal_error(w, err)
		return
	}
	if len(refs) > 0 {
		conflict(w, code_asset_in_use, "the asset is still used", refs)
		return
	}
	if _, err := db.Asset.Delete(a.ID); err != nil {
		internal_error(w, err)
		return
	}
	media.Remove(a.File_name)
	audit(req, "asset.delete", "asset", a.ID, a, nil, 0)
	w.WriteHeader(http.StatusNoContent)
}

// stored_settings returns the values stored at this scope for the keys of
// save; a key with no stored value is left out (the audit shows it as added
// or removed).
func stored_settings[T any](scope string, scope_id int, save map[string]T) (map[string]any, error) {
	rows, err := db.Setting.At(scope, scope_id)
	if err != nil {
		return nil, err
	}
	out := map[string]any{}
	for _, r := range rows {
		if _, ok := save[r.Key]; ok {
			var v any
			if err := json.Unmarshal(r.Value, &v); err != nil {
				return nil, err
			}
			out[r.Key] = v
		}
	}
	return out, nil
}

// stored_texts is stored_settings for UI texts.
func stored_texts[T any](scope string, scope_id int, save map[string]T) (map[string]any, error) {
	rows, err := db.Text.At(scope, scope_id)
	if err != nil {
		return nil, err
	}
	out := map[string]any{}
	for _, r := range rows {
		if _, ok := save[r.Key]; ok {
			out[r.Key] = r.Value
		}
	}
	return out, nil
}
