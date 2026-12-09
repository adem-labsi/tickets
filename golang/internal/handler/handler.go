// Package handler serves the tickets HTTP API. Each resource has a view
// (User_view, Ticket_view...) whose methods are the HTTP handlers.
//
// Every response body is snake_case JSON. Lists are {"items": [...]}.
// Errors follow the contract (models.schema.json#/$defs/Error):
//
//	{"error": {"code": "queue_empty", "message": "...", "details": ...}}
//
// code is stable and machine readable (clients translate it); message is
// English, for logs. A 400 is always validation_failed, with details = one
// issue {path, code, message, params} per invalid field.
package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"slices"
	"strconv"

	"ticket/internal/auth"
	"ticket/internal/db"
	"ticket/internal/serializers"
)

type Auth_view struct{}
type User_view struct{}
type Service_view struct{}
type Ticket_view struct{}
type Ad_view struct{}
type Monitor_view struct{}
type Event_view struct{}
type Status_view struct{}
type System_view struct{}
type Display_view struct{}

var (
	Auth    Auth_view
	User    User_view
	Service Service_view
	Ticket  Ticket_view
	Ad      Ad_view
	Monitor Monitor_view
	Event   Event_view
	Status  Status_view
	System  System_view
	Display Display_view
)

// Error codes (contract openapi.yaml).
const (
	code_validation_failed   = "validation_failed"
	code_unauthorized        = "unauthorized"
	code_forbidden           = "forbidden"
	code_not_found           = "not_found"
	code_queue_empty         = "queue_empty"
	code_ticket_not_callable = "ticket_not_callable"
	code_display_offline     = "display_offline"
	code_payload_too_large   = "payload_too_large"
	code_internal            = "internal_error"
)

type error_body struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Details any    `json:"details,omitempty"`
}

type list[T any] struct {
	Items []T `json:"items"`
}

func write_json(w http.ResponseWriter, status int, v any) {
	res, err := json.Marshal(v)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	w.Write(res)
}

// write_list sends {"items": items} with 200. A nil slice is sent as [].
func write_list[T any](w http.ResponseWriter, items []T) {
	if items == nil {
		items = []T{}
	}
	write_json(w, http.StatusOK, list[T]{Items: items})
}

func write_error(w http.ResponseWriter, status int, code, msg string, details any) {
	write_json(w, status, map[string]error_body{"error": {Code: code, Message: msg, Details: details}})
}

// invalid sends 400 validation_failed. err may be a
// *serializers.Validation_error (its issues become details) or any other
// error (one invalid_body issue for the whole request).
func invalid(w http.ResponseWriter, err error) {
	write_error(w, http.StatusBadRequest, code_validation_failed, err.Error(), serializers.Issues_of(err))
}

// invalid_field sends 400 validation_failed for one field.
func invalid_field(w http.ResponseWriter, path, code, msg string) {
	invalid(w, serializers.Field_error(path, code, msg))
}

func not_found(w http.ResponseWriter, msg string) {
	write_error(w, http.StatusNotFound, code_not_found, msg, nil)
}

func conflict(w http.ResponseWriter, code, msg string) {
	write_error(w, http.StatusConflict, code, msg, nil)
}

// internal_error logs err and sends a generic 500, so database details don't
// leak to clients.
func internal_error(w http.ResponseWriter, err error) {
	log.Println("internal error:", err)
	write_error(w, http.StatusInternalServerError, code_internal, "internal error", nil)
}

// read_json decodes the request body into v (max 1 MB, unknown fields refused).
func read_json(w http.ResponseWriter, req *http.Request, v any) error {
	dec := json.NewDecoder(http.MaxBytesReader(w, req.Body, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return errors.New("invalid JSON body: " + err.Error())
	}
	return nil
}

// path_id parses the {id} path value as a positive integer. It writes the
// error response itself and reports whether the caller should go on.
func path_id(w http.ResponseWriter, req *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(req.PathValue("id"), 10, 64)
	if err != nil || id < 1 {
		invalid_field(w, "id", "invalid_value", "invalid id")
		return 0, false
	}
	return id, true
}

type ctx_key struct{}

// current_user returns the user set by Require. It is nil on public routes.
func current_user(req *http.Request) *db.User_table {
	u, _ := req.Context().Value(ctx_key{}).(*db.User_table)
	return u
}

// authenticate returns the user of the request's bearer token. It writes
// 401 itself and reports whether the caller should go on.
func authenticate(w http.ResponseWriter, req *http.Request) (*db.User_table, bool) {
	token := auth.Bearer_token(req.Header.Get("Authorization"))
	if token == "" {
		write_error(w, http.StatusUnauthorized, code_unauthorized, "login required", nil)
		return nil, false
	}
	u, err := db.User.By_session(auth.Hash_token(token))
	if err != nil {
		internal_error(w, err)
		return nil, false
	}
	if u == nil {
		write_error(w, http.StatusUnauthorized, code_unauthorized, "session expired or invalid", nil)
		return nil, false
	}
	return u, true
}

// Require wraps next so it only runs for a logged-in, active user whose role
// is one of roles: 401 without a valid session, 403 for a wrong role.
func Require(next http.HandlerFunc, roles ...string) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		u, ok := authenticate(w, req)
		if !ok {
			return
		}
		if !slices.Contains(roles, u.Role) {
			write_error(w, http.StatusForbidden, code_forbidden, "not allowed for role "+u.Role, nil)
			return
		}
		next(w, req.WithContext(context.WithValue(req.Context(), ctx_key{}, u)))
	}
}
