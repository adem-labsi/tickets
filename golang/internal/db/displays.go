package db

import (
	"encoding/json"
	"time"
)

// Display_table is a row of the displays table: one TV (Monitor Preview),
// registered by its key the first time it reads GET /live.
type Display_table struct {
	ID           int       `json:"id"`
	Branch_id    int       `json:"branch_id"`
	Key          string    `json:"key"`
	Name         string    `json:"name"`
	Location     string    `json:"location"`
	App_version  string    `json:"app_version"`
	Is_new       bool      `json:"is_new"` // not reviewed by an admin yet
	Status       string    `json:"status"` // "online" while its /events?monitor=<key> stream is open
	Last_seen_at time.Time `json:"last_seen_at"`
	Created_at   time.Time `json:"created_at"`
	Playlist_id  int       `json:"playlist_id"`
	// Display settings (display.*) this TV uses instead of the branch's.
	Layout_overrides json.RawMessage `json:"layout_overrides"`
}

// Display gives access to the displays table.
var Display Display_table

const display_columns = `id, key, name, location, app_version, is_new, last_seen_at, created_at,
	playlist_id, layout_overrides`

func scan_display(row scanner) (Display_table, error) {
	d := Display_table{Branch_id: Main_branch_id, Status: "offline"}
	err := row.Scan(&d.ID, &d.Key, &d.Name, &d.Location, &d.App_version, &d.Is_new, &d.Last_seen_at, &d.Created_at,
		&d.Playlist_id, &d.Layout_overrides)
	return d, err
}

// List returns every display.
func (t *Display_table) List() ([]Display_table, error) {
	return query_list(scan_display, `SELECT `+display_columns+` FROM displays ORDER BY id`)
}

// By_id returns the display, or nil if there is none.
func (t *Display_table) By_id(id int64) (*Display_table, error) {
	return one(scan_display(PG.QueryRow(`SELECT `+display_columns+` FROM displays WHERE id = $1`, id)))
}

// Register adds the display on its first read and updates last_seen_at
// (and app_version, when sent) on the next ones. name is only used for a
// new display: an admin may have renamed it since.
func (t *Display_table) Register(key, name, app_version string) (*Display_table, error) {
	return one(scan_display(PG.QueryRow(`
		INSERT INTO displays (key, name, app_version) VALUES ($1, $2, $3)
		ON CONFLICT (key) DO UPDATE SET
			last_seen_at = now(),
			app_version  = COALESCE(NULLIF(EXCLUDED.app_version, ''), displays.app_version)
		RETURNING `+display_columns, key, name, app_version)))
}

// Display_change holds the fields to change; nil ones are kept.
type Display_change struct {
	Name             *string
	Location         *string
	Playlist_id      *int64
	Layout_overrides json.RawMessage
}

// Update changes the non-nil fields and marks the display reviewed. It
// returns nil when the display doesn't exist.
func (t *Display_table) Update(id int64, c Display_change) (*Display_table, error) {
	var overrides any
	if c.Layout_overrides != nil {
		overrides = []byte(c.Layout_overrides)
	}
	return one(scan_display(PG.QueryRow(`
		UPDATE displays SET
			name             = COALESCE($2, name),
			location         = COALESCE($3, location),
			playlist_id      = COALESCE($4, playlist_id),
			layout_overrides = COALESCE($5::jsonb, layout_overrides),
			is_new           = FALSE
		WHERE id = $1
		RETURNING `+display_columns, id, c.Name, c.Location, c.Playlist_id, overrides)))
}

// Delete removes the display and its pending commands. It reports whether
// it existed. A display still running registers again on its next read.
func (t *Display_table) Delete(id int64) (bool, error) {
	res, err := PG.Exec(`DELETE FROM displays WHERE id = $1`, id)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// Display_command_table is a row of the display_commands table: a command sent
// from the dashboard, waiting for its display's next /live read.
type Display_command_table struct {
	ID         int64           `json:"id"`
	Display_id int             `json:"-"`
	Command    string          `json:"command"`
	Args       json.RawMessage `json:"args"`
	Issued_at  time.Time       `json:"issued_at"`
}

// Display_command gives access to the display_commands table.
var Display_command Display_command_table

// Display commands (contract DisplayCommandName).
var Display_command_names = []string{"reload", "identify", "restartApp", "clearCache"}

func scan_display_command(row scanner) (Display_command_table, error) {
	var c Display_command_table
	err := row.Scan(&c.ID, &c.Display_id, &c.Command, &c.Args, &c.Issued_at)
	return c, err
}

// Create queues a command for a display. args may be nil.
func (t *Display_command_table) Create(display_id int64, command string, args json.RawMessage) (*Display_command_table, error) {
	if len(args) == 0 {
		args = json.RawMessage(`{}`)
	}
	return one(scan_display_command(PG.QueryRow(`
		INSERT INTO display_commands (display_id, command, args) VALUES ($1, $2, $3)
		RETURNING id, display_id, command, args, issued_at`, display_id, command, []byte(args))))
}

// Take returns the display's pending commands, oldest first, and deletes
// them: each command is delivered once.
func (t *Display_command_table) Take(display_id int) ([]Display_command_table, error) {
	return query_list(scan_display_command, `
		WITH taken AS (
			DELETE FROM display_commands WHERE display_id = $1
			RETURNING id, display_id, command, args, issued_at
		)
		SELECT * FROM taken ORDER BY id`, display_id)
}
