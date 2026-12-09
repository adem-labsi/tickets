package handler

// Test endpoints for development (dashboard e2e tests, dev/go-api.sh). They
// exist only when BQ_DEV_ENDPOINTS=1; the installed system never sets it.
//
//   POST /_test/reset                 empty every table and load the demo data
//   POST /_test/drop-streams          end every /events stream (clients reconnect)
//   POST /_test/profile/{bankA|bankB} load a demo client profile
//
// The demo data is what the Node mock server had, in a fixed order, so ids
// are always the same: branches 1 central, 2 east; services 1 A cash, 2 B
// account, 3 C loans, 4 D transfer; priority categories 1 seniors, 2
// reduced mobility, 3 pregnant; users 1 super, 2 admin, 3 manager, 4
// manager2, 5 viewer, 6-12 agent1-agent7 (password "demo"); counters 1-5
// central, 6-7 east; ads 1-2 central, 3-4 east; playlists 1 central, 2 east;
// displays 1 hall, 2 floor1 (central), 3 east.

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"log"
	"math"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"ticket/internal/auth"
	"ticket/internal/db"
	"ticket/internal/events"
	"ticket/internal/media"
	"ticket/internal/settings"
)

type Dev_view struct{}

var Dev Dev_view

var dev_mu sync.Mutex // one reset at a time

var (
	demo_hash      string
	demo_hash_once sync.Once
)

type demo_service struct{ code, fr, en, ar, color string }

var demo_services = []demo_service{
	{"A", "Retrait d’espèces", "Cash withdrawal", "سحب الأموال", "#1E88E5"},
	{"B", "Ouverture de compte", "Account opening", "فتح حساب", "#43A047"},
	{"C", "Crédit", "Loans", "القروض", "#FB8C00"},
	{"D", "Envoi d’argent", "Money transfer", "تحويل الأموال", "#8E24AA"},
}

func i18n(fr, en, ar string) []byte {
	b, _ := json.Marshal(map[string]string{"fr": fr, "en": en, "ar": ar})
	return b
}

// solid_png is a solid-colour PNG with a lighter band, so a display visibly
// switches between ads.
func solid_png(w, h int, r, g, b uint8) []byte {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	light := color.RGBA{min(255, r+60), min(255, g+60), min(255, b+60), 255}
	base := color.RGBA{r, g, b, 255}
	for y := 0; y < h; y++ {
		c := base
		if math.Abs(float64(y)-float64(h)/2) < float64(h)/12 {
			c = light
		}
		for x := 0; x < w; x++ {
			img.SetRGBA(x, y, c)
		}
	}
	var buf bytes.Buffer
	png.Encode(&buf, img)
	return buf.Bytes()
}

// mulberry32 is the mock's deterministic random generator: the history
// looks the same on every reset.
func mulberry32(seed uint32) func() float64 {
	return func() float64 {
		seed += 0x6d2b79f5
		t := seed
		t = (t ^ (t >> 15)) * (1 | t)
		t = (t + (t^(t>>7))*(61|t)) ^ t
		return float64(t^(t>>14)) / 4294967296
	}
}

// Reset empties the database and loads the demo data.
// POST /_test/reset
func (v *Dev_view) Reset(w http.ResponseWriter, req *http.Request) {
	dev_mu.Lock()
	defer dev_mu.Unlock()
	if err := dev_seed(); err != nil {
		internal_error(w, err)
		return
	}
	if err := settings.Reload(); err != nil {
		internal_error(w, err)
		return
	}
	for _, name := range events.Names {
		events.Broadcast(name)
	}
	w.WriteHeader(http.StatusNoContent)
}

// Drop_streams ends every /events stream, as a restart would.
// POST /_test/drop-streams
func (v *Dev_view) Drop_streams(w http.ResponseWriter, req *http.Request) {
	events.Drop_all()
	w.WriteHeader(http.StatusNoContent)
}

