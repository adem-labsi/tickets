package handler

import (
	"net/http"
	"time"

	"ticket/internal/auth"
	"ticket/internal/db"
)

// Login checks the credentials and creates a session.
// POST /auth/login {username, password} -> {token, expires_at, user}
func (v *Auth_view) Login(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}

	u, hash, err := db.User.With_hash(body.Username)
	if err != nil {
		internal_error(w, err)
		return
	}
	if u == nil {
		auth.Check_password(body.Password, auth.Dummy_hash) // same timing as a wrong password
	}
	if u == nil || !auth.Check_password(body.Password, hash) || !u.Active {
		write_error(w, http.StatusUnauthorized, code_unauthorized, "wrong username or password", nil)
		return
	}

	token := auth.New_token()
	expires := time.Now().Add(auth.Session_ttl)
	if err := db.Session.Create(auth.Hash_token(token), u.ID, expires); err != nil {
		internal_error(w, err)
		return
	}

	write_json(w, http.StatusOK, struct {
		Token      string         `json:"token"`
		Expires_at time.Time      `json:"expires_at"`
		User       *db.User_table `json:"user"`
	}{token, expires, u})
}

// Logout deletes the current session.
// POST /auth/logout
func (v *Auth_view) Logout(w http.ResponseWriter, req *http.Request) {
	if err := db.Session.Delete(auth.Hash_token(auth.Bearer_token(req.Header.Get("Authorization")))); err != nil {
		internal_error(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Me answers the logged-in user.
// GET /auth/me
func (v *Auth_view) Me(w http.ResponseWriter, req *http.Request) {
	write_json(w, http.StatusOK, current_user(req))
}
