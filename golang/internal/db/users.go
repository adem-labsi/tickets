package db

import (
	"time"
)

// User_table is a row of the users table (never includes the password hash).
type User_table struct {
	ID         int       `json:"id"`
	Username   string    `json:"username"`
	Role       string    `json:"role"`
	Active     bool      `json:"active"`
	Created_at time.Time `json:"created_at"`
}

// User gives access to the users table.
var User User_table

const user_columns = `id, username, role, active, created_at`

func scan_user(row scanner) (User_table, error) {
	var u User_table
	err := row.Scan(&u.ID, &u.Username, &u.Role, &u.Active, &u.Created_at)
	return u, err
}

// Count returns the number of users, active or not.
func (t *User_table) Count() (int, error) {
	var n int
	err := PG.QueryRow(`SELECT count(*) FROM users`).Scan(&n)
	return n, err
}

// List returns every user, active or not.
func (t *User_table) List() ([]User_table, error) {
	return query_list(scan_user, `SELECT `+user_columns+` FROM users ORDER BY id`)
}

// With_hash returns the user and its password hash, or nil if there is none.
func (t *User_table) With_hash(username string) (*User_table, string, error) {
	var u User_table
	var hash string
	err := PG.QueryRow(`SELECT `+user_columns+`, password_hash FROM users WHERE username = $1`, username).
		Scan(&u.ID, &u.Username, &u.Role, &u.Active, &u.Created_at, &hash)
	p, err := one(u, err)
	return p, hash, err
}

// By_session returns the active user of an unexpired session, or nil.
func (t *User_table) By_session(token_hash string) (*User_table, error) {
	return one(scan_user(PG.QueryRow(`
		SELECT u.id, u.username, u.role, u.active, u.created_at
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, token_hash)))
}

// Create inserts a user. A taken username gives an error for which
// Is_unique_violation is true.
func (t *User_table) Create(username, password_hash, role string) (*User_table, error) {
	u, err := scan_user(PG.QueryRow(`
		INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3)
		RETURNING `+user_columns, username, password_hash, role))
	if err != nil {
		return nil, err
	}
	return &u, nil
}

// Update changes the non-nil fields. Changing the password or deactivating
// the user deletes their sessions. It returns nil when the user doesn't exist.
func (t *User_table) Update(id int64, role *string, active *bool, password_hash *string) (*User_table, error) {
	tx, err := PG.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	u, err := one(scan_user(tx.QueryRow(`
		UPDATE users SET
			role          = COALESCE($2, role),
			active        = COALESCE($3, active),
			password_hash = COALESCE($4, password_hash)
		WHERE id = $1
		RETURNING `+user_columns, id, role, active, password_hash)))
	if u == nil || err != nil {
		return nil, err
	}
	if password_hash != nil || !u.Active {
		if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id = $1`, id); err != nil {
			return nil, err
		}
	}
	return u, tx.Commit()
}

// Deactivate marks the user inactive and deletes their sessions. The row is
// kept so history stays linked to it. It reports whether the user exists.
func (t *User_table) Deactivate(id int64) (bool, error) {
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
