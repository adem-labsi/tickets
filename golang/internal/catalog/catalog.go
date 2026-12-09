// Package catalog holds the setting and text definitions (copied from
// contracts/settings.json and contracts/strings.json, refresh with
// go generate) and validates values against them.
//
// Keys are served in snake_case: "missedCall.policy" becomes
// "missed_call.policy". Option values are data and stay as written.
package catalog

//go:generate cp ../../../contracts/settings.json ../../../contracts/strings.json .

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"log"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"

	"ticket/internal/serializers"
)

//go:embed settings.json
var settings_json []byte

//go:embed strings.json
var strings_json []byte

// Languages are the UI languages.
var Languages = []string{"fr", "en", "ar"}

// Option is one allowed value of an enum or enumList setting.
type Option struct {
	Value any            `json:"value"`
	Label map[string]any `json:"label"`
}

// Depends_on shows a setting only when another has one of these values.
type Depends_on struct {
	Key    string `json:"key"`
	Values []any  `json:"values"`
}

// Setting is one setting definition.
type Setting struct {
	Key            string         `json:"key"`
	Type           string         `json:"type"`
	Default        any            `json:"default"`
	Scopes         []string       `json:"scopes"`
	Audience       []string       `json:"audience"`
	Group          string         `json:"group"`
	Label          map[string]any `json:"label"`
	Description    map[string]any `json:"description,omitempty"`
	Options        []Option       `json:"options,omitempty"`
	Min            *int           `json:"min,omitempty"`
	Max            *int           `json:"max,omitempty"`
	Unit           string         `json:"unit,omitempty"`
	Asset_kinds    []string       `json:"asset_kinds,omitempty"`
	Asset_language string         `json:"asset_language,omitempty"`
	Variables      []string       `json:"variables,omitempty"`
	Depends_on     *Depends_on    `json:"depends_on,omitempty"`
	Replaced_by    string         `json:"replaced_by,omitempty"`
	Edit_role      string         `json:"edit_role,omitempty"`
}

// Text is one UI text definition.
type Text struct {
	Key         string            `json:"key"`
	Audience    []string          `json:"audience"`
	Max_length  int               `json:"max_length"`
	Default     map[string]string `json:"default"`
	Description string            `json:"description,omitempty"`
}

// Settings_version and Texts_version are the catalogs' "version".
var Settings_version, Texts_version int

// Edit_role is the lowest role that may change the setting (absent in the
// catalog = bank_admin).
func (s *Setting) Edit_role_or_default() string {
	if s.Edit_role == "" {
		return "bank_admin"
	}
	return s.Edit_role
}

var (
	Settings []Setting
	Texts    []Text

	setting_by_key = map[string]*Setting{}
	text_by_key    = map[string]*Text{}
)

// Snake_key turns a contract key ("missedCall.autoRecallCount") into its
// snake_case form ("missed_call.auto_recall_count").
func Snake_key(key string) string {
	parts := strings.Split(key, ".")
	for i, p := range parts {
		var b strings.Builder
		for j, r := range p {
			if unicode.IsUpper(r) {
				if j > 0 {
					b.WriteByte('_')
				}
				r = unicode.ToLower(r)
			}
			b.WriteRune(r)
		}
		parts[i] = b.String()
	}
	return strings.Join(parts, ".")
}

