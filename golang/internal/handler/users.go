package handler

import (
	"net/http"

	"ticket/internal/auth"
	"ticket/internal/db"
	"ticket/internal/serializers"
)

// List answers every user, active or not.
// GET /users
func (v *UserView) List(w http.ResponseWriter, req *http.Request) {
	users, err := db.User.List()
	if err != nil {
		internalError(w, err)
		return
	}
	writeList(w, users)
}

// Create adds a user.
// POST /users {username, password, role}
func (v *UserView) Create(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
		Role     string `json:"role"`
	}
	if err := readJSON(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if err := serializers.Join(auth.ValidateCredentials(body.Username, body.Password), auth.ValidateRole(body.Role)); err != nil {
		invalid(w, err)
		return
	}
	hash, err := auth.HashPassword(body.Password)
	if err != nil {
		internalError(w, err)
		return
	}
	u, err := db.User.Create(body.Username, hash, body.Role)
	if db.IsUniqueViolation(err) {
		invalidField(w, "username", "duplicate_item", "username already exists")
		return
	}
	if err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, u)
}

// Update changes a user's role, active flag and/or password; only the fields
// sent change. Changing the password or deactivating the user logs them out
// everywhere.
// PUT /users/{id} {role?, active?, password?}
func (v *UserView) Update(w http.ResponseWriter, req *http.Request) {
	id, ok := pathID(w, req)
	if !ok {
		return
	}
	var body struct {
		Role     *string `json:"role"`
		Active   *bool   `json:"active"`
		Password *string `json:"password"`
	}
	if err := readJSON(w, req, &body); err != nil {
		invalid(w, err)
		return
	}

	if int64(currentUser(req).ID) == id {
		if body.Active != nil && !*body.Active {
			invalidField(w, "active", "invalid_value", "you can't deactivate yourself")
			return
		}
		if body.Role != nil && *body.Role != auth.RoleAdmin {
			invalidField(w, "role", "invalid_value", "you can't remove your own admin role")
			return
		}
	}

	var errs []error
	if body.Role != nil {
		errs = append(errs, auth.ValidateRole(*body.Role))
	}
	if body.Password != nil {
		errs = append(errs, auth.ValidatePassword(*body.Password))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}

	var hash *string
	if body.Password != nil {
		h, err := auth.HashPassword(*body.Password)
		if err != nil {
			internalError(w, err)
			return
		}
		hash = &h
	}

	u, err := db.User.Update(id, body.Role, body.Active, hash)
	if err != nil {
		internalError(w, err)
		return
	}
	if u == nil {
		notFound(w, "user not found")
		return
	}
	writeJSON(w, http.StatusOK, u)
}

// Delete deactivates a user and logs them out. The row is kept so history
// stays linked to it.
// DELETE /users/{id}
func (v *UserView) Delete(w http.ResponseWriter, req *http.Request) {
	id, ok := pathID(w, req)
	if !ok {
		return
	}
	if int64(currentUser(req).ID) == id {
		invalidField(w, "id", "invalid_value", "you can't deactivate yourself")
		return
	}
	found, err := db.User.Deactivate(id)
	if err != nil {
		internalError(w, err)
		return
	}
	if !found {
		notFound(w, "user not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
