package handler

import (
	"encoding/json"
	"net/http"
	"strings"

	"ticket/internal/auth"
	"ticket/internal/db"
	"ticket/internal/serializers"
)

// List answers the users; branch_id keeps those who can access it.
// GET /users[?branch_id=]  (bank_admin+)
func (v *User_view) List(w http.ResponseWriter, req *http.Request) {
	branch_id, ok := query_int(w, req, "branch_id")
	if !ok {
		return
	}
	users, err := db.User.List(branch_id)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, users)
}

// Agents answers the active agents of a branch with only their name and
// counter, for every staff role (agent: 403).
// GET /agents?branch_id=
func (v *User_view) Agents(w http.ResponseWriter, req *http.Request) {
	b, ok := resolve_branch(w, req)
	if !ok {
		return
	}
	agents, err := db.User.Agents(b.ID)
	if err != nil {
		internal_error(w, err)
		return
	}
	type agent_ref struct {
		ID           int    `json:"id"`
		Display_name string `json:"display_name"`
		Counter_id   *int   `json:"counter_id"`
	}
	out := make([]agent_ref, len(agents))
	for i, a := range agents {
		out[i] = agent_ref{a.ID, a.Display_name, a.Counter_id}
	}
	write_list(w, out)
}

type user_body struct {
	Username     *string         `json:"username"`
	Display_name *string         `json:"display_name"`
	Role         *string         `json:"role"`
	Password     *string         `json:"password"`
	Active       *bool           `json:"active"`
	Counter_id   json.RawMessage `json:"counter_id"` // counter id, or null = none
	Branch_ids   []int           `json:"branch_ids"`

	counter *int // Counter_id parsed
}

// check validates the fields sent and the role rules: only a superadmin
// grants superadmin or bank_admin, or changes such a user.
func (b *user_body) check(req *http.Request, target *db.User_table) (int, error) {
	me := current_user(req)
	var errs []error
	if b.Username != nil {
		errs = append(errs, serializers.Field_serializer_map{
			"username": &serializers.String_serializer{Value: *b.Username, Serialize: func(s *serializers.String_serializer) {
				s.Min(3).Max(64).No_shell_chars().No_path_traversal()
			}},
		}.Map_serialize())
	}
	if b.Display_name != nil {
		trimmed := strings.TrimSpace(*b.Display_name)
		b.Display_name = &trimmed
		errs = append(errs, serializers.Field_serializer_map{
			"display_name": &serializers.String_serializer{Value: trimmed, Serialize: func(s *serializers.String_serializer) {
				s.Min(1).Max(100)
			}},
		}.Map_serialize())
	}
	if b.Role != nil {
		errs = append(errs, auth.Validate_role(*b.Role))
	}
	if b.Password != nil {
		errs = append(errs, auth.Validate_password(*b.Password))
	}
	if b.Counter_id != nil && !is_null(b.Counter_id) {
		var id int
		if json.Unmarshal(b.Counter_id, &id) != nil {
			errs = append(errs, serializers.Field_error("counter_id", "invalid_type", "must be a counter id or null"))
		} else if c, err := db.Counter.By_id(id); err != nil {
			return 0, err
		} else if c == nil {
			errs = append(errs, serializers.Field_error("counter_id", "unknown_reference", "no such counter"))
		} else {
			b.counter = &id
		}
	}
	for i, id := range b.Branch_ids {
		br, err := db.Branch.By_id(id)
		if err != nil {
			return 0, err
		}
		if br == nil {
			errs = append(errs, serializers.Field_error("branch_ids."+itoa(i), "unknown_reference", "no such branch"))
		}
	}
	if err := serializers.Join(errs...); err != nil {
		return http.StatusBadRequest, err
	}
	admin_role := func(r string) bool { return auth.At_least(r, auth.Role_bank_admin) }
	if me.Role != auth.Role_superadmin &&
		((b.Role != nil && admin_role(*b.Role)) || (target != nil && admin_role(target.Role))) {
		return http.StatusForbidden, nil
	}
	return 0, nil
}