func init() {
	var raw struct {
		Version  int `json:"version"`
		Settings []struct {
			Setting
			Asset_kinds    []string    `json:"assetKinds"`
			Asset_language string      `json:"assetLanguage"`
			Depends_on     *Depends_on `json:"dependsOn"`
			Replaced_by    string      `json:"replacedBy"`
			Edit_role      string      `json:"editRole"`
		} `json:"settings"`
	}
	if err := json.Unmarshal(settings_json, &raw); err != nil {
		log.Fatal("catalog settings.json: ", err)
	}
	for _, r := range raw.Settings {
		s := r.Setting
		s.Key = Snake_key(s.Key)
		s.Asset_kinds, s.Asset_language, s.Edit_role = r.Asset_kinds, r.Asset_language, r.Edit_role
		if r.Depends_on != nil {
			s.Depends_on = &Depends_on{Key: Snake_key(r.Depends_on.Key), Values: r.Depends_on.Values}
		}
		if r.Replaced_by != "" {
			s.Replaced_by = Snake_key(r.Replaced_by)
		}
		Settings = append(Settings, s)
	}
	for i := range Settings {
		setting_by_key[Settings[i].Key] = &Settings[i]
	}
	Settings_version = raw.Version

	var raw_texts struct {
		Version int `json:"version"`
		Strings []struct {
			Text
			Max_length int `json:"maxLength"`
		} `json:"strings"`
	}
	if err := json.Unmarshal(strings_json, &raw_texts); err != nil {
		log.Fatal("catalog strings.json: ", err)
	}
	for _, r := range raw_texts.Strings {
		t := r.Text
		t.Key = Snake_key(t.Key)
		t.Max_length = r.Max_length
		Texts = append(Texts, t)
	}
	for i := range Texts {
		text_by_key[Texts[i].Key] = &Texts[i]
	}
	Texts_version = raw_texts.Version
}

// Setting_by_key returns the definition, or nil.
func Setting_by_key(key string) *Setting { return setting_by_key[key] }

// Text_by_key returns the definition, or nil.
func Text_by_key(key string) *Text { return text_by_key[key] }

// For reports whether audience (a client: dashboard, display, kiosk,
// counter, or server) sees the definition.
func For(audience []string, client string) bool {
	return slices.Contains(audience, client)
}

var (
	color_re = regexp.MustCompile(`^#[0-9A-Fa-f]{6}$`)
	time_re  = regexp.MustCompile(`^([01][0-9]|2[0-3]):[0-5][0-9]$`)
)

// issue builds a validation issue under path.
func issue(path, code, format string, args ...any) serializers.Issue {
	return serializers.Issue{Path: path, Code: code, Message: fmt.Sprintf(format, args...)}
}

func option_values(s *Setting) []any {
	vals := make([]any, len(s.Options))
	for i, o := range s.Options {
		vals[i] = o.Value
	}
	return vals
}

// Asset_lookup tells whether an asset exists, its kind and language.
type Asset_lookup func(id int) (kind, language string, ok bool)

