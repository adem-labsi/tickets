package db

import "encoding/json"

// Setting_value is a row of the settings table: a value set by the admin.
// Service_id 0 is the whole branch.
type Setting_value struct {
	Key        string          `json:"key"`
	Service_id int             `json:"service_id"`
	Value      json.RawMessage `json:"value"`
}

// Setting_table gives access to the settings table.
type Setting_table struct{}

// Setting gives access to the settings table.
var Setting Setting_table

// All returns every value set.
func (t *Setting_table) All() ([]Setting_value, error) {
	return query_list(func(row scanner) (Setting_value, error) {
		var v Setting_value
		err := row.Scan(&v.Key, &v.Service_id, &v.Value)
		return v, err
	}, `SELECT key, service_id, value FROM settings ORDER BY key, service_id`)
}

// Save sets (value not nil) or resets to the default (value nil) every key
// of values for one service (0 = whole branch), in one transaction.
func (t *Setting_table) Save(service_id int, values map[string]json.RawMessage) error {
	tx, err := PG.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for key, value := range values {
		if value == nil {
			_, err = tx.Exec(`DELETE FROM settings WHERE key = $1 AND service_id = $2`, key, service_id)
		} else {
			_, err = tx.Exec(`
				INSERT INTO settings (key, service_id, value) VALUES ($1, $2, $3)
				ON CONFLICT (key, service_id) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
				key, service_id, []byte(value))
		}
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Text_value is a row of the texts table: one language of a UI text set by
// the admin.
type Text_value struct {
	Key   string
	Lang  string
	Value string
}

// Text_table gives access to the texts table.
type Text_table struct{}

// Text gives access to the texts table.
var Text Text_table

// All returns every text set, as key -> lang -> value.
func (t *Text_table) All() (map[string]map[string]string, error) {
	rows, err := query_list(func(row scanner) (Text_value, error) {
		var v Text_value
		err := row.Scan(&v.Key, &v.Lang, &v.Value)
		return v, err
	}, `SELECT key, lang, value FROM texts`)
	if err != nil {
		return nil, err
	}
	all := map[string]map[string]string{}
	for _, r := range rows {
		if all[r.Key] == nil {
			all[r.Key] = map[string]string{}
		}
		all[r.Key][r.Lang] = r.Value
	}
	return all, nil
}

// Save sets, for each key, the languages given; a nil map resets the key to
// its defaults.
func (t *Text_table) Save(values map[string]map[string]string) error {
	tx, err := PG.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for key, langs := range values {
		if langs == nil {
			if _, err := tx.Exec(`DELETE FROM texts WHERE key = $1`, key); err != nil {
				return err
			}
			continue
		}
		for lang, value := range langs {
			if _, err := tx.Exec(`
				INSERT INTO texts (key, lang, value) VALUES ($1, $2, $3)
				ON CONFLICT (key, lang) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
				key, lang, value); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}
