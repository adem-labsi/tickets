// Package auth has the roles, session tokens, password hashing and the
// validation of credentials. The HTTP side is in handler.
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"log"
	"strings"
	"time"

	"ticket/internal/db"
	"ticket/internal/serializers"
	"ticket/internal/shared"
)

const (
	Role_admin   = "admin"
	Role_guichet = "guichet"

	Session_ttl = 12 * time.Hour
)

// New_token returns a random session token. Only its Hash_token is stored.
func New_token() string {
	raw := make([]byte, 32)
	rand.Read(raw)
	return hex.EncodeToString(raw)
}

// Hash_token is what the sessions table stores for a token.
func Hash_token(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// Bearer_token returns the token of an "Authorization: Bearer <token>"
// header, or "".
func Bearer_token(header string) string {
	token, ok := strings.CutPrefix(header, "Bearer ")
	if !ok {
		return ""
	}
	return strings.TrimSpace(token)
}

// Ensure_admin creates the first admin from ADMIN_USERNAME / ADMIN_PASSWORD
// when the users table is empty. It does nothing once any user exists.
func Ensure_admin() {
	count, err := db.User.Count()
	if err != nil {
		log.Fatal(err)
	}
	if count > 0 {
		return
	}
	username := shared.Env("ADMIN_USERNAME", "admin")
	password := shared.Env("ADMIN_PASSWORD", "")
	if password == "" {
		log.Println("WARNING: no users exist and ADMIN_PASSWORD is not set, nobody can log in")
		return
	}
	if err := Validate_credentials(username, password); err != nil {
		log.Fatal("ADMIN_USERNAME / ADMIN_PASSWORD: ", err)
	}
	hash, err := Hash_password(password)
	if err != nil {
		log.Fatal(err)
	}
	if _, err := db.User.Create(username, hash, Role_admin); err != nil {
		log.Fatal(err)
	}
	log.Printf("created first admin user %q", username)
}

// Validate_credentials checks a new username and password.
func Validate_credentials(username, password string) error {
	return serializers.Field_serializer_map{
		"username": &serializers.String_serializer{Value: username, Serialize: func(s *serializers.String_serializer) {
			s.Min(3).Max(50).No_shell_chars().No_path_traversal()
		}},
		"password": password_serializer(password),
	}.Map_serialize()
}

// Validate_password checks a new password.
func Validate_password(password string) error {
	return serializers.Field_serializer_map{"password": password_serializer(password)}.Map_serialize()
}

// Validate_role checks a role name.
func Validate_role(role string) error {
	return serializers.Field_serializer_map{
		"role": &serializers.String_serializer{Value: role, Serialize: func(s *serializers.String_serializer) {
			s.One_of(Role_admin, Role_guichet)
		}},
	}.Map_serialize()
}

func password_serializer(password string) *serializers.String_serializer {
	return &serializers.String_serializer{Value: password, Serialize: func(s *serializers.String_serializer) {
		s.Min(8).Max(200)
	}}
}
