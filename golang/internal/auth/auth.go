// Package auth handles login sessions, the auth middleware and user management.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"ticket/internal/db"
	"ticket/internal/handler"
	"ticket/internal/serializers"
)

const (
	RoleAdmin   = "admin"
	RoleGuichet = "guichet"

	sessionTTL = 12 * time.Hour
)

// User is the public view of a users row (never includes the password hash).
type User struct {
	ID        int       `json:"id"`
	Username  string    `json:"username"`
	Role      string    `json:"role"`
	Active    bool      `json:"active"`
	CreatedAt time.Time `json:"created_at"`
}

type ctxKey struct{}

// CurrentUser returns the user set by Require. It is nil on public routes.
func CurrentUser(r *http.Request) *User {
	u, _ := r.Context().Value(ctxKey{}).(*User)
	return u
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func bearerToken(r *http.Request) string {
	h := r.Header.Get("Authorization")
	token, ok := strings.CutPrefix(h, "Bearer ")
	if !ok {
		return ""
	}
	return strings.TrimSpace(token)
}

// Require wraps next so it only runs for a logged-in, active user whose role
// is one of roles. It answers 401 without a valid session and 403 for a
// wrong role.
func Require(next http.HandlerFunc, roles ...string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token := bearerToken(r)
		if token == "" {
			handler.WriteError(w, http.StatusUnauthorized, "login required")
			return
		}
		var u User
		err := db.PG.QueryRow(`
			SELECT u.id, u.username, u.role, u.active, u.created_at
			FROM sessions s JOIN users u ON u.id = s.user_id
			WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`,
			hashToken(token)).Scan(&u.ID, &u.Username, &u.Role, &u.Active, &u.CreatedAt)
		if errors.Is(err, sql.ErrNoRows) {
			handler.WriteError(w, http.StatusUnauthorized, "session expired or invalid")
			return
		}
		if err != nil {
			handler.InternalError(w, err)
			return
		}
		allowed := false
		for _, role := range roles {
			if u.Role == role {
				allowed = true
			}
		}
		if !allowed {
			handler.WriteError(w, http.StatusForbidden, "not allowed for role "+u.Role)
			return
		}
		next(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, &u)))
	}
}

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type loginResponse struct {
	Token     string    `json:"token"`
	ExpiresAt time.Time `json:"expires_at"`
	User      User      `json:"user"`
}

// Login checks the credentials and creates a session.
// POST /auth/login {username, password} -> {token, expires_at, user}
func Login(w http.ResponseWriter, r *http.Request) {
	var req loginRequest
	if err := handler.ReadJSON(w, r, &req); err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}

	var u User
	var hash string
	err := db.PG.QueryRow(`
		SELECT id, username, role, active, created_at, password_hash
		FROM users WHERE username = $1`, req.Username).
		Scan(&u.ID, &u.Username, &u.Role, &u.Active, &u.CreatedAt, &hash)
	if errors.Is(err, sql.ErrNoRows) {
		CheckPassword(req.Password, dummyHash) // same timing as a wrong password
		handler.WriteError(w, http.StatusUnauthorized, "wrong username or password")
		return
	}
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	if !CheckPassword(req.Password, hash) || !u.Active {
		handler.WriteError(w, http.StatusUnauthorized, "wrong username or password")
		return
	}

	raw := make([]byte, 32)
	rand.Read(raw)
	token := hex.EncodeToString(raw)
	expires := time.Now().Add(sessionTTL)
	if _, err := db.PG.Exec(
		`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`,
		hashToken(token), u.ID, expires); err != nil {
		handler.InternalError(w, err)
		return
	}
	// Opportunistic cleanup so the table doesn't grow forever.
	db.PG.Exec(`DELETE FROM sessions WHERE expires_at < now()`)

	handler.WriteJSON(w, http.StatusOK, loginResponse{Token: token, ExpiresAt: expires, User: u})
}

// Logout deletes the current session.
// POST /auth/logout
func Logout(w http.ResponseWriter, r *http.Request) {
	if _, err := db.PG.Exec(`DELETE FROM sessions WHERE token_hash = $1`, hashToken(bearerToken(r))); err != nil {
		handler.InternalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Me returns the logged-in user.
// GET /auth/me
func Me(w http.ResponseWriter, r *http.Request) {
	handler.WriteJSON(w, http.StatusOK, CurrentUser(r))
}

// EnsureAdmin creates the first admin from ADMIN_USERNAME / ADMIN_PASSWORD
// when the users table is empty. It does nothing once any user exists.
func EnsureAdmin() {
	var count int
	if err := db.PG.QueryRow(`SELECT count(*) FROM users`).Scan(&count); err != nil {
		log.Fatal(err)
	}
	if count > 0 {
		return
	}
	username := os.Getenv("ADMIN_USERNAME")
	password := os.Getenv("ADMIN_PASSWORD")
	if username == "" {
		username = "admin"
	}
	if password == "" {
		log.Println("WARNING: no users exist and ADMIN_PASSWORD is not set, nobody can log in")
		return
	}
	if err := validateCredentials(username, password); err != nil {
		log.Fatal("ADMIN_USERNAME / ADMIN_PASSWORD: ", err)
	}
	hash, err := HashPassword(password)
	if err != nil {
		log.Fatal(err)
	}
	if _, err := db.PG.Exec(
		`INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3)`,
		username, hash, RoleAdmin); err != nil {
		log.Fatal(err)
	}
	log.Printf("created first admin user %q", username)
}

func validateCredentials(username, password string) error {
	return serializers.FieldSerializerMap{
		"username": &serializers.StringSerializer{Value: username, Serialize: func(s *serializers.StringSerializer) {
			s.Min(3).Max(50).NoShellChars().NoPathTraversal()
		}},
		"password": passwordSerializer(password),
	}.MapSerialize()
}

func validatePassword(password string) error {
	return serializers.FieldSerializerMap{"password": passwordSerializer(password)}.MapSerialize()
}

func passwordSerializer(password string) *serializers.StringSerializer {
	return &serializers.StringSerializer{Value: password, Serialize: func(s *serializers.StringSerializer) {
		s.Min(8).Max(200)
	}}
}
