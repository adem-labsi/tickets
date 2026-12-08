package auth

import (
	"database/sql"
	"errors"
	"net/http"

	"github.com/lib/pq"

	"ticket/internal/db"
	"ticket/internal/handler"
	"ticket/internal/serializers"
)

func isUniqueViolation(err error) bool {
	var pqErr *pq.Error
	return errors.As(err, &pqErr) && pqErr.Code == "23505"
}

func validateRole(role string) error {
	return serializers.FieldSerializerMap{
		"role": &serializers.StringSerializer{Value: role, Serialize: func(s *serializers.StringSerializer) {
			s.OneOf(RoleAdmin, RoleGuichet)
		}},
	}.MapSerialize()
}

// ListUsers returns every user, active or not.
// GET /users
func ListUsers(w http.ResponseWriter, r *http.Request) {
	rows, err := db.PG.Query(`SELECT id, username, role, active, created_at FROM users ORDER BY id`)
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	defer rows.Close()
	users := []User{}
	for rows.Next() {
		var u User
		if err := rows.Scan(&u.ID, &u.Username, &u.Role, &u.Active, &u.CreatedAt); err != nil {
			handler.InternalError(w, err)
			return
		}
		users = append(users, u)
	}
	if err := rows.Err(); err != nil {
		handler.InternalError(w, err)
		return
	}
	handler.WriteJSON(w, http.StatusOK, users)
}

type createUserRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Role     string `json:"role"`
}

// CreateUser adds a user.
// POST /users {username, password, role}
func CreateUser(w http.ResponseWriter, r *http.Request) {
	var req createUserRequest
	if err := handler.ReadJSON(w, r, &req); err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := errors.Join(validateCredentials(req.Username, req.Password), validateRole(req.Role)); err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	hash, err := HashPassword(req.Password)
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	var u User
	err = db.PG.QueryRow(`
		INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3)
		RETURNING id, username, role, active, created_at`,
		req.Username, hash, req.Role).Scan(&u.ID, &u.Username, &u.Role, &u.Active, &u.CreatedAt)
	if isUniqueViolation(err) {
		handler.WriteError(w, http.StatusConflict, "username already exists")
		return
	}
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	handler.WriteJSON(w, http.StatusCreated, u)
}

// updateUserRequest fields are optional: only the ones sent are changed.
type updateUserRequest struct {
	Role     *string `json:"role"`
	Active   *bool   `json:"active"`
	Password *string `json:"password"`
}

// UpdateUser changes a user's role, active flag and/or password. Changing the
// password or deactivating the user logs them out everywhere.
// PUT /users/{id} {role?, active?, password?}
func UpdateUser(w http.ResponseWriter, r *http.Request) {
	id, err := handler.PathID(r)
	if err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	var req updateUserRequest
	if err := handler.ReadJSON(w, r, &req); err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}

	me := CurrentUser(r)
	if int64(me.ID) == id {
		if req.Active != nil && !*req.Active {
			handler.WriteError(w, http.StatusBadRequest, "you can't deactivate yourself")
			return
		}
		if req.Role != nil && *req.Role != RoleAdmin {
			handler.WriteError(w, http.StatusBadRequest, "you can't remove your own admin role")
			return
		}
	}

	var hash *string
	if req.Role != nil {
		if err := validateRole(*req.Role); err != nil {
			handler.WriteError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	if req.Password != nil {
		if err := validatePassword(*req.Password); err != nil {
			handler.WriteError(w, http.StatusBadRequest, err.Error())
			return
		}
		h, err := HashPassword(*req.Password)
		if err != nil {
			handler.InternalError(w, err)
			return
		}
		hash = &h
	}

	tx, err := db.PG.Begin()
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	defer tx.Rollback()

	var u User
	err = tx.QueryRow(`
		UPDATE users SET
			role          = COALESCE($2, role),
			active        = COALESCE($3, active),
			password_hash = COALESCE($4, password_hash)
		WHERE id = $1
		RETURNING id, username, role, active, created_at`,
		id, req.Role, req.Active, hash).Scan(&u.ID, &u.Username, &u.Role, &u.Active, &u.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		handler.WriteError(w, http.StatusNotFound, "user not found")
		return
	}
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	if hash != nil || !u.Active {
		if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id = $1`, id); err != nil {
			handler.InternalError(w, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		handler.InternalError(w, err)
		return
	}
	handler.WriteJSON(w, http.StatusOK, u)
}

// DeleteUser deactivates a user and logs them out. The row is kept so
// history stays linked to it.
// DELETE /users/{id}
func DeleteUser(w http.ResponseWriter, r *http.Request) {
	id, err := handler.PathID(r)
	if err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if int64(CurrentUser(r).ID) == id {
		handler.WriteError(w, http.StatusBadRequest, "you can't deactivate yourself")
		return
	}
	tx, err := db.PG.Begin()
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	defer tx.Rollback()
	res, err := tx.Exec(`UPDATE users SET active = FALSE WHERE id = $1`, id)
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		handler.WriteError(w, http.StatusNotFound, "user not found")
		return
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id = $1`, id); err != nil {
		handler.InternalError(w, err)
		return
	}
	if err := tx.Commit(); err != nil {
		handler.InternalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
