package db

import (
	"encoding/json"
	"time"
)

// DisplayTable is a row of the displays table: one TV (Monitor Preview),
// registered by its key the first time it reads GET /live.
type DisplayTable struct {
	ID         int       `json:"id"`
	BranchID   int       `json:"branch_id"`
	Key        string    `json:"key"`
	Name       string    `json:"name"`
	Location   string    `json:"location"`
	AppVersion string    `json:"app_version"`
	IsNew      bool      `json:"is_new"` // not reviewed by an admin yet
	Status     string    `json:"status"` // "online" while its /events?monitor=<key> stream is open
	LastSeenAt time.Time `json:"last_seen_at"`
	CreatedAt  time.Time `json:"created_at"`
	// No playlists or per-display layout yet: always null and {}.
	PlaylistID      *int           `json:"playlist_id"`
	LayoutOverrides map[string]any `json:"layout_overrides"`
}

// Display gives access to the displays table.
var Display DisplayTable

// MainBranchID is the only branch: one server per branch.
const MainBranchID = 1

const displayColumns = `id, key, name, location, app_version, is_new, last_seen_at, created_at`

func scanDisplay(row scanner) (DisplayTable, error) {
	d := DisplayTable{BranchID: MainBranchID, Status: "offline", LayoutOverrides: map[string]any{}}
	err := row.Scan(&d.ID, &d.Key, &d.Name, &d.Location, &d.AppVersion, &d.IsNew, &d.LastSeenAt, &d.CreatedAt)
	return d, err
}

// List returns every display.
func (t *DisplayTable) List() ([]DisplayTable, error) {
	return queryList(scanDisplay, `SELECT `+displayColumns+` FROM displays ORDER BY id`)
}

// ByID returns the display, or nil if there is none.
func (t *DisplayTable) ByID(id int64) (*DisplayTable, error) {
	return one(scanDisplay(PG.QueryRow(`SELECT `+displayColumns+` FROM displays WHERE id = $1`, id)))
}

// Register adds the display on its first read and updates last_seen_at
// (and app_version, when sent) on the next ones. name is only used for a
// new display: an admin may have renamed it since.
func (t *DisplayTable) Register(key, name, appVersion string) (*DisplayTable, error) {
	return one(scanDisplay(PG.QueryRow(`
		INSERT INTO displays (key, name, app_version) VALUES ($1, $2, $3)
		ON CONFLICT (key) DO UPDATE SET
			last_seen_at = now(),
			app_version  = COALESCE(NULLIF(EXCLUDED.app_version, ''), displays.app_version)
		RETURNING `+displayColumns, key, name, appVersion)))
}

// Update changes the non-nil fields and marks the display reviewed. It
// returns nil when the display doesn't exist.
func (t *DisplayTable) Update(id int64, name, location *string) (*DisplayTable, error) {
	return one(scanDisplay(PG.QueryRow(`
		UPDATE displays SET
			name     = COALESCE($2, name),
			location = COALESCE($3, location),
			is_new   = FALSE
		WHERE id = $1
		RETURNING `+displayColumns, id, name, location)))
}

// Delete removes the display and its pending commands. It reports whether
// it existed. A display still running registers again on its next read.
func (t *DisplayTable) Delete(id int64) (bool, error) {
	res, err := PG.Exec(`DELETE FROM displays WHERE id = $1`, id)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// DisplayCommandTable is a row of the display_commands table: a command sent
// from the dashboard, waiting for its display's next /live read.
type DisplayCommandTable struct {
	ID        int64           `json:"id"`
	DisplayID int             `json:"-"`
	Command   string          `json:"command"`
	Args      json.RawMessage `json:"args"`
	IssuedAt  time.Time       `json:"issued_at"`
}

// DisplayCommand gives access to the display_commands table.
var DisplayCommand DisplayCommandTable

// Display commands (contract DisplayCommandName).
var DisplayCommandNames = []string{"reload", "identify", "restartApp", "clearCache"}

func scanDisplayCommand(row scanner) (DisplayCommandTable, error) {
	var c DisplayCommandTable
	err := row.Scan(&c.ID, &c.DisplayID, &c.Command, &c.Args, &c.IssuedAt)
	return c, err
}

// Create queues a command for a display. args may be nil.
func (t *DisplayCommandTable) Create(displayID int64, command string, args json.RawMessage) (*DisplayCommandTable, error) {
	if len(args) == 0 {
		args = json.RawMessage(`{}`)
	}
	return one(scanDisplayCommand(PG.QueryRow(`
		INSERT INTO display_commands (display_id, command, args) VALUES ($1, $2, $3)
		RETURNING id, display_id, command, args, issued_at`, displayID, command, []byte(args))))
}

// Take returns the display's pending commands, oldest first, and deletes
// them: each command is delivered once.
func (t *DisplayCommandTable) Take(displayID int) ([]DisplayCommandTable, error) {
	return queryList(scanDisplayCommand, `
		WITH taken AS (
			DELETE FROM display_commands WHERE display_id = $1
			RETURNING id, display_id, command, args, issued_at
		)
		SELECT * FROM taken ORDER BY id`, displayID)
}
