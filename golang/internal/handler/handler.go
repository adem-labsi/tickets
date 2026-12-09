// Package handler serves the tickets HTTP API. Each resource has a view
// (UserView, TicketView...) whose methods are the HTTP handlers.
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

type AuthView struct{}
type UserView struct{}
type ServiceView struct{}
type TicketView struct{}
type AdView struct{}
type MonitorView struct{}
type EventView struct{}
type StatusView struct{}
type SystemView struct{}
type DisplayView struct{}

var (
	Auth    AuthView
	User    UserView
	Service ServiceView
	Ticket  TicketView
	Ad      AdView
	Monitor MonitorView
	Event   EventView
	Status  StatusView
	System  SystemView
	Display DisplayView
)

// Error codes (contract openapi.yaml).
const (
	codeValidationFailed  = "validation_failed"
	codeUnauthorized      = "unauthorized"
	codeForbidden         = "forbidden"
	codeNotFound          = "not_found"
	codeQueueEmpty        = "queue_empty"
	codeTicketNotCallable = "ticket_not_callable"
	codeDisplayOffline    = "display_offline"
	codePayloadTooLarge   = "payload_too_large"
	codeInternal          = "internal_error"
)

type errorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Details any    `json:"details,omitempty"`
}

type list[T any] struct {
	Items []T `json:"items"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	res, err := json.Marshal(v)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	w.Write(res)
}

// writeList sends {"items": items} with 200. A nil slice is sent as [].
func writeList[T any](w http.ResponseWriter, items []T) {
	if items == nil {
		items = []T{}
	}
	writeJSON(w, http.StatusOK, list[T]{Items: items})
}

func writeError(w http.ResponseWriter, status int, code, msg string, details any) {
	writeJSON(w, status, map[string]errorBody{"error": {Code: code, Message: msg, Details: details}})
}

// invalid sends 400 validation_failed. err may be a
// *serializers.ValidationError (its issues become details) or any other
// error (one invalid_body issue for the whole request).
func invalid(w http.ResponseWriter, err error) {
	writeError(w, http.StatusBadRequest, codeValidationFailed, err.Error(), serializers.IssuesOf(err))
}

// invalidField sends 400 validation_failed for one field.
func invalidField(w http.ResponseWriter, path, code, msg string) {
	invalid(w, serializers.FieldError(path, code, msg))
}

func notFound(w http.ResponseWriter, msg string) {
	writeError(w, http.StatusNotFound, codeNotFound, msg, nil)
}

func conflict(w http.ResponseWriter, code, msg string) {
	writeError(w, http.StatusConflict, code, msg, nil)
}

// internalError logs err and sends a generic 500, so database details don't
// leak to clients.
func internalError(w http.ResponseWriter, err error) {
	log.Println("internal error:", err)
	writeError(w, http.StatusInternalServerError, codeInternal, "internal error", nil)
}

// readJSON decodes the request body into v (max 1 MB, unknown fields refused).
func readJSON(w http.ResponseWriter, req *http.Request, v any) error {
	dec := json.NewDecoder(http.MaxBytesReader(w, req.Body, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return errors.New("invalid JSON body: " + err.Error())
	}
	return nil
}

// pathID parses the {id} path value as a positive integer. It writes the
// error response itself and reports whether the caller should go on.
func pathID(w http.ResponseWriter, req *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(req.PathValue("id"), 10, 64)
	if err != nil || id < 1 {
		invalidField(w, "id", "invalid_value", "invalid id")
		return 0, false
	}
	return id, true
}

type ctxKey struct{}

// currentUser returns the user set by Require. It is nil on public routes.
func currentUser(req *http.Request) *db.UserTable {
	u, _ := req.Context().Value(ctxKey{}).(*db.UserTable)
	return u
}

// authenticate returns the user of the request's bearer token. It writes
// 401 itself and reports whether the caller should go on.
func authenticate(w http.ResponseWriter, req *http.Request) (*db.UserTable, bool) {
	token := auth.BearerToken(req.Header.Get("Authorization"))
	if token == "" {
		writeError(w, http.StatusUnauthorized, codeUnauthorized, "login required", nil)
		return nil, false
	}
	u, err := db.User.BySession(auth.HashToken(token))
	if err != nil {
		internalError(w, err)
		return nil, false
	}
	if u == nil {
		writeError(w, http.StatusUnauthorized, codeUnauthorized, "session expired or invalid", nil)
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
			writeError(w, http.StatusForbidden, codeForbidden, "not allowed for role "+u.Role, nil)
			return
		}
		next(w, req.WithContext(context.WithValue(req.Context(), ctxKey{}, u)))
	}
}
