package handler

import (
	"encoding/csv"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"time"

	"ticket/internal/auth"
	"ticket/internal/db"
	"ticket/internal/serializers"
	"ticket/internal/xlsx"
)

// stats_scope reads from, to (RFC 3339), branch_id (omit = every branch
// the caller can access), service_id and counter_id. It returns the
// filter, the time zone to group by (the branch's, or the first
// accessible one's) and the branch id answered (nil = all).
func stats_scope(w http.ResponseWriter, req *http.Request) (db.Stats_filter, string, *int, bool) {
	q := req.URL.Query()
	var f db.Stats_filter
	var errs []error
	for name, dst := range map[string]*time.Time{"from": &f.From, "to": &f.To} {
		t, err := time.Parse(time.RFC3339, q.Get(name))
		if err != nil {
			errs = append(errs, serializers.Field_error(name, "invalid_format", "must be RFC 3339, e.g. 2026-12-01T00:00:00+01:00"))
		}
		*dst = t
	}
	if len(errs) == 0 && !f.To.After(f.From) {
		errs = append(errs, serializers.Field_error("to", "range_order", "must be after from"))
	}
	if len(errs) == 0 && f.To.Sub(f.From) > 370*24*time.Hour {
		errs = append(errs, serializers.Field_error("to", "range_too_large", "at most one year"))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return f, "", nil, false
	}
	var ok bool
	if f.Service_id, ok = query_int(w, req, "service_id"); !ok {
		return f, "", nil, false
	}
	if f.Counter_id, ok = query_int(w, req, "counter_id"); !ok {
		return f, "", nil, false
	}
	branch_id, ok := query_int(w, req, "branch_id")
	if !ok {
		return f, "", nil, false
	}
	u := current_user(req)
	if branch_id != 0 {
		b, ok := load_branch(w, u, branch_id)
		if !ok {
			return f, "", nil, false
		}
		f.Branch_ids = []int{b.ID}
		return f, b.Timezone, &b.ID, true
	}
	list, err := accessible_branches(u)
	if err != nil {
		internal_error(w, err)
		return f, "", nil, false
	}
	if len(list) == 0 {
		forbidden(w, "no branch")
		return f, "", nil, false
	}
	if !can_access_all(u) {
		for _, b := range list {
			f.Branch_ids = append(f.Branch_ids, b.ID)
		}
	}
	return f, list[0].Timezone, nil, true
}

// Summary answers the key figures of a period.
// GET /stats/summary?from=&to=&branch_id=&service_id=&counter_id=
func (v *Stats_view) Summary(w http.ResponseWriter, req *http.Request) {
	f, _, branch_id, ok := stats_scope(w, req)
	if !ok {
		return
	}
	r, err := db.Stats_summary(f)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusOK, struct {
		From      time.Time `json:"from"`
		To        time.Time `json:"to"`
		Branch_id *int      `json:"branch_id"`
		db.Stats_row
	}{f.From, f.To, branch_id, r})
}

// metric names: the contract's enum values, and their snake_case form.
var metrics = map[string]string{
	"issued": "issued", "served": "served", "missed": "missed",
	"avgWaitSec": "avg_wait_sec", "avg_wait_sec": "avg_wait_sec",
	"avgServiceSec": "avg_service_sec", "avg_service_sec": "avg_service_sec",
}

// Timeseries answers one metric per hour or day of the period (branch
// time zone), empty buckets included.
// GET /stats/timeseries?from=&to=&metric=&interval=hour|day&branch_id=&service_id=
func (v *Stats_view) Timeseries(w http.ResponseWriter, req *http.Request) {
	q := req.URL.Query()
	metric := metrics[q.Get("metric")]
	interval := q.Get("interval")
	var errs []error
	if metric == "" {
		errs = append(errs, serializers.Field_error("metric", "not_in_options", "issued, served, missed, avgWaitSec or avgServiceSec"))
	}
	if interval != "hour" && interval != "day" {
		errs = append(errs, serializers.Field_error("interval", "not_in_options", "hour or day"))
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	f, tz, _, ok := stats_scope(w, req)
	if !ok {
		return
	}
	if interval == "hour" && f.To.Sub(f.From) > 31*24*time.Hour {
		invalid_field(w, "interval", "range_too_large", "hourly series cover at most 31 days")
		return
	}
	points, err := db.Stats_series(f, metric, interval, tz)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusOK, map[string]any{"metric": q.Get("metric"), "interval": interval, "points": points})
}

