package db

import (
	"time"

	"github.com/lib/pq"
)

// User_table is a row of the users table with its branches (never the
// password hash).
type User_table struct {
	ID            int        `json:"id"`
	Username      string     `json:"username"`
	Display_name  string     `json:"display_name"`
	Role          string     `json:"role"`
	Active        bool       `json:"active"`
	Counter_id    *int       `json:"counter_id"`    // agents: default counter; NULL = none
	Last_login_at *time.Time `json:"last_login_at"` // NULL = never logged in
	Branch_ids    []int      `json:"branch_ids"`    // empty = all branches
	Created_at    time.Time  `json:"-"`
}

// User gives access to the users table.
var User User_table

const select_user = `
	SELECT u.id, u.username, u.display_name, u.role, u.active, u.counter_id, u.last_login_at, u.created_at,
	       COALESCE((SELECT array_agg(ub.branch_id ORDER BY ub.branch_id) FROM user_branches ub WHERE ub.user_id = u.id), '{}')
	FROM users u `

func scan_user(row scanner) (User_table, error) {
	var u User_table
	var branches pq.Int64Array
	err := row.Scan(&u.ID, &u.Username, &u.Display_name, &u.Role, &u.Active, &u.Counter_id, &u.Last_login_at,
		&u.Created_at, &branches)
	u.Branch_ids = from_ints(branches)
	return u, err
}

// Count returns the number of users, active or not.
func (t *User_table) Count() (int, error) {
	return scan_int(PG.QueryRow(`SELECT count(*) FROM users`))
}

// List returns every user; branch_id > 0 keeps the users who can access
// that branch.
func (t *User_table) List(branch_id int) ([]User_table, error) {
	return query_list(scan_user, select_user+`
		WHERE $1 = 0 OR NOT EXISTS (SELECT 1 FROM user_branches x WHERE x.user_id = u.id)
		   OR EXISTS (SELECT 1 FROM user_branches x WHERE x.user_id = u.id AND x.branch_id = $1)
		ORDER BY u.id`, branch_id)
}

// Agents returns the active agents who can access the branch.
func (t *User_table) Agents(branch_id int) ([]User_table, error) {
	return query_list(scan_user, select_user+`
		WHERE u.active AND u.role = 'agent'
		  AND (NOT EXISTS (SELECT 1 FROM user_branches x WHERE x.user_id = u.id)
		       OR EXISTS (SELECT 1 FROM user_branches x WHERE x.user_id = u.id AND x.branch_id = $1))
		ORDER BY u.display_name, u.id`, branch_id)
}

// By_id returns the user, or nil.
func (t *User_table) By_id(id int) (*User_table, error) {
	return one(scan_user(PG.QueryRow(select_user+`WHERE u.id = $1`, id)))
}

// With_hash returns the user and its password hash, or nil if there is none.
func (t *User_table) With_hash(username string) (*User_table, string, error) {
	var hash string
	if err := PG.QueryRow(`SELECT password_hash FROM users WHERE username = $1`, username).Scan(&hash); err != nil {
		u, err := one(User_table{}, err)
		return u, "", err
	}
	u, err := one(scan_user(PG.QueryRow(select_user+`WHERE u.username = $1`, username)))
	return u, hash, err
}

// By_session returns the active user of an unexpired session, or nil.
func (t *User_table) By_session(token_hash string) (*User_table, error) {
	return one(scan_user(PG.QueryRow(select_user+`
		JOIN sessions s ON s.user_id = u.id
		WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, token_hash)))
}

// Logged_in sets last_login_at.
func (t *User_table) Logged_in(id int) error {
	_, err := PG.Exec(`UPDATE users SET last_login_at = now() WHERE id = $1`, id)
	return err
}

// User_change is what Save writes; nil fields are kept. On create,
// Username, Display_name, Role and Password_hash are required.
type User_change struct {
	Username      *string
	Display_name  *string
	Role          *string
	Active        *bool
	Password_hash *string
	Set_counter   bool // write Counter_id (nil clears it)
	Counter_id    *int
	Branch_ids    []int // nil = keep
}

// Save creates (id 0) or updates a user and its branches. A taken username
// gives an error for which Is_unique_violation is true. Changing the
// password or deactivating the user deletes their sessions. It returns nil
// when updating a user that doesn't exist.
func (t *User_table) Save(id int, c User_change) (*User_table, error) {
	tx, err := PG.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if id == 0 {
		err = tx.QueryRow(`
			INSERT INTO users (username, display_name, role, password_hash, active, counter_id)
			VALUES ($1, $2, $3, $4, COALESCE($5, TRUE), $6) RETURNING id`,
			*c.Username, *c.Display_name, *c.Role, *c.Password_hash, c.Active, c.Counter_id).Scan(&id)
		if err != nil {
			return nil, err
		}
	} else {
		res, err := tx.Exec(`
			UPDATE users SET
				display_name  = COALESCE($2, display_name),
				role          = COALESCE($3, role),
				active        = COALESCE($4, active),
				password_hash = COALESCE($5, password_hash),
				counter_id    = CASE WHEN $6 THEN $7::int ELSE counter_id END
			WHERE id = $1`, id, c.Display_name, c.Role, c.Active, c.Password_hash, c.Set_counter, c.Counter_id)
		if err != nil {
			return nil, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil, nil
		}
		if c.Password_hash != nil || (c.Active != nil && !*c.Active) {
			if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id = $1`, id); err != nil {
				return nil, err
			}
		}
	}
	if c.Branch_ids != nil {
		if _, err := tx.Exec(`DELETE FROM user_branches WHERE user_id = $1`, id); err != nil {
			return nil, err
		}
		if _, err := tx.Exec(`INSERT INTO user_branches (user_id, branch_id) SELECT $1, unnest($2::int[])`,
			id, Ints(c.Branch_ids)); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return t.By_id(id)
}

// Delete removes a user. Tickets, counters and audit entries keep working
// (their references become NULL; the audit keeps the username). It reports
// whether the user existed.
func (t *User_table) Delete(id int) (bool, error) {
	res, err := PG.Exec(`DELETE FROM users WHERE id = $1`, id)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}
