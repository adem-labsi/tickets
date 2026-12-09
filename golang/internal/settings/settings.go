// Package settings resolves setting values (service -> branch -> global ->
// catalog default) and UI texts (branch -> global -> catalog default, per
// language). Values are cached and reloaded whenever the settings or texts
// tables change.
package settings

import (
	"encoding/json"
	"log"
	"sync"

	"ticket/internal/catalog"
	"ticket/internal/db"
	"ticket/internal/events"
)

type scope_key struct {
	scope string
	id    int
}

var (
	reload_mu sync.Mutex
	mu        sync.RWMutex
	// values[key][scope] = value
	values = map[string]map[scope_key]any{}
	// texts[key][scope][lang] = text
	texts = map[string]map[scope_key]map[string]string{}
)

// Setup loads the values and keeps them up to date.
func Setup() {
	if err := Reload(); err != nil {
		log.Fatal("settings: ", err)
	}
	events.Before(func(name string) {
		if name == "settings" || name == "texts" {
			if err := Reload(); err != nil {
				log.Println("settings reload:", err)
			}
		}
	})
}

// Reload reads the values again now (after a save, so the answer already
// has them, without waiting for the event).
func Reload() error {
	// One at a time: a reload that read the tables earlier must not
	// overwrite the values of one that read them later.
	reload_mu.Lock()
	defer reload_mu.Unlock()
	rows, err := db.Setting.All()
	if err != nil {
		return err
	}
	overrides, err := db.Text.All()
	if err != nil {
		return err
	}
	v := map[string]map[scope_key]any{}
	for _, r := range rows {
		var decoded any
		if err := json.Unmarshal(r.Value, &decoded); err != nil {
			return err
		}
		if v[r.Key] == nil {
			v[r.Key] = map[scope_key]any{}
		}
		id := 0
		if r.Scope_id != nil {
			id = *r.Scope_id
		}
		v[r.Key][scope_key{r.Scope, id}] = decoded
	}
	t := map[string]map[scope_key]map[string]string{}
	for _, o := range overrides {
		if t[o.Key] == nil {
			t[o.Key] = map[scope_key]map[string]string{}
		}
		id := 0
		if o.Scope_id != nil {
			id = *o.Scope_id
		}
		t[o.Key][scope_key{o.Scope, id}] = o.Value
	}
	mu.Lock()
	values, texts = v, t
	mu.Unlock()
	return nil
}

// Get returns the value of key for a service in a branch (0 = none):
// service -> branch -> global -> default. A deprecated key reads the key
// that replaces it.
func Get(key string, branch_id, service_id int) any {
	def := catalog.Setting_by_key(key)
	if def == nil {
		log.Printf("settings: unknown key %q", key)
		return nil
	}
	if def.Replaced_by != "" {
		return Get(def.Replaced_by, branch_id, service_id)
	}
	mu.RLock()
	defer mu.RUnlock()
	at := values[key]
	if v, ok := at[scope_key{"service", service_id}]; ok && service_id != 0 {
		return v
	}
	if v, ok := at[scope_key{"branch", branch_id}]; ok && branch_id != 0 {
		return v
	}
	if v, ok := at[scope_key{"global", 0}]; ok {
		return v
	}
	return def.Default
}

// Int returns an integer setting.
func Int(key string, branch_id, service_id int) int {
	f, _ := Get(key, branch_id, service_id).(float64)
	return int(f)
}

// Bool returns a boolean setting.
func Bool(key string, branch_id, service_id int) bool {
	b, _ := Get(key, branch_id, service_id).(bool)
	return b
}

// String returns a string, enum or time setting.
func String(key string, branch_id, service_id int) string {
	s, _ := Get(key, branch_id, service_id).(string)
	return s
}

// Effective returns the resolved value of every setting the client
// (audience) sees, for a branch (0 = global) and a service (0 = none).
// client "" = every setting.
func Effective(client string, branch_id, service_id int) map[string]any {
	out := map[string]any{}
	for _, s := range catalog.Settings {
		if client == "" || catalog.For(s.Audience, client) {
			out[s.Key] = Get(s.Key, branch_id, service_id)
		}
	}
	return out
}

// Text returns a UI text in every language for a branch (0 = global):
// branch override -> global override -> catalog default.
func Text(key string, branch_id int) map[string]string {
	def := catalog.Text_by_key(key)
	out := map[string]string{}
	if def != nil {
		for lang, v := range def.Default {
			out[lang] = v
		}
	}
	mu.RLock()
	defer mu.RUnlock()
	for lang, v := range texts[key][scope_key{"global", 0}] {
		out[lang] = v
	}
	if branch_id != 0 {
		for lang, v := range texts[key][scope_key{"branch", branch_id}] {
			out[lang] = v
		}
	}
	return out
}

// Effective_texts returns every UI text the client sees (client "" = all)
// for a branch (0 = global).
func Effective_texts(client string, branch_id int) map[string]map[string]string {
	out := map[string]map[string]string{}
	for _, t := range catalog.Texts {
		if client == "" || catalog.For(t.Audience, client) {
			out[t.Key] = Text(t.Key, branch_id)
		}
	}
	return out
}