// Breakdown answers the figures grouped by branch, service, counter, agent
// (bank_admin+) or hour of day.
// GET /stats/breakdown?from=&to=&by=&branch_id=
func (v *Stats_view) Breakdown(w http.ResponseWriter, req *http.Request) {
	by := req.URL.Query().Get("by")
	group := map[string]string{"branch": "branch", "service": "service", "counter": "counter", "agent": "agent",
		"hourOfDay": "hour_of_day", "hour_of_day": "hour_of_day"}[by]
	if group == "" {
		invalid_field(w, "by", "not_in_options", "branch, service, counter, agent or hourOfDay")
		return
	}
	if group == "agent" && !auth.At_least(current_user(req).Role, auth.Role_bank_admin) {
		forbidden(w, "per-agent figures are for bank admins")
		return
	}
	f, tz, _, ok := stats_scope(w, req)
	if !ok {
		return
	}
	rows, err := db.Stats_breakdown(f, group, tz)
	if err != nil {
		internal_error(w, err)
		return
	}
	// contract StatsBreakdownRow: these figures only
	type row struct {
		Key             string `json:"key"`
		Label           string `json:"label"`
		Issued          int    `json:"issued"`
		Served          int    `json:"served"`
		Missed          int    `json:"missed"`
		Avg_wait_sec    *int   `json:"avg_wait_sec"`
		Avg_service_sec *int   `json:"avg_service_sec"`
	}
	items := make([]row, len(rows))
	for i, r := range rows {
		items[i] = row{r.Key, r.Label, r.Issued, r.Served, r.Missed, r.Avg_wait_sec, r.Avg_service_sec}
	}
	write_json(w, http.StatusOK, map[string]any{"by": by, "items": items})
}

