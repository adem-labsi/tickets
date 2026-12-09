package db

import "time"

// Session_table is a row of the sessions table. Only the token's hash is
// stored, so a database dump can't be used to log in.
type Session_table struct {
	Token_hash string
	User_id    int
	Expires_at time.Time
}

// Session gives access to the sessions table.
var Session Session_table

// Create inserts a session, and drops the expired ones so the table doesn't
// grow forever.
func (t *Session_table) Create(token_hash string, user_id int, expires_at time.Time) error {
	if _, err := PG.Exec(
		`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`,
		token_hash, user_id, expires_at); err != nil {
		return err
	}
	_, err := PG.Exec(`DELETE FROM sessions WHERE expires_at < now()`)
	return err
}

// Delete removes one session (logout).
func (t *Session_table) Delete(token_hash string) error {
	_, err := PG.Exec(`DELETE FROM sessions WHERE token_hash = $1`, token_hash)
	return err
}
