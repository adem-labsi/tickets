package handler

import (
	"net/http"
	"time"

	"ticket/internal/auth"
	"ticket/internal/db"
)

// Login checks the credentials and creates a session.
// POST /auth/login {username, password} -> {token, expires_at, user}
func (v *AuthView) Login(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := readJSON(w, req, &body); err != nil {
		invalid(w, err)
		return
	}

	u, hash, err := db.User.WithHash(body.Username)
	if err != nil {
		internalError(w, err)
		return
	}
	if u == nil {
		auth.CheckPassword(body.Password, auth.DummyHash) // same timing as a wrong password
	}
	if u == nil || !auth.CheckPassword(body.Password, hash) || !u.Active {
		writeError(w, http.StatusUnauthorized, codeUnauthorized, "wrong username or password", nil)
		return
	}

	token := auth.NewToken()
	expires := time.Now().Add(auth.SessionTTL)
	if err := db.Session.Create(auth.HashToken(token), u.ID, expires); err != nil {
		internalError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, struct {
		Token     string        `json:"token"`
		ExpiresAt time.Time     `json:"expires_at"`
		User      *db.UserTable `json:"user"`
	}{token, expires, u})
}

// Logout deletes the current session.
// POST /auth/logout
func (v *AuthView) Logout(w http.ResponseWriter, req *http.Request) {
	if err := db.Session.Delete(auth.HashToken(auth.BearerToken(req.Header.Get("Authorization")))); err != nil {
		internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Me answers the logged-in user.
// GET /auth/me
func (v *AuthView) Me(w http.ResponseWriter, req *http.Request) {
	writeJSON(w, http.StatusOK, currentUser(req))
}
