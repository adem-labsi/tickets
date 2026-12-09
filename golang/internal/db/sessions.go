package db

import "time"

// SessionTable is a row of the sessions table. Only the token's hash is
// stored, so a database dump can't be used to log in.
type SessionTable struct {
	TokenHash string
	UserID    int
	ExpiresAt time.Time
}

// Session gives access to the sessions table.
var Session SessionTable

// Create inserts a session, and drops the expired ones so the table doesn't
// grow forever.
func (t *SessionTable) Create(tokenHash string, userID int, expiresAt time.Time) error {
	if _, err := PG.Exec(
		`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`,
		tokenHash, userID, expiresAt); err != nil {
		return err
	}
	_, err := PG.Exec(`DELETE FROM sessions WHERE expires_at < now()`)
	return err
}

// Delete removes one session (logout).
func (t *SessionTable) Delete(tokenHash string) error {
	_, err := PG.Exec(`DELETE FROM sessions WHERE token_hash = $1`, tokenHash)
	return err
}