// Create adds a user. Only a superadmin creates superadmins and bank admins.
// POST /users {username, display_name, role, password, active?, counter_id?, branch_ids?}
func (v *User_view) Create(w http.ResponseWriter, req *http.Request) {
	var body user_body
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	var missing []error
	for name, set := range map[string]bool{"username": body.Username != nil, "display_name": body.Display_name != nil,
		"role": body.Role != nil, "password": body.Password != nil} {
		if !set {
			missing = append(missing, serializers.Field_error(name, "required", "missing"))
		}
	}
	if err := serializers.Join(missing...); err != nil {
		invalid(w, err)
		return
	}
	if !save_user(w, req, 0, nil, body) {
		return
	}
}

// Update changes the fields sent (password included). Nobody demotes or
// deactivates themselves.
// PATCH /users/{id} {display_name?, role?, password?, active?, counter_id? (null = none), branch_ids?}
func (v *User_view) Update(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	var body user_body
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if body.Username != nil {
		invalid_field(w, "username", "immutable", "the username can't change")
		return
	}
	target, err := db.User.By_id(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if target == nil {
		not_found(w, "user not found")
		return
	}
	if current_user(req).ID == id {
		if body.Active != nil && !*body.Active {
			invalid_field(w, "active", "invalid_value", "you can't deactivate yourself")
			return
		}
		if body.Role != nil && *body.Role != target.Role {
			invalid_field(w, "role", "invalid_value", "you can't change your own role")
			return
		}
	}
	save_user(w, req, id, target, body)
}

func save_user(w http.ResponseWriter, req *http.Request, id int, target *db.User_table, body user_body) bool {
	status, err := body.check(req, target)
	if err != nil && status == 0 {
		internal_error(w, err)
		return false
	}
	if status == http.StatusBadRequest {
		invalid(w, err)
		return false
	}
	if status == http.StatusForbidden {
		forbidden(w, "only a superadmin manages superadmins and bank admins")
		return false
	}
	change := db.User_change{Username: body.Username, Display_name: body.Display_name, Role: body.Role,
		Active: body.Active, Branch_ids: body.Branch_ids}
	if body.Counter_id != nil {
		change.Set_counter, change.Counter_id = true, body.counter
	}
	if body.Password != nil {
		hash, err := auth.Hash_password(*body.Password)
		if err != nil {
			internal_error(w, err)
			return false
		}
		change.Password_hash = &hash
	}
	u, err := db.User.Save(id, change)
	if db.Is_unique_violation(err) {
		conflict(w, code_duplicate_username, "username already exists", nil)
		return false
	}
	if err != nil {
		internal_error(w, err)
		return false
	}
	if u == nil {
		not_found(w, "user not found")
		return false
	}
	if id == 0 {
		audit(req, "user.create", "user", u.ID, nil, u, 0)
		write_json(w, http.StatusCreated, u)
	} else {
		audit(req, "user.update", "user", u.ID, target, u, 0)
		write_json(w, http.StatusOK, u)
	}
	return true
}

// Delete removes a user (prefer active=false to keep the agent's name in
// the statistics). Nobody deletes themselves.
// DELETE /users/{id}
func (v *User_view) Delete(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	if current_user(req).ID == id {
		conflict(w, code_cannot_delete_self, "you can't delete yourself", nil)
		return
	}
	target, err := db.User.By_id(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if target == nil {
		not_found(w, "user not found")
		return
	}
	if auth.At_least(target.Role, auth.Role_bank_admin) && current_user(req).Role != auth.Role_superadmin {
		forbidden(w, "only a superadmin deletes superadmins and bank admins")
		return
	}
	if _, err := db.User.Delete(id); err != nil {
		internal_error(w, err)
		return
	}
	audit(req, "user.delete", "user", id, target, nil, 0)
	w.WriteHeader(http.StatusNoContent)
}
