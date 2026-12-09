package handler

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"sort"
	"strconv"
	"time"

	"ticket/internal/auth"
	"ticket/internal/catalog"
	"ticket/internal/db"
	"ticket/internal/media"
	"ticket/internal/serializers"
	"ticket/internal/settings"
)

// profile is profile.json of a client profile zip (contract ClientProfile):
// the bank's global configuration.
type profile struct {
	Format      int                        `json:"format"`
	Exported_at time.Time                  `json:"exported_at"`
	Settings    map[string]json.RawMessage `json:"settings"` // global values; absent = default
	Texts       map[string]json.RawMessage `json:"texts"`    // global overrides; absent = catalog default
	Services    []profile_service          `json:"services"` // matched by code
	Assets      []db.Asset_table           `json:"assets"`   // files in assets/<id>
}

type profile_service struct {
	Code       string          `json:"code"`
	Name       json.RawMessage `json:"name"`
	Active     *bool           `json:"active"`
	Sort_order int             `json:"sort_order"`
	Color      *string         `json:"color"`
	Icon       *int            `json:"icon"` // asset id of the profile
}

// Export downloads the bank's configuration: profile.json and the assets.
// GET /client-profile/export  (bank_admin+)
func (v *Profile_view) Export(w http.ResponseWriter, req *http.Request) {
	p := profile{Format: 1, Exported_at: time.Now(), Settings: map[string]json.RawMessage{}, Texts: map[string]json.RawMessage{}}
	values, err := db.Setting.At("global", 0)
	if err != nil {
		internal_error(w, err)
		return
	}
	for _, sv := range values {
		p.Settings[sv.Key] = sv.Value
	}
	overrides, err := db.Text.At("global", 0)
	if err != nil {
		internal_error(w, err)
		return
	}
	for _, o := range overrides {
		raw, _ := json.Marshal(o.Value)
		p.Texts[o.Key] = raw
	}
	services, err := db.Service.List(false)
	if err != nil {
		internal_error(w, err)
		return
	}
	for _, s := range services {
		active, color := s.Active, s.Color
		p.Services = append(p.Services, profile_service{Code: s.Code, Name: s.Name, Active: &active,
			Sort_order: s.Sort_order, Color: &color, Icon: s.Icon})
	}
	if p.Assets, err = db.Asset.List(""); err != nil {
		internal_error(w, err)
		return
	}
	// By id: an import creates them in this order, so after a reset they get
	// the same ids again.
	sort.Slice(p.Assets, func(i, j int) bool { return p.Assets[i].ID < p.Assets[j].ID })
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	pw, _ := z.Create("profile.json")
	enc := json.NewEncoder(pw)
	enc.SetIndent("", "  ")
	if err := enc.Encode(p); err != nil {
		internal_error(w, err)
		return
	}
	for _, a := range p.Assets {
		f, err := os.Open(media.Path(a.File_name))
		if err != nil {
			internal_error(w, err)
			return
		}
		aw, _ := z.Create("assets/" + strconv.Itoa(a.ID))
		_, err = io.Copy(aw, f)
		f.Close()
		if err != nil {
			internal_error(w, err)
			return
		}
	}
	if err := z.Close(); err != nil {
		internal_error(w, err)
		return
	}
	audit(req, "profile.export", "profile", 0, nil, nil, 0)
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="client-profile-`+time.Now().Format("2006-01-02")+`.zip"`)
	w.Write(buf.Bytes())
}

// profile_change is one change an import makes (contract ClientProfileChange).
type profile_change struct {
	Type   string `json:"type"`   // setting, text, service, asset
	Key    string `json:"key"`    // setting or text key, service code, asset name
	Action string `json:"action"` // add, change, remove, reuse
}

// Import loads a client profile zip. Everything is checked first; on any
// problem nothing changes and details lists every issue. dry_run=true only
// returns the changes. A bank admin whose profile would change the bank's
// look (superadmin settings, look assets) gets 403, dry run included.
// POST /client-profile/import?dry_run= multipart: file  (bank_admin+)
func (v *Profile_view) Import(w http.ResponseWriter, req *http.Request) {
	dry_run := req.URL.Query().Get("dry_run") == "true"
	var data []byte
	_, err := read_form(w, req, 200<<20, nil, func(_ string, r io.Reader, _ map[string]string) error {
		var err error
		data, err = io.ReadAll(r)
		return err
	})
	if err != nil {
		upload_error(w, err, 200<<20)
		return
	}
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		invalid_field(w, "file", "profile_unreadable", "not a zip")
		return
	}
	files := map[string]*zip.File{}
	for _, f := range z.File {
		files[f.Name] = f
	}
	var p profile
	if f := files["profile.json"]; f == nil || read_zip_json(f, &p) != nil {
		invalid_field(w, "profile.json", "profile_unreadable", "profile.json missing or not valid JSON")
		return
	}
	if p.Format != 1 {
		invalid_field(w, "profile.json", "profile_version", "unknown profile format "+strconv.Itoa(p.Format))
		return
	}
	plan, issues, err := plan_import(p, files)
	if err != nil {
		internal_error(w, err)
		return
	}
	if len(issues) > 0 {
		sort.SliceStable(issues, func(i, j int) bool { return issues[i].Path < issues[j].Path })
		invalid(w, &serializers.Validation_error{Issues: issues})
		return
	}
	if current_user(req).Role != auth.Role_superadmin && plan.touches_look {
		forbidden(w, "the profile changes the bank's look: only a superadmin imports it")
		return
	}
	if !dry_run {
		if err := plan.apply(current_user(req).ID); err != nil {
			internal_error(w, err)
			return
		}
		if err := settings.Reload(); err != nil {
			internal_error(w, err)
			return
		}
		audit(req, "profile.import", "profile", 0, nil, plan.changes, 0)
	}
	write_json(w, http.StatusOK, map[string]any{"dry_run": dry_run, "changes": plan.changes})
}

func read_zip_json(f *zip.File, v any) error {
	rc, err := f.Open()
	if err != nil {
		return err
	}
	defer rc.Close()
	return json.NewDecoder(io.LimitReader(rc, 10<<20)).Decode(v)
}

// import_plan is what an import will do.
type import_plan struct {
	changes      []profile_change
	touches_look bool
	new_assets   []planned_asset            // to add
	asset_ids    map[int]int                // profile asset id -> server id (reused ones)
	settings     map[string]json.RawMessage // global values (nil = clear); asset ids still the profile's
	texts        map[string]map[string]string
	services     []db.Service_table // ID 0 = new; Icon = profile asset id
}

type planned_asset struct {
	profile_id int
	meta       db.Asset_table
	data       []byte
}

// plan_import checks the profile and works out its changes.
func plan_import(p profile, files map[string]*zip.File) (*import_plan, []serializers.Issue, error) {
	plan := &import_plan{asset_ids: map[int]int{}}
	var issues []serializers.Issue
	add_issue := func(path, code, msg string) {
		issues = append(issues, serializers.Issue{Path: path, Code: code, Message: msg})
	}
	profile_assets := map[int]db.Asset_table{}

	// Assets: content checked, identical ones reused.
	for _, a := range p.Assets {
		path := "assets." + strconv.Itoa(a.ID)
		profile_assets[a.ID] = a
		f := files["assets/"+strconv.Itoa(a.ID)]
		if f == nil {
			add_issue(path, "file_missing", "assets/"+strconv.Itoa(a.ID)+" is not in the zip")
			continue
		}
		rc, err := f.Open()
		if err != nil {
			add_issue(path, "file_missing", "unreadable file")
			continue
		}
		data, err := io.ReadAll(io.LimitReader(rc, media.Max_asset_bytes+1))
		rc.Close()
		if err != nil || len(data) > media.Max_asset_bytes {
			add_issue(path, "file_missing", "unreadable or larger than 20 MB")
			continue
		}
		sum := sha256.Sum256(data)
		if hex.EncodeToString(sum[:]) != a.Sha256 {
			add_issue(path, "checksum_mismatch", "the file doesn't match its sha256")
			continue
		}
		lang := ""
		if a.Language != nil {
			lang = *a.Language
		}
		if !slices.Contains(media.Asset_kinds, a.Kind) {
			add_issue(path, "asset_kind", "unknown kind "+a.Kind)
			continue
		}
		existing, err := db.Asset.Same_content(a.Sha256, a.Kind, lang)
		if err != nil {
			return nil, nil, err
		}
		if existing != nil {
			plan.asset_ids[a.ID] = existing.ID
			plan.changes = append(plan.changes, profile_change{"asset", a.Name, "reuse"})
			continue
		}
		probe, err := media.Save_asset(a.Kind, lang, bytes.NewReader(data))
		if err != nil {
			var issue_list []serializers.Issue
			if ve, ok := err.(*serializers.Validation_error); ok {
				issue_list = ve.Issues
			} else {
				issue_list = []serializers.Issue{{Code: "asset_kind", Message: err.Error()}}
			}
			for _, is := range issue_list {
				add_issue(path, is.Code, is.Message)
			}
			continue
		}
		probe.Discard()
		meta := a
		meta.Mime_type = probe.Mime_type
		meta.Size_bytes = int64(len(data))
		plan.new_assets = append(plan.new_assets, planned_asset{profile_id: a.ID, meta: meta, data: data})
		plan.changes = append(plan.changes, profile_change{"asset", a.Name, "add"})
		if slices.Contains(media.Look_kinds, a.Kind) {
			plan.touches_look = true
		}
	}
	asset_known := func(id int) (string, string, bool) {
		a, ok := profile_assets[id]
		if !ok {
			return "", "", false
		}
		lang := ""
		if a.Language != nil {
			lang = *a.Language
		}
		return a.Kind, lang, true
	}

	// Settings: global values; absent keys go back to the default.
	plan.settings = map[string]json.RawMessage{}
	for key, raw := range p.Settings {
		def := catalog.Setting_by_key(key)
		path := "settings." + key
		switch {
		case def == nil:
			add_issue(path, "unknown_key", "no such setting")
			continue
		case def.Replaced_by != "":
			add_issue(path, "deprecated_key", "set "+def.Replaced_by+" instead")
			continue
		case !slices.Contains(def.Scopes, "global"):
			add_issue(path, "scope_not_allowed", "not a global setting")
			continue
		}
		var value any
		if json.Unmarshal(raw, &value) != nil {
			add_issue(path, "invalid_type", "not valid JSON")
			continue
		}
		if found := catalog.Validate_setting(def, path, value, asset_known); len(found) > 0 {
			issues = append(issues, found...)
			continue
		}
		plan.settings[key] = raw
	}
	current, err := db.Setting.At("global", 0)
	if err != nil {
		return nil, nil, err
	}
	current_values := map[string]json.RawMessage{}
	for _, sv := range current {
		current_values[sv.Key] = sv.Value
		if _, ok := p.Settings[sv.Key]; !ok {
			plan.settings[sv.Key] = nil
		}
	}
	for key, raw := range plan.settings {
		old, set := current_values[key]
		action := ""
		switch {
		case raw == nil:
			action = "remove"
		case !set:
			action = "add"
		case !same_json(old, plan.remap_setting(key, raw)):
			action = "change"
		}
		if action == "" {
			continue
		}
		plan.changes = append(plan.changes, profile_change{"setting", key, action})
		if def := catalog.Setting_by_key(key); def != nil && def.Edit_role_or_default() == auth.Role_superadmin {
			plan.touches_look = true
		}
	}

	// Texts: global overrides; absent keys go back to the catalog default.
	text_values := map[string]json.RawMessage{}
	for key, raw := range p.Texts {
		text_values[key] = raw
	}
	found, texts := check_texts(text_values)
	for _, is := range found {
		is.Path = "texts." + is.Path
		issues = append(issues, is)
	}
	plan.texts = texts
	current_texts, err := db.Text.At("global", 0)
	if err != nil {
		return nil, nil, err
	}
	current_text := map[string]map[string]string{}
	for _, o := range current_texts {
		current_text[o.Key] = o.Value
		if _, ok := p.Texts[o.Key]; !ok {
			plan.texts[o.Key] = nil
		}
	}
	for key, langs := range plan.texts {
		old, set := current_text[key]
		action := ""
		switch {
		case langs == nil:
			action = "remove"
		case !set:
			action = "add"
		case fmt.Sprint(old) != fmt.Sprint(langs):
			action = "change"
		}
		if action != "" {
			plan.changes = append(plan.changes, profile_change{"text", key, action})
		}
	}

	// Services: matched by code.
	seen := map[string]bool{}
	for _, ps := range p.Services {
		path := "services." + ps.Code
		if !code_re.MatchString(ps.Code) {
			add_issue(path+".code", "invalid_format", "1 or 2 capital letters")
			continue
		}
		if seen[ps.Code] {
			add_issue(path, "duplicate_item", "code listed twice")
			continue
		}
		seen[ps.Code] = true
		if err := i18n_name(path+".name", ps.Name, 60); err != nil {
			issues = append(issues, serializers.Issues_of(err)...)
			continue
		}
		s := db.Service_table{Code: ps.Code, Name: ps.Name, Active: true, Sort_order: ps.Sort_order, Color: "#0B3D91", Icon: ps.Icon}
		if ps.Active != nil {
			s.Active = *ps.Active
		}
		if ps.Color != nil {
			if !color_re.MatchString(*ps.Color) {
				add_issue(path+".color", "invalid_format", "must be a color like #0B3D91")
				continue
			}
			s.Color = *ps.Color
		}
		if ps.Icon != nil {
			if kind, _, ok := asset_known(*ps.Icon); !ok || kind != "icon" {
				add_issue(path+".icon", "asset_not_found", "no icon asset with this id in the profile")
				continue
			}
		}
		existing, err := db.Service.By_code(ps.Code)
		if err != nil {
			return nil, nil, err
		}
		if existing == nil {
			plan.changes = append(plan.changes, profile_change{"service", ps.Code, "add"})
		} else {
			s.ID = existing.ID
			if !same_json(existing.Name, s.Name) || existing.Active != s.Active || existing.Sort_order != s.Sort_order ||
				existing.Color != s.Color || fmt.Sprint(existing.Icon) != fmt.Sprint(plan.remap_icon(s.Icon)) {
				plan.changes = append(plan.changes, profile_change{"service", ps.Code, "change"})
			}
		}
		plan.services = append(plan.services, s)
	}
	if plan.changes == nil {
		plan.changes = []profile_change{}
	}
	return plan, issues, nil
}

func same_json(a, b json.RawMessage) bool {
	var x, y any
	if json.Unmarshal(a, &x) != nil || json.Unmarshal(b, &y) != nil {
		return false
	}
	xa, _ := json.Marshal(x)
	ya, _ := json.Marshal(y)
	return bytes.Equal(xa, ya)
}

// remap_setting replaces a profile asset id by the server's, when known.
func (p *import_plan) remap_setting(key string, raw json.RawMessage) json.RawMessage {
	def := catalog.Setting_by_key(key)
	if def == nil || def.Type != "asset" || raw == nil || is_null(raw) {
		return raw
	}
	var id int
	if json.Unmarshal(raw, &id) != nil {
		return raw
	}
	if server, ok := p.asset_ids[id]; ok {
		return json.RawMessage(strconv.Itoa(server))
	}
	return raw
}

func (p *import_plan) remap_icon(icon *int) *int {
	if icon == nil {
		return nil
	}
	if server, ok := p.asset_ids[*icon]; ok {
		return &server
	}
	return icon
}

// apply makes the changes: new asset files first (removed again if the
// database part fails), then settings, texts and services in one transaction.
func (p *import_plan) apply(user_id int) error {
	var kept []string
	fail := func(err error) error {
		for _, f := range kept {
			media.Remove(f)
		}
		return err
	}
	uploads := map[int]*media.Upload{}
	for _, a := range p.new_assets {
		u, err := media.Copy_in(bytes.NewReader(a.data), a.meta.Mime_type)
		if err != nil {
			return fail(err)
		}
		kept = append(kept, u.File_name)
		uploads[a.profile_id] = u
	}
	tx, err := db.Begin()
	if err != nil {
		return fail(err)
	}
	defer tx.Rollback()
	for _, a := range p.new_assets {
		u := uploads[a.profile_id]
		meta := a.meta
		meta.File_name, meta.Sha256, meta.Size_bytes = u.File_name, u.Sha256, u.Size_bytes
		created, err := db.Create_asset(tx, meta)
		if err != nil {
			return fail(err)
		}
		p.asset_ids[a.profile_id] = created.ID
	}
	values := map[string]json.RawMessage{}
	for key, raw := range p.settings {
		values[key] = p.remap_setting(key, raw)
	}
	if err := db.Setting.Save(tx, "global", 0, values, &user_id); err != nil {
		return fail(err)
	}
	if err := db.Text.Save(tx, "global", 0, p.texts, &user_id); err != nil {
		return fail(err)
	}
	for _, s := range p.services {
		s.Icon = p.remap_icon(s.Icon)
		if _, err := db.Save_service(tx, s); err != nil {
			return fail(err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fail(err)
	}
	return nil
}