func dev_seed() error {
	demo_hash_once.Do(func() {
		h, err := auth.Hash_password("demo")
		if err != nil {
			log.Fatal(err)
		}
		demo_hash = h
	})
	entries, _ := os.ReadDir(media.Dir)
	for _, e := range entries {
		media.Remove(e.Name())
	}

	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	exec := func(q string, args ...any) error {
		_, err := tx.Exec(q, args...)
		if err != nil {
			return fmt.Errorf("%s: %w", strings.Fields(q)[0:3], err)
		}
		return nil
	}
	if err := exec(`TRUNCATE audit_log, display_commands, displays, playlist_items, playlists, ads, tickets,
		counter_services, counters, texts, settings, sessions, user_branches, users, services,
		priority_categories, assets, branches RESTART IDENTITY CASCADE`); err != nil {
		return err
	}
	tz := "Africa/Algiers"
	if loc := time.Local.String(); loc != "Local" && loc != "" {
		tz = loc
	}
	if err := exec(`INSERT INTO branches (code, name, timezone) VALUES ('AG-001', $1, $3), ('AG-002', $2, $3)`,
		i18n("Agence Centrale", "Central Branch", "الوكالة المركزية"), i18n("Agence Est", "East Branch", "وكالة الشرق"), tz); err != nil {
		return err
	}
	for i, s := range demo_services {
		if err := exec(`INSERT INTO services (code, name, sort_order, color) VALUES ($1, $2, $3, $4)`,
			s.code, i18n(s.fr, s.en, s.ar), i, s.color); err != nil {
			return err
		}
	}
	for _, p := range []struct {
		fr, en, ar string
		weight     int
	}{{"Personnes âgées", "Seniors", "كبار السن", 2}, {"Personnes à mobilité réduite", "Reduced mobility", "ذوو الاحتياجات الخاصة", 3},
		{"Femmes enceintes", "Pregnant women", "النساء الحوامل", 2}} {
		if err := exec(`INSERT INTO priority_categories (name, weight) VALUES ($1, $2)`, i18n(p.fr, p.en, p.ar), p.weight); err != nil {
			return err
		}
	}
	type demo_user struct {
		username, name, role string
		branch               int
	}
	users := []demo_user{{"super", "Super Admin", "superadmin", 0}, {"admin", "Admin Banque", "bank_admin", 0},
		{"manager", "Chef d’agence Centrale", "branch_manager", 1}, {"manager2", "Chef d’agence Est", "branch_manager", 2},
		{"viewer", "Lecture seule", "viewer", 1}}
	for _, n := range []string{"Amina B.", "Karim M.", "Sofia L.", "Yacine D.", "Nadia H."} {
		users = append(users, demo_user{fmt.Sprintf("agent%d", len(users)-4), n, "agent", 1})
	}
	for _, n := range []string{"Rania K.", "Walid S."} {
		users = append(users, demo_user{fmt.Sprintf("agent%d", len(users)-4), n, "agent", 2})
	}
	for i, u := range users {
		if err := exec(`INSERT INTO users (username, display_name, role, password_hash) VALUES ($1, $2, $3, $4)`,
			u.username, u.name, u.role, demo_hash); err != nil {
			return err
		}
		if u.branch > 0 {
			if err := exec(`INSERT INTO user_branches (user_id, branch_id) VALUES ($1, $2)`, i+1, u.branch); err != nil {
				return err
			}
		}
	}
	// The demo runs at any hour: tickets are not refused outside opening hours.
	if err := exec(`INSERT INTO settings (key, scope, scope_id, value) VALUES ('hours.enforce', 'global', 0, 'false')`); err != nil {
		return err
	}
	type demo_counter struct {
		branch, number int
		services       []int
		open           bool
		agent          int
	}
	counters := []demo_counter{{1, 1, []int{1}, true, 6}, {1, 2, []int{1}, true, 7}, {1, 3, []int{1, 4}, true, 8},
		{1, 4, []int{2, 3}, true, 9}, {1, 5, []int{3, 4}, false, 10}, {2, 1, []int{1, 4}, true, 11}, {2, 2, []int{2, 3}, true, 12}}
	for i, c := range counters {
		status, agent := "closed", any(nil)
		if c.open {
			status, agent = "open", c.agent
		}
		if err := exec(`INSERT INTO counters (branch_id, number, name, status, agent_user_id) VALUES ($1, $2, $3, $4, $5)`,
			c.branch, c.number, i18n(fmt.Sprintf("Guichet %d", c.number), fmt.Sprintf("Counter %d", c.number), fmt.Sprintf("الشباك %d", c.number)),
			status, agent); err != nil {
			return err
		}
		for pos, s := range c.services {
			if err := exec(`INSERT INTO counter_services (counter_id, service_id, position) VALUES ($1, $2, $3)`, i+1, s, pos); err != nil {
				return err
			}
		}
		if err := exec(`UPDATE users SET counter_id = $1 WHERE id = $2`, i+1, c.agent); err != nil {
			return err
		}
	}
	for b := 1; b <= 2; b++ {
		for _, ad := range []struct {
			title   string
			r, g, b uint8
		}{{"Placeholder bleu", 11, 61, 145}, {"Placeholder or", 180, 120, 0}} {
			data := solid_png(1280, 720, ad.r, ad.g, ad.b)
			u, err := media.Copy_in(bytes.NewReader(data), "image/png")
			if err != nil {
				return err
			}
			if err := exec(`INSERT INTO ads (branch_id, title, kind, file_name, mime_type, size_bytes, sha256, width, height)
				VALUES ($1, $2, 'image', $3, 'image/png', $4, $5, 1280, 720)`, b, ad.title, u.File_name, u.Size_bytes, u.Sha256); err != nil {
				return err
			}
		}
		blue, gold := 2*b-1, 2*b
		if err := exec(`INSERT INTO playlists (branch_id, name) VALUES ($1, 'Par défaut')`, b); err != nil {
			return err
		}
		if err := exec(`INSERT INTO playlist_items (playlist_id, ad_id, position, duration_sec, weight, schedule) VALUES
			($1, $2, 0, 10, 2, NULL),
			($1, $3, 1, 10, 1, '{"start_date": null, "end_date": null, "days_of_week": [], "start_time": "08:00", "end_time": "12:00"}')`,
			b, blue, gold); err != nil {
			return err
		}
	}
	if err := exec(`INSERT INTO displays (branch_id, key, name, location, playlist_id, layout_overrides, is_new) VALUES
		(1, 'dev-display-hall', 'Écran hall', 'Hall principal', 1, '{}', FALSE),
		(1, 'dev-display-floor1', 'Écran étage 1', 'Étage 1 — crédits', 1, '{"display.layout": "callsOnly"}', FALSE),
		(2, 'dev-display-east', 'Écran hall Est', 'Hall', 2, '{}', FALSE)`); err != nil {
		return err
	}
	agents := map[int]int{}
	for i, c := range counters {
		agents[i+1] = c.agent
	}
	if err := seed_history(tx, 1, 14, 42, 28, []history_mix{{1, 0.55, []int{1, 2, 3}, 180}, {2, 0.12, []int{4}, 900},
		{3, 0.13, []int{4, 5}, 1200}, {4, 0.2, []int{3, 5}, 420}}, agents); err != nil {
		return err
	}
	if err := seed_history(tx, 2, 14, 7, 12, []history_mix{{1, 0.6, []int{6}, 200}, {2, 0.1, []int{7}, 900},
		{3, 0.1, []int{7}, 1200}, {4, 0.2, []int{6}, 420}}, agents); err != nil {
		return err
	}
	return tx.Commit()
}