// Export sends the period's tickets as Excel (default) or CSV. The agent
// column is only there for bank admins and above.
// GET /stats/export?from=&to=&branch_id=&format=xlsx|csv
func (v *Stats_view) Export(w http.ResponseWriter, req *http.Request) {
	format := req.URL.Query().Get("format")
	if format == "" {
		format = "xlsx"
	}
	if !slices.Contains([]string{"xlsx", "csv"}, format) {
		invalid_field(w, "format", "not_in_options", "xlsx or csv")
		return
	}
	f, tz, _, ok := stats_scope(w, req)
	if !ok {
		return
	}
	list, err := db.Stats_export(f)
	if err != nil {
		internal_error(w, err)
		return
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		loc = time.UTC
	}
	with_agent := auth.At_least(current_user(req).Role, auth.Role_bank_admin)
	header := []xlsx.Cell{"branch", "number", "service", "status", "issued_at", "called_at", "serving_at", "finished_at",
		"wait_sec", "service_sec", "counter", "recalls", "misses", "transferred_from", "cancel_reason", "lang"}
	if with_agent {
		header = append(header, "agent")
	}
	rows := [][]xlsx.Cell{header}
	at := func(t *time.Time) string {
		if t == nil {
			return ""
		}
		return t.In(loc).Format("2006-01-02 15:04:05")
	}
	secs := func(a, b *time.Time) xlsx.Cell {
		if a == nil || b == nil {
			return ""
		}
		return int(b.Sub(*a).Seconds())
	}
	for _, r := range list {
		start := r.Called_at
		if r.Serving_at != nil {
			start = r.Serving_at
		}
		issued := r.Issued_at
		var service_sec xlsx.Cell = ""
		if r.Status == db.Ticket_done {
			service_sec = secs(start, r.Finished_at)
		}
		row := []xlsx.Cell{r.Branch, r.Number, r.Service, r.Status, at(&issued), at(r.Called_at), at(r.Serving_at),
			at(r.Finished_at), secs(&issued, r.Called_at), service_sec, r.Counter, r.Recalls, r.Misses,
			r.Transferred_from, r.Cancel_reason, r.Lang}
		if with_agent {
			row = append(row, r.Agent)
		}
		rows = append(rows, row)
	}
	name := fmt.Sprintf("tickets-%s-%s", f.From.In(loc).Format("20060102"), f.To.In(loc).Format("20060102"))
	if format == "csv" {
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="`+name+`.csv"`)
		cw := csv.NewWriter(w)
		for _, row := range rows {
			rec := make([]string, len(row))
			for i, c := range row {
				rec[i] = fmt.Sprint(c)
			}
			cw.Write(rec)
		}
		cw.Flush()
		return
	}
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`.xlsx"`)
	if err := xlsx.Write(w, "tickets", rows); err != nil {
		internal_error(w, err)
	}
}

// List answers the audit log, newest first: a page of limit entries and
// next_cursor (null on the last page). Branch managers see their
// branches' entries; bank admins and above also the bank-wide ones.
// GET /audit?from=&to=&branch_id=&user_id=&action=&limit=&cursor=  (branch_manager+)
func (v *Audit_view) List(w http.ResponseWriter, req *http.Request) {
	q := req.URL.Query()
	f := db.Audit_filter{From: time.Unix(0, 0), To: time.Now().Add(time.Hour), Action: q.Get("action")}
	var errs []error
	for name, dst := range map[string]*time.Time{"from": &f.From, "to": &f.To} {
		if v := q.Get(name); v != "" {
			t, err := time.Parse(time.RFC3339, v)
			if err != nil {
				errs = append(errs, serializers.Field_error(name, "invalid_format", "must be RFC 3339"))
			}
			*dst = t
		}
	}
	if c := q.Get("cursor"); c != "" {
		n, err := strconv.ParseInt(c, 10, 64)
		if err != nil || n < 1 {
			errs = append(errs, serializers.Field_error("cursor", "invalid_value", "use next_cursor of the previous page"))
		}
		f.Before_id = n
	}
	if err := serializers.Join(errs...); err != nil {
		invalid(w, err)
		return
	}
	var ok bool
	if f.User_id, ok = query_int(w, req, "user_id"); !ok {
		return
	}
	if f.Limit, ok = query_int(w, req, "limit"); !ok {
		return
	}
	if f.Limit == 0 {
		f.Limit = 100
	}
	if f.Limit > 500 {
		invalid_field(w, "limit", "out_of_range", "1-500")
		return
	}
	u := current_user(req)
	branch_id, ok := query_int(w, req, "branch_id")
	if !ok {
		return
	}
	f.With_bank = auth.At_least(u.Role, auth.Role_bank_admin)
	if branch_id != 0 {
		if _, ok := load_branch(w, u, branch_id); !ok {
			return
		}
		f.Branch_ids, f.With_bank = []int{branch_id}, false
	} else if !f.With_bank {
		list, err := accessible_branches(u)
		if err != nil {
			internal_error(w, err)
			return
		}
		f.Branch_ids = []int{-1} // none matches when the list is empty
		for _, b := range list {
			f.Branch_ids = append(f.Branch_ids, b.ID)
		}
	}
	limit := f.Limit
	f.Limit++
	entries, err := db.Audit.List(f)
	if err != nil {
		internal_error(w, err)
		return
	}
	var next *string
	if len(entries) > limit {
		entries = entries[:limit]
		c := strconv.FormatInt(entries[limit-1].ID, 10)
		next = &c
	}
	if entries == nil {
		entries = []db.Audit_entry{}
	}
	write_json(w, http.StatusOK, map[string]any{"items": entries, "next_cursor": next})
}
