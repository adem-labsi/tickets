// Package handler serves the tickets HTTP API (contracts/openapi.yaml,
// with snake_case keys and integer ids). Each resource has a view whose
// methods are the HTTP handlers.
//
// Lists are {"items": [...]}. Errors follow the contract:
//
//	{"error": {"code": "queue_empty", "message": "...", "details": ...}}
//
// code is stable (clients translate it); message is English, for logs. A
// 400 validation_failed has details = one {path, code, message, params}
// issue per invalid field.
package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"ticket/internal/auth"
	"ticket/internal/db"
	"ticket/internal/serializers"
)

type Auth_view struct{}
type User_view struct{}
type Branch_view struct{}
type Service_view struct{}
type Priority_view struct{}
type Counter_view struct{}
type Ticket_view struct{}
type Display_view struct{}
type Ad_view struct{}
type Playlist_view struct{}
type Asset_view struct{}
type Setting_view struct{}
type Text_view struct{}
type Stats_view struct{}
type Audit_view struct{}
type Profile_view struct{}
type Event_view struct{}
type Status_view struct{}
type System_view struct{}

var (
	Auth     Auth_view
	User     User_view
	Branch   Branch_view
	Service  Service_view
	Priority Priority_view
	Counter  Counter_view
	Ticket   Ticket_view
	Display  Display_view
	Ad       Ad_view
	Playlist Playlist_view
	Asset    Asset_view
	Setting  Setting_view
	Text     Text_view
	Stats    Stats_view
	Audit    Audit_view
	Profile  Profile_view
	Event    Event_view
	Status   Status_view
	System   System_view
)

// Error codes (contract, and the ones the dashboard translates).
const (
	code_validation_failed      = "validation_failed"
	code_invalid_json           = "invalid_json"
	code_invalid_credentials    = "invalid_credentials"
	code_too_many_attempts      = "too_many_attempts"
	code_unauthorized           = "unauthorized"
	code_forbidden              = "forbidden"
	code_not_found              = "not_found"
	code_too_large              = "too_large"
	code_unsupported_media      = "unsupported_media"
	code_internal               = "internal_error"
	code_queue_empty            = "queue_empty"
	code_ticket_not_callable    = "ticket_not_callable"
	code_ticket_not_cancellable = "ticket_not_cancellable"
	code_counter_open           = "counter_open"
	code_counter_not_open       = "counter_not_open"
	code_current_ticket_active  = "current_ticket_active"
	code_no_current_ticket      = "no_current_ticket"
	code_service_inactive       = "service_inactive"
	code_service_has_waiting    = "service_has_waiting_tickets"
	code_branch_closed          = "branch_closed"
	code_branch_inactive        = "branch_inactive"
	code_daily_limit_reached    = "daily_limit_reached"
	code_transfer_disabled      = "transfer_disabled"
	code_display_offline        = "display_offline"
	code_display_key_taken      = "display_key_taken"
	code_duplicate_code         = "duplicate_code"
	code_duplicate_number       = "duplicate_number"
	code_duplicate_username     = "duplicate_username"
	code_cannot_delete_self     = "cannot_delete_self"
	code_asset_in_use           = "asset_in_use"
	code_ad_in_use              = "ad_in_use"
	code_playlist_in_use        = "playlist_in_use"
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

// invalid sends 400. A *serializers.Validation_error gives
// validation_failed with its issues; an unreadable body gives invalid_json.
func invalid(w http.ResponseWriter, err error) {
	var ve *serializers.Validation_error
	if errors.As(err, &ve) {
		write_error(w, http.StatusBadRequest, code_validation_failed, err.Error(), ve.Issues)
		return
	}
	write_error(w, http.StatusBadRequest, code_invalid_json, err.Error(), nil)
}

// invalid_field sends 400 validation_failed for one field.
func invalid_field(w http.ResponseWriter, path, code, msg string) {
	invalid(w, serializers.Field_error(path, code, msg))
}

func not_found(w http.ResponseWriter, msg string) {
	write_error(w, http.StatusNotFound, code_not_found, msg, nil)
}

func conflict(w http.ResponseWriter, code, msg string, details any) {
	write_error(w, http.StatusConflict, code, msg, details)
}

func forbidden(w http.ResponseWriter, msg string) {
	write_error(w, http.StatusForbidden, code_forbidden, msg, nil)
}

// internal_error logs err and sends a generic 500, so database details
// don't leak to clients.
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

// path_id parses the {id} path value. It writes the error response itself
// and reports whether the caller should go on.
func path_id(w http.ResponseWriter, req *http.Request) (int, bool) {
	id, err := strconv.Atoi(req.PathValue("id"))
	if err != nil || id < 1 {
		invalid_field(w, "id", "invalid_value", "invalid id")
		return 0, false
	}
	return id, true
}

// query_int parses an optional integer query parameter (0 when absent).
func query_int(w http.ResponseWriter, req *http.Request, name string) (int, bool) {
	v := req.URL.Query().Get(name)
	if v == "" {
		return 0, true
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < 1 {
		invalid_field(w, name, "invalid_type", "must be a positive integer")
		return 0, false
	}
	return n, true
}

// ---------------------------------------------------------------- auth

type ctx_key struct{}

// current_user returns the user set by Require (or Optional_user), or nil.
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

// Require wraps next so it only runs for a logged-in user whose role is
// min_role or above (401 without a valid session, 403 below the role).
// min_role "" = any role.
func Require(next http.HandlerFunc, min_role string) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		u, ok := authenticate(w, req)
		if !ok {
			return
		}
		if min_role != "" && !auth.At_least(u.Role, min_role) {
			forbidden(w, "not allowed for role "+u.Role)
			return
		}
		next(w, req.WithContext(context.WithValue(req.Context(), ctx_key{}, u)))
	}
}

