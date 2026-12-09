package db

import (
	"database/sql"
	"encoding/json"
	"time"

	"github.com/lib/pq"
)

// Setting_value is a row of the settings table (contract SettingValue).
type Setting_value struct {
	Key        string          `json:"key"`
	Scope      string          `json:"scope"`    // global, branch or service
	Scope_id   *int            `json:"scope_id"` // NULL for global; branch or service id otherwise
	Value      json.RawMessage `json:"value"`
	Updated_at time.Time       `json:"updated_at"`
	Updated_by *int            `json:"updated_by"` // NULL = set by the system or a deleted user
}

// Setting_table gives access to the settings table.
type Setting_table struct{}

// Setting gives access to the settings table.
var Setting Setting_table

func scan_setting(row scanner) (Setting_value, error) {
	var v Setting_value
	var scope_id int
	err := row.Scan(&v.Key, &v.Scope, &scope_id, &v.Value, &v.Updated_at, &v.Updated_by)
	if v.Scope != "global" {
		v.Scope_id = &scope_id
	}
	return v, err
}

// All returns every value set, at every scope.
func (t *Setting_table) All() ([]Setting_value, error) {
	return query_list(scan_setting, `SELECT key, scope, scope_id, value, updated_at, updated_by FROM settings ORDER BY key`)
}

// At returns the values set at one scope (scope_id 0 for global).
func (t *Setting_table) At(scope string, scope_id int) ([]Setting_value, error) {
	return query_list(scan_setting, `SELECT key, scope, scope_id, value, updated_at, updated_by FROM settings
		WHERE scope = $1 AND scope_id = $2 ORDER BY key`, scope, scope_id)
}

// Save sets (value not nil) or clears (nil) every key of values at one
// scope, in one transaction (tx nil: its own).
func (t *Setting_table) Save(tx *sql.Tx, scope string, scope_id int, values map[string]json.RawMessage, by *int) error {
	return with_tx(tx, func(tx *sql.Tx) error {
		for key, value := range values {
			var err error
			if value == nil {
				_, err = tx.Exec(`DELETE FROM settings WHERE key = $1 AND scope = $2 AND scope_id = $3`, key, scope, scope_id)
			} else {
				_, err = tx.Exec(`
					INSERT INTO settings (key, scope, scope_id, value, updated_by) VALUES ($1, $2, $3, $4, $5)
					ON CONFLICT (key, scope, scope_id) DO UPDATE SET value = EXCLUDED.value,
						updated_at = now(), updated_by = EXCLUDED.updated_by`,
					key, scope, scope_id, []byte(value), by)
			}
			if err != nil {
				return err
			}
		}
		return nil
	})
}

// Text_override is the override of one text at one scope (contract
// TextOverride): the languages given replace the parent scope's.
type Text_override struct {
	Key        string            `json:"key"`
	Scope      string            `json:"scope"`    // global or branch
	Scope_id   *int              `json:"scope_id"` // NULL for global; branch id otherwise
	Value      map[string]string `json:"value"`
	Updated_at time.Time         `json:"updated_at"`
	Updated_by *int              `json:"updated_by"`
}

// Text_table gives access to the texts table.
type Text_table struct{}

// Text gives access to the texts table.
var Text Text_table

func (t *Text_table) query(where string, args ...any) ([]Text_override, error) {
	rows, err := PG.Query(`SELECT key, scope, scope_id, lang, value, updated_at, updated_by FROM texts `+where+
		` ORDER BY key, scope, scope_id, lang`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Text_override
	for rows.Next() {
		var key, scope, lang, value string
		var scope_id int
		var at time.Time
		var by *int
		if err := rows.Scan(&key, &scope, &scope_id, &lang, &value, &at, &by); err != nil {
			return nil, err
		}
		n := len(out)
		if n == 0 || out[n-1].Key != key || out[n-1].Scope != scope || scope_id != deref_int(out[n-1].Scope_id) {
			o := Text_override{Key: key, Scope: scope, Value: map[string]string{}, Updated_at: at, Updated_by: by}
			if scope != "global" {
				id := scope_id
				o.Scope_id = &id
			}
			out = append(out, o)
			n++
		}
		out[n-1].Value[lang] = value
		if at.After(out[n-1].Updated_at) {
			out[n-1].Updated_at, out[n-1].Updated_by = at, by
		}
	}
	if out == nil {
		out = []Text_override{}
	}
	return out, rows.Err()
}

// All returns every override, at every scope.
func (t *Text_table) All() ([]Text_override, error) { return t.query("") }

// At returns the overrides at one scope (scope_id 0 for global).
func (t *Text_table) At(scope string, scope_id int) ([]Text_override, error) {
	return t.query(`WHERE scope = $1 AND scope_id = $2`, scope, scope_id)
}

// Save replaces, for each key, its override at one scope (nil removes it),
// in one transaction (tx nil: its own).
func (t *Text_table) Save(tx *sql.Tx, scope string, scope_id int, values map[string]map[string]string, by *int) error {
	return with_tx(tx, func(tx *sql.Tx) error {
		for key, langs := range values {
			if _, err := tx.Exec(`DELETE FROM texts WHERE key = $1 AND scope = $2 AND scope_id = $3`, key, scope, scope_id); err != nil {
				return err
			}
			for lang, value := range langs {
				if _, err := tx.Exec(`INSERT INTO texts (key, scope, scope_id, lang, value, updated_by)
					VALUES ($1, $2, $3, $4, $5, $6)`, key, scope, scope_id, lang, value, by); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

// Begin starts a transaction (for changes that span tables, such as a
// client profile import).
func Begin() (*sql.Tx, error) { return PG.Begin() }

// with_tx runs f in tx, or in a transaction of its own when tx is nil.
func with_tx(tx *sql.Tx, f func(*sql.Tx) error) error {
	if tx != nil {
		return f(tx)
	}
	own, err := PG.Begin()
	if err != nil {
		return err
	}
	defer own.Rollback()
	if err := f(own); err != nil {
		return err
	}
	return own.Commit()
}

func deref_int(p *int) int {
	if p == nil {
		return 0
	}
	return *p
}

func pq_strings(s []string) pq.StringArray { return pq.StringArray(s) }

// Save_service writes a service inside tx (client profile import).
func Save_service(tx *sql.Tx, s Service_table) (*Service_table, error) { return Service.save_on(tx, s) }

// Create_asset inserts an asset inside tx (client profile import).
func Create_asset(tx *sql.Tx, a Asset_table) (*Asset_table, error) { return Asset.create_on(tx, a) }