// history_mix is one service's share of a branch's tickets.
type history_mix struct {
	service  int
	share    float64
	counters []int
	base_sec float64 // typical service time
}

// seed_history adds days of past tickets (weekdays, 8:00-16:00), as the
// mock did, for the statistics pages.
func seed_history(tx *sql.Tx, branch, days int, seed uint32, volume float64, mix []history_mix, agents map[int]int) error {
	rnd := mulberry32(seed)
	hour_weight := []struct {
		hour int
		w    float64
	}{{8, 0.6}, {9, 1.0}, {10, 1.4}, {11, 1.3}, {12, 0.8}, {13, 0.9}, {14, 1.2}, {15, 0.9}}
	codes := []string{"", "A", "B", "C", "D"}
	const cols = 17
	var rows []any
	flush := func() error {
		if len(rows) == 0 {
			return nil
		}
		var q strings.Builder
		q.WriteString(`INSERT INTO tickets (branch_id, issue_service_id, service_id, seq, number, issued_on, priority_category_id,
			status, issued_at, queued_at, first_called_at, called_at, serving_at, finished_at, counter_id, agent_user_id,
			transferred_from_service_id) VALUES `)
		for i := 0; i < len(rows)/cols; i++ {
			if i > 0 {
				q.WriteString(",")
			}
			q.WriteString("(")
			for c := 0; c < cols; c++ {
				if c > 0 {
					q.WriteString(",")
				}
				fmt.Fprintf(&q, "$%d", i*cols+c+1)
			}
			q.WriteString(")")
		}
		_, err := tx.Exec(q.String(), rows...)
		rows = rows[:0]
		return err
	}
	today := time.Now()
	today = time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, time.Local)
	for d := days; d >= 1; d-- {
		day := today.AddDate(0, 0, -d)
		if day.Weekday() == time.Friday || day.Weekday() == time.Saturday {
			continue // weekend
		}
		seqs := map[int]int{}
		day_factor := 0.8 + rnd()*0.5
		for _, hw := range hour_weight {
			count := int(math.Round(volume * hw.w * day_factor))
			for i := 0; i < count; i++ {
				r := rnd()
				m := mix[0]
				for _, x := range mix {
					if r -= x.share; r < 0 {
						m = x
						break
					}
				}
				seqs[m.service]++
				seq := seqs[m.service]
				issued := day.Add(time.Duration(hw.hour)*time.Hour + time.Duration(rnd()*float64(time.Hour)))
				wait := time.Duration((60 + rnd()*rnd()*1800*hw.w) * float64(time.Second))
				service_time := time.Duration(m.base_sec * (0.4 + rnd()*1.2) * float64(time.Second))
				counter := m.counters[int(rnd()*float64(len(m.counters)))]
				outcome := rnd()
				status := "done"
				if outcome < 0.08 {
					status = "missed"
				} else if outcome < 0.11 {
					status = "cancelled"
				}
				var called, serving, finished *time.Time
				var counter_id, agent_id any
				if status != "cancelled" {
					c := issued.Add(wait)
					called, counter_id, agent_id = &c, counter, agents[counter]
				}
				switch status {
				case "done":
					s := called.Add(20 * time.Second)
					f := s.Add(service_time)
					serving, finished = &s, &f
				case "missed":
					f := called.Add(90 * time.Second)
					finished = &f
				default:
					f := issued.Add(wait / 2)
					finished = &f
				}
				var priority any
				if rnd() < 0.07 {
					priority = 1
				}
				var from any
				if m.service == 3 && rnd() < 0.1 {
					from = 4
				}
				rows = append(rows, branch, m.service, m.service, seq, fmt.Sprintf("%s%03d", codes[m.service], seq),
					day.Format("2006-01-02"), priority, status, issued, issued, called, called, serving, finished,
					counter_id, agent_id, from)
				if len(rows) >= 300*cols {
					if err := flush(); err != nil {
						return err
					}
				}
			}
		}
	}
	return flush()
}

