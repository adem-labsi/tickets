package db

import "time"

// Asset_table is a row of the assets table: a branding file (logo, font,
// icon, voice pack...). Devices cache files by sha256.
type Asset_table struct {
	ID         int       `json:"id"`
	Kind       string    `json:"kind"`
	Name       string    `json:"name"`
	Mime_type  string    `json:"mime_type"`
	Size_bytes int64     `json:"size_bytes"`
	Sha256     string    `json:"sha256"`
	Language   string    `json:"language"` // voice packs only, "" for other kinds
	File_name  string    `json:"file_name"`
	URL        string    `json:"url"`
	Created_at time.Time `json:"created_at"`
}

// Asset gives access to the assets table.
var Asset Asset_table

const asset_columns = `id, kind, name, mime_type, size_bytes, sha256, language, file_name, created_at`

func scan_asset(row scanner) (Asset_table, error) {
	var a Asset_table
	err := row.Scan(&a.ID, &a.Kind, &a.Name, &a.Mime_type, &a.Size_bytes, &a.Sha256, &a.Language, &a.File_name, &a.Created_at)
	a.URL = Media_url + a.File_name
	return a, err
}

// List returns every asset.
func (t *Asset_table) List() ([]Asset_table, error) {
	return query_list(scan_asset, `SELECT `+asset_columns+` FROM assets ORDER BY kind, id`)
}

// By_id returns the asset, or nil.
func (t *Asset_table) By_id(id int64) (*Asset_table, error) {
	return one(scan_asset(PG.QueryRow(`SELECT `+asset_columns+` FROM assets WHERE id = $1`, id)))
}

// Create inserts a.
func (t *Asset_table) Create(a Asset_table) (*Asset_table, error) {
	return one(scan_asset(PG.QueryRow(`
		INSERT INTO assets (kind, name, mime_type, size_bytes, sha256, language, file_name)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		RETURNING `+asset_columns, a.Kind, a.Name, a.Mime_type, a.Size_bytes, a.Sha256, a.Language, a.File_name)))
}

// References returns where the asset is used: setting keys (with the
// service id of an override, 0 = whole branch) and service icons.
func (t *Asset_table) References(id int64) ([]map[string]any, error) {
	return query_list(func(row scanner) (map[string]any, error) {
		var kind, key string
		var service_id int
		err := row.Scan(&kind, &key, &service_id)
		return map[string]any{"kind": kind, "key": key, "service_id": service_id}, err
	}, `
		SELECT 'setting', key, service_id FROM settings WHERE value = to_jsonb($1::int)
		UNION ALL
		SELECT 'service_icon', '', id FROM services WHERE icon_asset_id = $1 AND active`, id)
}

// Delete removes the asset and returns its file name, or nil.
func (t *Asset_table) Delete(id int64) (*string, error) {
	var file_name string
	err := PG.QueryRow(`DELETE FROM assets WHERE id = $1 RETURNING file_name`, id).Scan(&file_name)
	return one(file_name, err)
}