// Validate_setting checks value (decoded JSON) against the definition. path
// is the issue path (the key). It returns no issue when value is valid.
func Validate_setting(s *Setting, path string, value any, assets Asset_lookup) []serializers.Issue {
	switch s.Type {
	case "integer":
		f, ok := value.(float64)
		if !ok || f != float64(int(f)) {
			return []serializers.Issue{issue(path, "invalid_type", "must be an integer")}
		}
		n := int(f)
		if (s.Min != nil && n < *s.Min) || (s.Max != nil && n > *s.Max) {
			is := issue(path, "out_of_range", "must be between %d and %d", deref(s.Min), deref(s.Max))
			is.Params = map[string]any{"min": deref(s.Min), "max": deref(s.Max)}
			return []serializers.Issue{is}
		}
	case "number":
		if _, ok := value.(float64); !ok {
			return []serializers.Issue{issue(path, "invalid_type", "must be a number")}
		}
	case "boolean":
		if _, ok := value.(bool); !ok {
			return []serializers.Issue{issue(path, "invalid_type", "must be true or false")}
		}
	case "enum":
		if !slices.Contains(option_values(s), value) {
			is := issue(path, "not_in_options", "must be one of the options")
			is.Params = map[string]any{"options": option_values(s)}
			return []serializers.Issue{is}
		}
	case "enumList":
		list, ok := value.([]any)
		if !ok {
			return []serializers.Issue{issue(path, "invalid_type", "must be a list")}
		}
		seen := map[any]bool{}
		for i, v := range list {
			p := fmt.Sprintf("%s.%d", path, i)
			if !slices.Contains(option_values(s), v) {
				return []serializers.Issue{issue(p, "not_in_options", "must be one of the options")}
			}
			if seen[v] {
				return []serializers.Issue{issue(p, "duplicate_item", "listed twice")}
			}
			seen[v] = true
		}
	case "color":
		if str, ok := value.(string); !ok || !color_re.MatchString(str) {
			return []serializers.Issue{issue(path, "invalid_format", "must be a color like #0B3D91")}
		}
	case "time":
		if str, ok := value.(string); !ok || !time_re.MatchString(str) {
			return []serializers.Issue{issue(path, "invalid_format", "must be a time like 08:30")}
		}
	case "string":
		str, ok := value.(string)
		if !ok {
			return []serializers.Issue{issue(path, "invalid_type", "must be a string")}
		}
		if len(str) > 500 {
			return []serializers.Issue{issue(path, "too_long", "max length 500")}
		}
		for _, m := range regexp.MustCompile(`\{(\w+)\}`).FindAllStringSubmatch(str, -1) {
			if !slices.Contains(s.Variables, m[1]) {
				return []serializers.Issue{issue(path, "unknown_variable", "unknown variable {%s}", m[1])}
			}
		}
	case "i18nText":
		return Validate_i18n(path, value, 500, false)
	case "asset":
		if value == nil {
			return nil // no asset
		}
		f, ok := value.(float64)
		if !ok || f != float64(int(f)) {
			return []serializers.Issue{issue(path, "invalid_type", "must be an asset id or null")}
		}
		kind, lang, found := assets(int(f))
		if !found {
			return []serializers.Issue{issue(path, "asset_not_found", "no asset %d", int(f))}
		}
		if !slices.Contains(s.Asset_kinds, kind) {
			return []serializers.Issue{issue(path, "asset_kind", "asset must be a %s", strings.Join(s.Asset_kinds, " or "))}
		}
		if s.Asset_language != "" && lang != s.Asset_language {
			return []serializers.Issue{issue(path, "asset_language", "voice pack must speak %s", s.Asset_language)}
		}
	case "weeklyHours":
		return validate_weekly_hours(path, value)
	case "holidays":
		return validate_holidays(path, value)
	default:
		return []serializers.Issue{issue(path, "invalid_value", "unsupported setting type %s", s.Type)}
	}
	return nil
}

func deref(p *int) int {
	if p == nil {
		return 0
	}
	return *p
}

// Validate_i18n checks a {fr, en, ar} object of strings. require_all asks for
// every language (texts); otherwise only fr is required.
func Validate_i18n(path string, value any, max_length int, require_all bool) []serializers.Issue {
	obj, ok := value.(map[string]any)
	if !ok {
		return []serializers.Issue{issue(path, "invalid_type", "must be an object {fr, en, ar}")}
	}
	var issues []serializers.Issue
	for lang, v := range obj {
		p := path + "." + lang
		if !slices.Contains(Languages, lang) {
			issues = append(issues, issue(p, "language_not_allowed", "unknown language"))
			continue
		}
		str, ok := v.(string)
		if !ok {
			issues = append(issues, issue(p, "invalid_type", "must be a string"))
			continue
		}
		if max_length > 0 && len([]rune(str)) > max_length {
			is := issue(p, "too_long", "max length %d", max_length)
			is.Params = map[string]any{"max": max_length}
			issues = append(issues, is)
		}
	}
	for _, lang := range Languages {
		if _, ok := obj[lang]; !ok && (require_all || lang == "fr") {
			issues = append(issues, issue(path+"."+lang, "required", "missing"))
		}
	}
	return issues
}

