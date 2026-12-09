package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"ticket/internal/catalog"
	"ticket/internal/db"
	"ticket/internal/serializers"
	"ticket/internal/settings"
)

type Setting_view struct{}
type Text_view struct{}
type Branch_view struct{}

var (
	Setting Setting_view
	Text    Text_view
	Branch  Branch_view
)

// asset_lookup lets the catalog check asset settings.
func asset_lookup(id int) (string, string, bool) {
	a, err := db.Asset.By_id(int64(id))
	if err != nil || a == nil {
		return "", "", false
	}
	return a.Kind, a.Language, true
}

type setting_item struct {
	catalog.Setting
	Value          any         `json:"value"`          // effective branch value
	Is_set         bool        `json:"is_set"`         // false = the default
	Service_values map[int]any `json:"service_values"` // per-service overrides
}

// List answers every setting definition with its value.
// GET /settings
func (v *Setting_view) List(w http.ResponseWriter, req *http.Request) {
	items := make([]setting_item, len(catalog.Settings))
	for i, s := range catalog.Settings {
		_, set := settings.Branch_value(s.Key)
		items[i] = setting_item{Setting: s, Value: settings.Get(s.Key, 0), Is_set: set,
			Service_values: settings.Service_values(s.Key)}
	}
	write_list(w, items)
}

// Update sets settings for the branch, or for one service (service_id).
// A null value resets the setting to its default. Every value is checked
// before any is saved.
// PATCH /settings {service_id?, values: {key: value | null}}
func (v *Setting_view) Update(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Service_id int                        `json:"service_id"`
		Values     map[string]json.RawMessage `json:"values"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if len(body.Values) == 0 {
		invalid_field(w, "values", "required", "nothing to change")
		return
	}
	// One server per branch: the branch and global scopes are the same.
	scopes := []string{"global", "branch"}
	if body.Service_id != 0 {
		scopes = []string{"service"}
		s, err := db.Service.By_id(int64(body.Service_id))
		if err != nil {
			internal_error(w, err)
			return
		}
		if s == nil {
			invalid_field(w, "service_id", "unknown_reference", "no such service")
			return
		}
	}

	var issues []serializers.Issue
	save := map[string]json.RawMessage{}
	for key, raw := range body.Values {
		def := catalog.Setting_by_key(key)
		if def == nil {
			issues = append(issues, serializers.Issue{Path: key, Code: "unknown_key", Message: "no such setting"})
			continue
		}
		if !slices.ContainsFunc(scopes, func(sc string) bool { return slices.Contains(def.Scopes, sc) }) {
			issues = append(issues, serializers.Issue{Path: key, Code: "scope_not_allowed",
				Message: fmt.Sprintf("can't be set per %s", scopes[0])})
			continue
		}
		if string(raw) == "null" {
			save[key] = nil // reset to default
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
	if len(issues) > 0 {
		invalid(w, &serializers.Validation_error{Issues: issues})
		return
	}
	if err := db.Setting.Save(body.Service_id, save); err != nil {
		internal_error(w, err)
		return
	}
	if err := settings.Reload(); err != nil {
		internal_error(w, err)
		return
	}
	v.List(w, req)
}

type text_item struct {
	catalog.Text
	Value  map[string]string `json:"value"`  // effective, every language
	Custom map[string]string `json:"custom"` // the languages the admin changed
}

// List answers every UI text with its value.
// GET /texts
func (v *Text_view) List(w http.ResponseWriter, req *http.Request) {
	items := make([]text_item, len(catalog.Texts))
	for i, t := range catalog.Texts {
		items[i] = text_item{Text: t, Value: settings.Text(t.Key), Custom: settings.Custom_text(t.Key)}
	}
	write_list(w, items)
}

// Update changes UI texts. A null text resets it to the defaults.
// PATCH /texts {key: {fr?, en?, ar?} | null}
func (v *Text_view) Update(w http.ResponseWriter, req *http.Request) {
	var body map[string]json.RawMessage
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if len(body) == 0 {
		invalid_field(w, "", "required", "nothing to change")
		return
	}
	var issues []serializers.Issue
	save := map[string]map[string]string{}
	for key, raw := range body {
		def := catalog.Text_by_key(key)
		if def == nil {
			issues = append(issues, serializers.Issue{Path: key, Code: "unknown_key", Message: "no such text"})
			continue
		}
		if string(raw) == "null" {
			save[key] = nil
			continue
		}
		var value any
		if err := json.Unmarshal(raw, &value); err != nil {
			issues = append(issues, serializers.Issue{Path: key, Code: "invalid_type", Message: err.Error()})
			continue
		}
		obj, ok := value.(map[string]any)
		if !ok {
			issues = append(issues, serializers.Issue{Path: key, Code: "invalid_type", Message: "must be an object {fr, en, ar}"})
			continue
		}
		found := catalog.Validate_i18n(key, value, def.Max_length, false)
		// A partial change keeps the other languages: fr isn't required here.
		found = slices.DeleteFunc(found, func(is serializers.Issue) bool { return is.Code == "required" })
		for lang, text := range obj {
			if s, ok := text.(string); ok && strings.TrimSpace(s) == "" {
				found = append(found, serializers.Issue{Path: key + "." + lang, Code: "too_short", Message: "can't be empty"})
			}
		}
		if len(found) > 0 {
			issues = append(issues, found...)
			continue
		}
		langs := map[string]string{}
		for lang, text := range obj {
			langs[lang] = text.(string)
		}
		save[key] = langs
	}
	if len(issues) > 0 {
		invalid(w, &serializers.Validation_error{Issues: issues})
		return
	}
	if err := db.Text.Save(save); err != nil {
		internal_error(w, err)
		return
	}
	if err := settings.Reload(); err != nil {
		internal_error(w, err)
		return
	}
	v.List(w, req)
}

// Get answers the branch.
// GET /branch
func (v *Branch_view) Get(w http.ResponseWriter, req *http.Request) {
	b, err := db.Branch.Main()
	if err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusOK, b)
}

// Update renames the branch or changes its code or time zone.
// PATCH /branch {code?, name?, timezone?}
func (v *Branch_view) Update(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Code     *string         `json:"code"`
		Name     json.RawMessage `json:"name"`
		Timezone *string         `json:"timezone"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	var errs []error
	if body.Code != nil {
		errs = append(errs, serializers.Field_serializer_map{
			"code": &serializers.String_serializer{Value: *body.Code, Serialize: func(s *serializers.String_serializer) {
				s.Min(1).Max(20).No_shell_chars().No_path_traversal()
			}},
		}.Map_serialize())
	}
	if body.Name != nil {
		var name any
		json.Unmarshal(body.Name, &name)
		if found := catalog.Validate_i18n("name", name, 100, false); len(found) > 0 {
			errs = append(errs, &serializers.Validation_error{Issues: found})
		}
	}
	if body.Timezone != nil {
		if _, err := time.LoadLocation(*body.Timezone); err != nil || *body.Timezone == "" {
			errs = append(errs, serializers.Field_error("timezone", "invalid_value", "unknown time zone"))
		}
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	b, err := db.Branch.Update(body.Code, body.Name, body.Timezone)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusOK, b)
}