// demo_profile describes a made-up bank, to show that switching client is
// data only.
type demo_profile struct {
	name                [3]string
	initials            string
	primary, accent     string
	background, surface string
	text, on_primary    string
	on_accent           string
	template            string
	languages           []string
	welcome             [3]string
	now_serving         *[3]string
}

var demo_profiles = map[string]demo_profile{
	"bankA": {name: [3]string{"Banque Démo A", "Demo Bank A", "البنك التجريبي أ"}, initials: "BDA",
		primary: "#0B3D91", accent: "#F2A900", background: "#061E48", surface: "#0E2F66", text: "#FFFFFF",
		on_primary: "#FFFFFF", on_accent: "#1A1A1A", template: "grid", languages: []string{"ar", "fr"},
		welcome: [3]string{"Bienvenue à la Banque Démo A", "Welcome to Demo Bank A", "مرحبا بكم في البنك التجريبي أ"}},
	"bankB": {name: [3]string{"Banque Démo B", "Demo Bank B", "البنك التجريبي ب"}, initials: "BDB",
		primary: "#00695C", accent: "#FFFFFF", background: "#F4F7F6", surface: "#FFFFFF", text: "#12302B",
		on_primary: "#FFFFFF", on_accent: "#00695C", template: "largeButtons", languages: []string{"fr", "ar", "en"},
		welcome: [3]string{"Bonjour !", "Hello!", "أهلا وسهلا"}, now_serving: &[3]string{"Votre tour", "Your turn", "دوركم"}},
}