func validate_weekly_hours(path string, value any) []serializers.Issue {
	obj, ok := value.(map[string]any)
	if !ok {
		return []serializers.Issue{issue(path, "invalid_type", "must be an object with days 0-6")}
	}
	var issues []serializers.Issue
	for day := range obj {
		if len(day) != 1 || day[0] < '0' || day[0] > '6' {
			issues = append(issues, issue(path+"."+day, "unknown_key", "days are 0 (Sunday) to 6"))
		}
	}
	for d := 0; d <= 6; d++ {
		day := fmt.Sprint(d)
		p := path + "." + day
		ranges, ok := obj[day].([]any)
		if !ok {
			issues = append(issues, issue(p, "required", "missing day (use [] when closed)"))
			continue
		}
		if len(ranges) > 4 {
			issues = append(issues, issue(p, "too_long", "at most 4 ranges"))
		}
		prev_to := ""
		for i, r := range ranges {
			rp := fmt.Sprintf("%s.%d", p, i)
			m, ok := r.(map[string]any)
			from, ok1 := m["from"].(string)
			to, ok2 := m["to"].(string)
			if !ok || !ok1 || !ok2 || !time_re.MatchString(from) || !time_re.MatchString(to) || len(m) != 2 {
				issues = append(issues, issue(rp, "invalid_format", "must be {from: \"08:00\", to: \"16:00\"}"))
				continue
			}
			if to <= from {
				issues = append(issues, issue(rp, "range_order", "to must be after from"))
			}
			if prev_to != "" && from < prev_to {
				issues = append(issues, issue(rp, "range_overlap", "overlaps the previous range"))
			}
			prev_to = to
		}
	}
	return issues
}

func validate_holidays(path string, value any) []serializers.Issue {
	list, ok := value.([]any)
	if !ok {
		return []serializers.Issue{issue(path, "invalid_type", "must be a list")}
	}
	var issues []serializers.Issue
	seen := map[string]bool{}
	for i, h := range list {
		p := fmt.Sprintf("%s.%d", path, i)
		m, ok := h.(map[string]any)
		date, ok2 := m["date"].(string)
		if !ok || !ok2 {
			issues = append(issues, issue(p+".date", "required", "missing date"))
			continue
		}
		if _, err := time.Parse("2006-01-02", date); err != nil {
			issues = append(issues, issue(p+".date", "invalid_format", "must be YYYY-MM-DD"))
		}
		if seen[date] {
			issues = append(issues, issue(p+".date", "duplicate_item", "date listed twice"))
		}
		seen[date] = true
		if label, ok := m["label"]; ok {
			issues = append(issues, Validate_i18n(p+".label", label, 100, false)...)
		}
		for k := range m {
			if k != "date" && k != "label" {
				issues = append(issues, issue(p+"."+k, "unknown_key", "unknown field"))
			}
		}
	}
	return issues
}

var placeholder_re = regexp.MustCompile(`\{(\w+)\}`)

func placeholders(s string) []string {
	var out []string
	for _, m := range placeholder_re.FindAllStringSubmatch(s, -1) {
		out = append(out, m[1])
	}
	slices.Sort(out)
	return slices.Compact(out)
}

// Validate_text checks a text override (contract I18nTextPartial): known
// languages, not empty, at most max_length characters, the same
// {placeholders} as the default, and no Arabic for printed texts (ticket.*).
func Validate_text(t *Text, path string, value any) []serializers.Issue {
	obj, ok := value.(map[string]any)
	if !ok {
		return []serializers.Issue{issue(path, "invalid_type", "must be an object {fr?, en?, ar?}")}
	}
	var issues []serializers.Issue
	langs := make([]string, 0, len(obj))
	for lang := range obj {
		langs = append(langs, lang)
	}
	slices.Sort(langs)
	want := placeholders(t.Default["fr"])
	for _, lang := range langs {
		p := path + "." + lang
		if !slices.Contains(Languages, lang) || (lang == "ar" && strings.HasPrefix(t.Key, "ticket.")) {
			issues = append(issues, issue(p, "language_not_allowed", "language not allowed for this text"))
			continue
		}
		str, ok := obj[lang].(string)
		if !ok {
			issues = append(issues, issue(p, "invalid_type", "must be a string"))
			continue
		}
		if strings.TrimSpace(str) == "" {
			is := issue(p, "too_short", "can't be empty")
			is.Params = map[string]any{"min": 1}
			issues = append(issues, is)
			continue
		}
		if len([]rune(str)) > t.Max_length {
			is := issue(p, "too_long", "max length %d", t.Max_length)
			is.Params = map[string]any{"max": t.Max_length, "max_length": t.Max_length}
			issues = append(issues, is)
		}
		if got := placeholders(str); !slices.Equal(got, want) {
			is := issue(p, "placeholders_mismatch", "must use the placeholders %v", want)
			is.Params = map[string]any{"expected": want}
			issues = append(issues, is)
		}
	}
	return issues
}
