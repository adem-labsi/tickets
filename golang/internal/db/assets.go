package db

import (
	"fmt"
	"time"
)

// Asset_table is a row of the assets table: a branding file (logo, font,
// icon, voice pack...). Devices cache files by sha256.
type Asset_table struct {
	ID         int       `json:"id"`
	Kind       string    `json:"kind"`
	Name       string    `json:"name"`
	Mime_type  string    `json:"mime_type"`
	Size_bytes int64     `json:"size_bytes"`
	Sha256     string    `json:"sha256"`
	Language   *string   `json:"language"` // voice packs only; NULL for other kinds
	URL        string    `json:"url"`
	Created_at time.Time `json:"created_at"`
	File_name  string    `json:"-"`
}

// Asset gives access to the assets table.
var Asset Asset_table

const asset_columns = `id, kind, name, mime_type, size_bytes, sha256, language, file_name, created_at`

func scan_asset(row scanner) (Asset_table, error) {
	var a Asset_table
	var lang string
	err := row.Scan(&a.ID, &a.Kind, &a.Name, &a.Mime_type, &a.Size_bytes, &a.Sha256, &lang, &a.File_name, &a.Created_at)
	if lang != "" {
		a.Language = &lang
	}
	a.URL = fmt.Sprintf("/assets/%d/file", a.ID)
	return a, err
}

// List returns every asset; kind != "" keeps that kind.
func (t *Asset_table) List(kind string) ([]Asset_table, error) {
	return query_list(scan_asset, `SELECT `+asset_columns+` FROM assets WHERE $1 = '' OR kind = $1 ORDER BY kind, id`, kind)
}

// By_id returns the asset, or nil.
func (t *Asset_table) By_id(id int) (*Asset_table, error) {
	return one(scan_asset(PG.QueryRow(`SELECT `+asset_columns+` FROM assets WHERE id = $1`, id)))
}

// Same_content returns an asset with the same file, kind and language, or nil.
func (t *Asset_table) Same_content(sha256, kind, language string) (*Asset_table, error) {
	return one(scan_asset(PG.QueryRow(`SELECT `+asset_columns+` FROM assets
		WHERE sha256 = $1 AND kind = $2 AND language = $3 LIMIT 1`, sha256, kind, language)))
}

// Create inserts a (Language nil = none).
func (t *Asset_table) Create(a Asset_table) (*Asset_table, error) {
	return t.create_on(PG, a)
}

func (t *Asset_table) create_on(q querier, a Asset_table) (*Asset_table, error) {
	lang := ""
	if a.Language != nil {
		lang = *a.Language
	}
	return one(scan_asset(q.QueryRow(`
		INSERT INTO assets (kind, name, mime_type, size_bytes, sha256, language, file_name)
		VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING `+asset_columns,
		a.Kind, a.Name, a.Mime_type, a.Size_bytes, a.Sha256, lang, a.File_name)))
}

// Asset_reference is one place that uses an asset (contract
// AssetReference): a setting value at a scope, or a service icon.
type Asset_reference struct {
	Kind       string `json:"kind"` // setting or service
	Key        string `json:"key,omitempty"`
	Scope      string `json:"scope,omitempty"`
	Scope_id   *int   `json:"scope_id,omitempty"`
	Service_id int    `json:"service_id,omitempty"`
}

// References returns where the asset is used. asset_keys are the setting
// keys of type asset (other settings can hold the same number).
func (t *Asset_table) References(id int, asset_keys []string) ([]Asset_reference, error) {
	refs, err := query_list(func(row scanner) (Asset_reference, error) {
		var r Asset_reference
		var scope_id int
		err := row.Scan(&r.Key, &r.Scope, &scope_id)
		r.Kind = "setting"
		if r.Scope != "global" {
			r.Scope_id = &scope_id
		}
		return r, err
	}, `SELECT key, scope, scope_id FROM settings WHERE key = ANY($2) AND value = to_jsonb($1::int)
		ORDER BY key, scope, scope_id`, id, pq_strings(asset_keys))
	if err != nil {
		return nil, err
	}
	icons, err := query_list(scan_int, `SELECT id FROM services WHERE icon_asset_id = $1 AND NOT deleted ORDER BY id`, id)
	if err != nil {
		return nil, err
	}
	for _, s := range icons {
		refs = append(refs, Asset_reference{Kind: "service", Service_id: s})
	}
	return refs, nil
}

// Delete removes the asset and returns its file name, or nil.
func (t *Asset_table) Delete(id int) (*string, error) {
	var file_name string
	err := PG.QueryRow(`DELETE FROM assets WHERE id = $1 RETURNING file_name`, id).Scan(&file_name)
	return one(file_name, err)
}
