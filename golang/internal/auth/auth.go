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
	RoleAdmin   = "admin"
	RoleGuichet = "guichet"

	SessionTTL = 12 * time.Hour
)

// NewToken returns a random session token. Only its HashToken is stored.
func NewToken() string {
	raw := make([]byte, 32)
	rand.Read(raw)
	return hex.EncodeToString(raw)
}

// HashToken is what the sessions table stores for a token.
func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// BearerToken returns the token of an "Authorization: Bearer <token>"
// header, or "".
func BearerToken(header string) string {
	token, ok := strings.CutPrefix(header, "Bearer ")
	if !ok {
		return ""
	}
	return strings.TrimSpace(token)
}

// EnsureAdmin creates the first admin from ADMIN_USERNAME / ADMIN_PASSWORD
// when the users table is empty. It does nothing once any user exists.
func EnsureAdmin() {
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
	if err := ValidateCredentials(username, password); err != nil {
		log.Fatal("ADMIN_USERNAME / ADMIN_PASSWORD: ", err)
	}
	hash, err := HashPassword(password)
	if err != nil {
		log.Fatal(err)
	}
	if _, err := db.User.Create(username, hash, RoleAdmin); err != nil {
		log.Fatal(err)
	}
	log.Printf("created first admin user %q", username)
}

// ValidateCredentials checks a new username and password.
func ValidateCredentials(username, password string) error {
	return serializers.FieldSerializerMap{
		"username": &serializers.StringSerializer{Value: username, Serialize: func(s *serializers.StringSerializer) {
			s.Min(3).Max(50).NoShellChars().NoPathTraversal()
		}},
		"password": passwordSerializer(password),
	}.MapSerialize()
}

// ValidatePassword checks a new password.
func ValidatePassword(password string) error {
	return serializers.FieldSerializerMap{"password": passwordSerializer(password)}.MapSerialize()
}

// ValidateRole checks a role name.
func ValidateRole(role string) error {
	return serializers.FieldSerializerMap{
		"role": &serializers.StringSerializer{Value: role, Serialize: func(s *serializers.StringSerializer) {
			s.OneOf(RoleAdmin, RoleGuichet)
		}},
	}.MapSerialize()
}

func passwordSerializer(password string) *serializers.StringSerializer {
	return &serializers.StringSerializer{Value: password, Serialize: func(s *serializers.StringSerializer) {
		s.Min(8).Max(200)
	}}
}
