package db

import (
	"time"
)

// UserTable is a row of the users table (never includes the password hash).
type UserTable struct {
	ID        int       `json:"id"`
	Username  string    `json:"username"`
	Role      string    `json:"role"`
	Active    bool      `json:"active"`
	CreatedAt time.Time `json:"created_at"`
}

// User gives access to the users table.
var User UserTable

const userColumns = `id, username, role, active, created_at`

func scanUser(row scanner) (UserTable, error) {
	var u UserTable
	err := row.Scan(&u.ID, &u.Username, &u.Role, &u.Active, &u.CreatedAt)
	return u, err
}

// Count returns the number of users, active or not.
func (t *UserTable) Count() (int, error) {
	var n int
	err := PG.QueryRow(`SELECT count(*) FROM users`).Scan(&n)
	return n, err
}

// List returns every user, active or not.
func (t *UserTable) List() ([]UserTable, error) {
	return queryList(scanUser, `SELECT `+userColumns+` FROM users ORDER BY id`)
}

// WithHash returns the user and its password hash, or nil if there is none.
func (t *UserTable) WithHash(username string) (*UserTable, string, error) {
	var u UserTable
	var hash string
	err := PG.QueryRow(`SELECT `+userColumns+`, password_hash FROM users WHERE username = $1`, username).
		Scan(&u.ID, &u.Username, &u.Role, &u.Active, &u.CreatedAt, &hash)
	p, err := one(u, err)
	return p, hash, err
}

// BySession returns the active user of an unexpired session, or nil.
func (t *UserTable) BySession(tokenHash string) (*UserTable, error) {
	return one(scanUser(PG.QueryRow(`
		SELECT u.id, u.username, u.role, u.active, u.created_at
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, tokenHash)))
}

// Create inserts a user. A taken username gives an error for which
// IsUniqueViolation is true.
func (t *UserTable) Create(username, passwordHash, role string) (*UserTable, error) {
	u, err := scanUser(PG.QueryRow(`
		INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3)
		RETURNING `+userColumns, username, passwordHash, role))
	if err != nil {
		return nil, err
	}
	return &u, nil
}

// Update changes the non-nil fields. Changing the password or deactivating
// the user deletes their sessions. It returns nil when the user doesn't exist.
func (t *UserTable) Update(id int64, role *string, active *bool, passwordHash *string) (*UserTable, error) {
	tx, err := PG.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	u, err := one(scanUser(tx.QueryRow(`
		UPDATE users SET
			role          = COALESCE($2, role),
			active        = COALESCE($3, active),
			password_hash = COALESCE($4, password_hash)
		WHERE id = $1
		RETURNING `+userColumns, id, role, active, passwordHash)))
	if u == nil || err != nil {
		return nil, err
	}
	if passwordHash != nil || !u.Active {
		if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id = $1`, id); err != nil {
			return nil, err
		}
	}
	return u, tx.Commit()
}

// Deactivate marks the user inactive and deletes their sessions. The row is
// kept so history stays linked to it. It reports whether the user exists.
func (t *UserTable) Deactivate(id int64) (bool, error) {
	tx, err := PG.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`UPDATE users SET active = FALSE WHERE id = $1`, id)
	if err != nil {
		return false, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return false, nil
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id = $1`, id); err != nil {
		return false, err
	}
	return true, tx.Commit()
}