func svg_logo(initials, fg, bg string) []byte {
	return []byte(fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80" viewBox="0 0 240 80"><rect width="240" height="80" rx="12" fill="%s"/><text x="120" y="54" font-family="sans-serif" font-size="40" font-weight="700" text-anchor="middle" fill="%s">%s</text></svg>`, bg, fg, initials))
}

func hex_rgb(c string) (uint8, uint8, uint8) {
	var r, g, b uint8
	fmt.Sscanf(c, "#%02x%02x%02x", &r, &g, &b)
	return r, g, b
}

// Profile loads a demo client profile through the client profile import.
// POST /_test/profile/{name}  (bankA, bankB)
func (v *Dev_view) Profile(w http.ResponseWriter, req *http.Request) {
	d, ok := demo_profiles[req.PathValue("name")]
	if !ok {
		not_found(w, "no such demo profile")
		return
	}
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	var assets []db.Asset_table
	add := func(id int, kind, name, mime string, data []byte) int {
		sum := sha256.Sum256(data)
		assets = append(assets, db.Asset_table{ID: id, Kind: kind, Name: name, Mime_type: mime,
			Size_bytes: int64(len(data)), Sha256: hex.EncodeToString(sum[:])})
		f, _ := z.Create(fmt.Sprintf("assets/%d", id))
		f.Write(data)
		return id
	}
	r, g, b := hex_rgb(d.background)
	logo := add(1, "logo", d.initials+" logo", "image/svg+xml", svg_logo(d.initials, d.primary, "#FFFFFF"))
	mono := add(2, "logoMono", d.initials+" logo (light)", "image/svg+xml", svg_logo(d.initials, "#FFFFFF", d.primary))
	bg := add(3, "background", d.initials+" background", "image/png", solid_png(320, 180, r, g, b))
	value := func(v any) json.RawMessage { b, _ := json.Marshal(v); return b }
	p := profile{Format: 1, Exported_at: time.Now(), Assets: assets,
		Settings: map[string]json.RawMessage{
			"brand.name":            i18n(d.name[0], d.name[1], d.name[2]),
			"brand.logo":            value(logo),
			"brand.logo_mono":       value(mono),
			"brand.background":      value(bg),
			"theme.primary":         value(d.primary),
			"theme.accent":          value(d.accent),
			"theme.background":      value(d.background),
			"theme.surface":         value(d.surface),
			"theme.text":            value(d.text),
			"theme.text_on_primary": value(d.on_primary),
			"theme.text_on_accent":  value(d.on_accent),
			"kiosk.template":        value(d.template),
			"kiosk.languages":       value(d.languages),
			"kiosk.welcome_text":    i18n(d.welcome[0], d.welcome[1], d.welcome[2]),
		},
		Texts: map[string]json.RawMessage{}}
	if d.now_serving != nil {
		p.Texts["tv.now_serving"] = i18n(d.now_serving[0], d.now_serving[1], d.now_serving[2])
	}
	for i, s := range demo_services {
		active, color := true, s.color
		p.Services = append(p.Services, profile_service{Code: s.code, Name: i18n(s.fr, s.en, s.ar), Active: &active,
			Sort_order: i, Color: &color})
	}
	pf, _ := z.Create("profile.json")
	json.NewEncoder(pf).Encode(p)
	z.Close()

	zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		internal_error(w, err)
		return
	}
	files := map[string]*zip.File{}
	for _, f := range zr.File {
		files[f.Name] = f
	}
	plan, issues, err := plan_import(p, files)
	if err != nil {
		internal_error(w, err)
		return
	}
	if len(issues) > 0 {
		write_error(w, http.StatusInternalServerError, code_internal, "demo profile is invalid", issues)
		return
	}
	if err := plan.apply(1); err != nil {
		internal_error(w, err)
		return
	}
	if err := settings.Reload(); err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusOK, map[string]any{"changes": plan.changes})
}
