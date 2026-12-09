// Package settings resolves setting values (service override -> branch
// value -> catalog default) and UI texts (admin value -> catalog default).
// Values are cached and reloaded whenever the settings or texts tables
// change.
package settings

import (
	"encoding/json"
	"log"
	"sync"

	"ticket/internal/catalog"
	"ticket/internal/db"
	"ticket/internal/events"
)

var (
	mu sync.RWMutex
	// values[key][service_id]; service_id 0 = whole branch.
	values = map[string]map[int]any{}
	texts  = map[string]map[string]string{}
)

// Setup loads the values, keeps them up to date, and gives the db package
// the ticket code digits.
func Setup() {
	if err := reload(); err != nil {
		log.Fatal("settings: ", err)
	}
	db.Code_digits = func() int { return Int("numbering.digits", 0) }
	sub := events.Subscribe()
	go func() {
		for range sub.Wake() {
			for _, name := range sub.Take() {
				if name == "settings" || name == "texts" {
					if err := reload(); err != nil {
						log.Println("settings reload:", err)
					}
				}
			}
		}
	}()
}

func reload() error {
	rows, err := db.Setting.All()
	if err != nil {
		return err
	}
	all, err := db.Text.All()
	if err != nil {
		return err
	}
	v := map[string]map[int]any{}
	for _, r := range rows {
		var decoded any
		if err := json.Unmarshal(r.Value, &decoded); err != nil {
			return err
		}
		if v[r.Key] == nil {
			v[r.Key] = map[int]any{}
		}
		v[r.Key][r.Service_id] = decoded
	}
	mu.Lock()
	values, texts = v, all
	mu.Unlock()
	return nil
}

// Reload reads the values again now (after a save, so the answer already
// has them, without waiting for the event).
func Reload() error { return reload() }

// Get returns the value of key for a service (0 = the branch).
func Get(key string, service_id int) any {
	mu.RLock()
	defer mu.RUnlock()
	if by_service, ok := values[key]; ok {
		if v, ok := by_service[service_id]; ok && service_id != 0 {
			return v
		}
		if v, ok := by_service[0]; ok {
			return v
		}
	}
	if def := catalog.Setting_by_key(key); def != nil {
		return def.Default
	}
	log.Printf("settings: unknown key %q", key)
	return nil
}

// Int returns an integer setting.
func Int(key string, service_id int) int {
	f, _ := Get(key, service_id).(float64)
	return int(f)
}

// Bool returns a boolean setting.
func Bool(key string, service_id int) bool {
	b, _ := Get(key, service_id).(bool)
	return b
}

// String returns a string or enum setting.
func String(key string, service_id int) string {
	s, _ := Get(key, service_id).(string)
	return s
}

// Branch_value returns the value set for the whole branch, and whether one
// is set.
func Branch_value(key string) (any, bool) {
	mu.RLock()
	defer mu.RUnlock()
	v, ok := values[key][0]
	return v, ok
}

// Service_values returns the per-service overrides of key.
func Service_values(key string) map[int]any {
	mu.RLock()
	defer mu.RUnlock()
	out := map[int]any{}
	for id, v := range values[key] {
		if id != 0 {
			out[id] = v
		}
	}
	return out
}

// Effective returns the branch-level value of every setting the client
// sees (its audience).
func Effective(client string) map[string]any {
	out := map[string]any{}
	for _, s := range catalog.Settings {
		if catalog.For(s.Audience, client) {
			out[s.Key] = Get(s.Key, 0)
		}
	}
	return out
}

// Text returns a UI text in every language: the admin's value, else the
// catalog default.
func Text(key string) map[string]string {
	def := catalog.Text_by_key(key)
	out := map[string]string{}
	if def != nil {
		for lang, v := range def.Default {
			out[lang] = v
		}
	}
	mu.RLock()
	for lang, v := range texts[key] {
		out[lang] = v
	}
	mu.RUnlock()
	return out
}

// Custom_text returns the languages of key the admin changed.
func Custom_text(key string) map[string]string {
	mu.RLock()
	defer mu.RUnlock()
	out := map[string]string{}
	for lang, v := range texts[key] {
		out[lang] = v
	}
	return out
}

// Effective_texts returns every UI text the client sees.
func Effective_texts(client string) map[string]map[string]string {
	out := map[string]map[string]string{}
	for _, t := range catalog.Texts {
		if catalog.For(t.Audience, client) {
			out[t.Key] = Text(t.Key)
		}
	}
	return out
}
