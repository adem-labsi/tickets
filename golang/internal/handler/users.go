package handler

import (
	"net/http"

	"ticket/internal/auth"
	"ticket/internal/db"
	"ticket/internal/serializers"
)

// List answers every user, active or not.
// GET /users
func (v *User_view) List(w http.ResponseWriter, req *http.Request) {
	users, err := db.User.List()
	if err != nil {
		internal_error(w, err)
		return
	}
	write_list(w, users)
}

// Create adds a user.
// POST /users {username, password, role}
func (v *User_view) Create(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
		Role     string `json:"role"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if err := serializers.Join(auth.Validate_credentials(body.Username, body.Password), auth.Validate_role(body.Role)); err != nil {
		invalid(w, err)
		return
	}
	hash, err := auth.Hash_password(body.Password)
	if err != nil {
		internal_error(w, err)
		return
	}
	u, err := db.User.Create(body.Username, hash, body.Role)
	if db.Is_unique_violation(err) {
		invalid_field(w, "username", "duplicate_item", "username already exists")
		return
	}
	if err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusCreated, u)
}

// Update changes a user's role, active flag and/or password; only the fields
// sent change. Changing the password or deactivating the user logs them out
// everywhere.
// PUT /users/{id} {role?, active?, password?}
func (v *User_view) Update(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	var body struct {
		Role     *string `json:"role"`
		Active   *bool   `json:"active"`
		Password *string `json:"password"`
	}
	if err := read_json(w, req, &body); err != nil {
		invalid(w, err)
		return
	}

	if int64(current_user(req).ID) == id {
		if body.Active != nil && !*body.Active {
			invalid_field(w, "active", "invalid_value", "you can't deactivate yourself")
			return
		}
		if body.Role != nil && *body.Role != auth.Role_admin {
			invalid_field(w, "role", "invalid_value", "you can't remove your own admin role")
			return
		}
	}

	var errs []error
	if body.Role != nil {
		errs = append(errs, auth.Validate_role(*body.Role))
	}
	if body.Password != nil {
		errs = append(errs, auth.Validate_password(*body.Password))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}

	var hash *string
	if body.Password != nil {
		h, err := auth.Hash_password(*body.Password)
		if err != nil {
			internal_error(w, err)
			return
		}
		hash = &h
	}

	u, err := db.User.Update(id, body.Role, body.Active, hash)
	if err != nil {
		internal_error(w, err)
		return
	}
	if u == nil {
		not_found(w, "user not found")
		return
	}
	write_json(w, http.StatusOK, u)
}

// Delete deactivates a user and logs them out. The row is kept so history
// stays linked to it.
// DELETE /users/{id}
func (v *User_view) Delete(w http.ResponseWriter, req *http.Request) {
	id, ok := path_id(w, req)
	if !ok {
		return
	}
	if int64(current_user(req).ID) == id {
		invalid_field(w, "id", "invalid_value", "you can't deactivate yourself")
		return
	}
	found, err := db.User.Deactivate(id)
	if err != nil {
		internal_error(w, err)
		return
	}
	if !found {
		not_found(w, "user not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
