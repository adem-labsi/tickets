// Package auth has the roles, session tokens, password hashing, the login
// limiter and the validation of credentials. The HTTP side is in handler.
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"log"
	"slices"
	"strings"
	"sync"
	"time"

	"ticket/internal/db"
	"ticket/internal/serializers"
	"ticket/internal/shared"
)

// Roles (contract Role), lowest first.
const (
	Role_viewer         = "viewer"
	Role_agent          = "agent"
	Role_branch_manager = "branch_manager"
	Role_bank_admin     = "bank_admin"
	Role_superadmin     = "superadmin"
)

// Roles lists every role, lowest first.
var Roles = []string{Role_viewer, Role_agent, Role_branch_manager, Role_bank_admin, Role_superadmin}

// Session_ttl is how long a login lasts.
const Session_ttl = 12 * time.Hour

// Rank orders the roles: a role can do what lower ranks can, except that
// an agent only works its own counter and viewers read only.
func Rank(role string) int { return slices.Index(Roles, role) }

// At_least reports whether role is min_role or above.
func At_least(role, min_role string) bool { return Rank(role) >= Rank(min_role) }

// All_branches reports whether the role sees every branch whatever its
// branch list says.
func All_branches(role string) bool { return At_least(role, Role_bank_admin) }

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

// Ensure_admin creates the first user, a superadmin, from ADMIN_USERNAME /
// ADMIN_PASSWORD when the users table is empty. It does nothing once any
// user exists.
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
	role := Role_superadmin
	name := "Administrator"
	if _, err := db.User.Save(0, db.User_change{Username: &username, Display_name: &name, Role: &role,
		Password_hash: &hash}); err != nil {
		log.Fatal(err)
	}
	log.Printf("created first user %q (superadmin)", username)
}

// Validate_credentials checks a new username and password.
func Validate_credentials(username, password string) error {
	return serializers.Field_serializer_map{
		"username": &serializers.String_serializer{Value: username, Serialize: func(s *serializers.String_serializer) {
			s.Min(3).Max(64).No_shell_chars().No_path_traversal()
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
			s.One_of(Roles...)
		}},
	}.Map_serialize()
}

func password_serializer(password string) *serializers.String_serializer {
	return &serializers.String_serializer{Value: password, Serialize: func(s *serializers.String_serializer) {
		s.Min(8).Max(200)
	}}
}

// Login limiter: after max_failures wrong passwords for one username from
// one address within failure_window, logins answer 429 until the window
// passes.
const (
	max_failures   = 10
	failure_window = 5 * time.Minute
)

var (
	limiter_mu sync.Mutex
	failures   = map[string][]time.Time{}
)

func limiter_key(username, address string) string { return username + "\x00" + address }

// Blocked reports whether this username and address tried too often.
func Blocked(username, address string) bool {
	limiter_mu.Lock()
	defer limiter_mu.Unlock()
	key := limiter_key(username, address)
	recent := slices.DeleteFunc(failures[key], func(t time.Time) bool { return time.Since(t) > failure_window })
	failures[key] = recent
	if len(recent) == 0 {
		delete(failures, key)
	}
	return len(recent) >= max_failures
}

// Failed records a wrong password.
func Failed(username, address string) {
	limiter_mu.Lock()
	defer limiter_mu.Unlock()
	key := limiter_key(username, address)
	failures[key] = append(failures[key], time.Now())
}

// Succeeded forgets the failures of this username and address.
func Succeeded(username, address string) {
	limiter_mu.Lock()
	defer limiter_mu.Unlock()
	delete(failures, limiter_key(username, address))
}