// Staff is Require for every role but agent (viewer and above, without
// the counter-only role).
func Staff(next http.HandlerFunc) http.HandlerFunc {
	return Require(func(w http.ResponseWriter, req *http.Request) {
		if current_user(req).Role == auth.Role_agent {
			forbidden(w, "not allowed for role agent")
			return
		}
		next(w, req)
	}, "")
}

// Optional_user wraps a public handler: a valid bearer token sets the
// user, no token leaves it nil, a bad token answers 401.
func Optional_user(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		if auth.Bearer_token(req.Header.Get("Authorization")) == "" {
			next(w, req)
			return
		}
		u, ok := authenticate(w, req)
		if !ok {
			return
		}
		next(w, req.WithContext(context.WithValue(req.Context(), ctx_key{}, u)))
	}
}

// ---------------------------------------------------------------- branches

// can_access reports whether the user may see the branch (nil user =
// device: every branch).
func can_access(u *db.User_table, branch_id int) bool {
	if u == nil || auth.All_branches(u.Role) || len(u.Branch_ids) == 0 {
		return true
	}
	return slices.Contains(u.Branch_ids, branch_id)
}

// accessible_branches returns the branches the user may see.
func accessible_branches(u *db.User_table) ([]db.Branch_table, error) {
	all, err := db.Branch.List()
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(all, func(b db.Branch_table) bool { return !can_access(u, b.ID) }), nil
}

// branch_ids_of returns the ids the user may see (nil = every branch).
func branch_ids_of(u *db.User_table) []int {
	if can_access_all(u) {
		return nil
	}
	return u.Branch_ids
}

func can_access_all(u *db.User_table) bool {
	return u == nil || auth.All_branches(u.Role) || len(u.Branch_ids) == 0
}

// resolve_branch reads the branch_id query parameter: required when the
// caller can access several branches, otherwise its only branch. It
// writes 400 / 403 / 404 itself and reports whether the caller should go
// on.
func resolve_branch(w http.ResponseWriter, req *http.Request) (db.Branch_table, bool) {
	u := current_user(req)
	id, ok := query_int(w, req, "branch_id")
	if !ok {
		return db.Branch_table{}, false
	}
	if id == 0 {
		list, err := accessible_branches(u)
		if err != nil {
			internal_error(w, err)
			return db.Branch_table{}, false
		}
		if len(list) != 1 {
			invalid_field(w, "branch_id", "required", "branch_id is required when there are several branches")
			return db.Branch_table{}, false
		}
		return list[0], true
	}
	return load_branch(w, u, id)
}

// load_branch returns the branch if the user may see it (404 / 403
// otherwise, written).
func load_branch(w http.ResponseWriter, u *db.User_table, id int) (db.Branch_table, bool) {
	b, err := db.Branch.By_id(id)
	if err != nil {
		internal_error(w, err)
		return db.Branch_table{}, false
	}
	if b == nil {
		not_found(w, "branch not found")
		return db.Branch_table{}, false
	}
	if !can_access(u, b.ID) {
		forbidden(w, "no access to this branch")
		return db.Branch_table{}, false
	}
	return *b, true
}

// ---------------------------------------------------------------- audit

// audit records an admin action of the request's user. Failures are
// logged, not returned: the action itself succeeded.
func audit(req *http.Request, action, entity string, entity_id int, before, after any, branch_id int) {
	u := current_user(req)
	var user_id *int
	username := "system"
	if u != nil {
		user_id, username = &u.ID, u.Username
	}
	var eid, bid *int
	if entity_id != 0 {
		eid = &entity_id
	}
	if branch_id != 0 {
		bid = &branch_id
	}
	if err := db.Audit.Add(user_id, username, action, entity, eid, before, after, bid); err != nil {
		log.Println("audit:", err)
	}
}

// i18n_name validates an {fr, en?, ar?} name (fr required).
func i18n_name(path string, raw json.RawMessage, max_length int) error {
	var v any
	if raw == nil || json.Unmarshal(raw, &v) != nil {
		return serializers.Field_error(path, "invalid_type", "must be an object {fr, en?, ar?}")
	}
	issues := validate_i18n(path, v, max_length)
	if len(issues) > 0 {
		return &serializers.Validation_error{Issues: issues}
	}
	return nil
}

// is_null reports whether a raw JSON value is null.
func is_null(raw json.RawMessage) bool { return strings.TrimSpace(string(raw)) == "null" }
