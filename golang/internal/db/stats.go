package db

import (
	"fmt"
	"time"
)

// Stats_filter selects the tickets statistics are computed on: issued in
// [From, To) in the branches (empty = all).
type Stats_filter struct {
	From, To   time.Time
	Branch_ids []int
	Service_id int // 0 = any
	Counter_id int // 0 = any
}

// Stats_row holds the figures of a group of tickets. Times are NULL when
// no ticket gives them.
type Stats_row struct {
	Issued          int  `json:"issued"`
	Served          int  `json:"served"`
	Missed          int  `json:"missed"`
	Cancelled       int  `json:"cancelled"`
	Transferred     int  `json:"transferred"`
	Avg_wait_sec    *int `json:"avg_wait_sec"`
	P90_wait_sec    *int `json:"p90_wait_sec"`
	Max_wait_sec    *int `json:"max_wait_sec"`
	Avg_service_sec *int `json:"avg_service_sec"`
}

// Wait = issue to first call; service = call (or start) to done.
const stats_figures = `
	count(*),
	count(*) FILTER (WHERE t.status = 'done'),
	count(*) FILTER (WHERE t.status = 'missed'),
	count(*) FILTER (WHERE t.status = 'cancelled'),
	count(*) FILTER (WHERE t.transferred_from_service_id IS NOT NULL),
	avg(extract(epoch FROM t.first_called_at - t.issued_at))::int,
	(percentile_cont(0.9) WITHIN GROUP (ORDER BY extract(epoch FROM t.first_called_at - t.issued_at)))::int,
	max(extract(epoch FROM t.first_called_at - t.issued_at))::int,
	(avg(extract(epoch FROM t.finished_at - COALESCE(t.serving_at, t.called_at))) FILTER (WHERE t.status = 'done'))::int`

const stats_where = `
	WHERE t.issued_at >= $1 AND t.issued_at < $2
	  AND (cardinality($3::int[]) = 0 OR t.branch_id = ANY($3))
	  AND ($4 = 0 OR t.service_id = $4) AND ($5 = 0 OR t.counter_id = $5)`

func (f Stats_filter) args() []any {
	return []any{f.From, f.To, Ints(f.Branch_ids), f.Service_id, f.Counter_id}
}

func scan_stats(row scanner, extra ...any) (Stats_row, error) {
	var r Stats_row
	dest := append(extra, &r.Issued, &r.Served, &r.Missed, &r.Cancelled, &r.Transferred,
		&r.Avg_wait_sec, &r.P90_wait_sec, &r.Max_wait_sec, &r.Avg_service_sec)
	err := row.Scan(dest...)
	return r, err
}

// Stats_summary returns the figures of every ticket the filter selects.
func Stats_summary(f Stats_filter) (Stats_row, error) {
	return scan_stats(PG.QueryRow(`SELECT `+stats_figures+` FROM tickets t `+stats_where, f.args()...))
}

// Stats_point is one bucket of a time series.
type Stats_point struct {
	T     time.Time `json:"t"`
	Value *float64  `json:"value"` // NULL when no ticket gives a value
}

// Stats_series returns one metric per hour or day (in timezone), with
// every bucket of the period, empty ones included.
func Stats_series(f Stats_filter, metric, interval, timezone string) ([]Stats_point, error) {
	expr := map[string]string{
		"issued":          `count(t.id)::float`,
		"served":          `(count(t.id) FILTER (WHERE t.status = 'done'))::float`,
		"missed":          `(count(t.id) FILTER (WHERE t.status = 'missed'))::float`,
		"avg_wait_sec":    `round(avg(extract(epoch FROM t.first_called_at - t.issued_at)))::float`,
		"avg_service_sec": `round((avg(extract(epoch FROM t.finished_at - COALESCE(t.serving_at, t.called_at))) FILTER (WHERE t.status = 'done')))::float`,
	}[metric]
	if expr == "" || (interval != "hour" && interval != "day") {
		return nil, fmt.Errorf("unknown metric or interval")
	}
	return query_list(func(row scanner) (Stats_point, error) {
		var p Stats_point
		err := row.Scan(&p.T, &p.Value)
		return p, err
	}, `
		WITH buckets AS (
			SELECT generate_series(date_trunc('`+interval+`', $1::timestamptz AT TIME ZONE $6),
			                       date_trunc('`+interval+`', ($2::timestamptz - interval '1 microsecond') AT TIME ZONE $6),
			                       interval '1 `+interval+`') AS b
		)
		SELECT b AT TIME ZONE $6, `+expr+` FROM buckets
		LEFT JOIN tickets t ON date_trunc('`+interval+`', t.issued_at AT TIME ZONE $6) = b
			AND t.issued_at >= $1 AND t.issued_at < $2
			AND (cardinality($3::int[]) = 0 OR t.branch_id = ANY($3))
			AND ($4 = 0 OR t.service_id = $4) AND ($5 = 0 OR t.counter_id = $5)
		GROUP BY b ORDER BY b`, append(f.args(), timezone)...)
}

// Stats_breakdown_row is the figures of one group.
type Stats_breakdown_row struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Stats_row
}

// Stats_breakdown groups the figures by branch, service, counter, agent or
// hour_of_day (in timezone).
func Stats_breakdown(f Stats_filter, by, timezone string) ([]Stats_breakdown_row, error) {
	group := map[string]struct{ key, label, join string }{
		"branch":      {`t.branch_id::text`, `b.code`, `JOIN branches b ON b.id = t.branch_id`},
		"service":     {`t.service_id::text`, `s.code`, `JOIN services s ON s.id = t.service_id`},
		"counter":     {`t.counter_id::text`, `c.number::text`, `JOIN counters c ON c.id = t.counter_id`},
		"agent":       {`t.agent_user_id::text`, `u.display_name`, `JOIN users u ON u.id = t.agent_user_id`},
		"hour_of_day": {`to_char(t.issued_at AT TIME ZONE $6, 'HH24')`, `to_char(t.issued_at AT TIME ZONE $6, 'HH24') || ':00'`, ``},
	}[by]
	if group.key == "" {
		return nil, fmt.Errorf("unknown breakdown %q", by)
	}
	return query_list(func(row scanner) (Stats_breakdown_row, error) {
		var r Stats_breakdown_row
		var err error
		r.Stats_row, err = scan_stats(row, &r.Key, &r.Label)
		return r, err
	}, `SELECT `+group.key+`, `+group.label+`, `+stats_figures+` FROM tickets t `+group.join+stats_where+`
		AND $6 = $6 GROUP BY 1, 2 ORDER BY 1`, append(f.args(), timezone)...)
}

// Export_row is one ticket of an export.
type Export_row struct {
	Branch, Number, Service, Status, Counter, Agent, Lang, Cancel_reason string
	Issued_at                                                            time.Time
	Called_at, Serving_at, Finished_at                                   *time.Time
	Recalls, Misses                                                      int
	Transferred_from                                                     string
}

// Stats_export returns the tickets the filter selects, in issue order.
func Stats_export(f Stats_filter) ([]Export_row, error) {
	return query_list(func(row scanner) (Export_row, error) {
		var r Export_row
		err := row.Scan(&r.Branch, &r.Number, &r.Service, &r.Status, &r.Counter, &r.Agent, &r.Lang, &r.Cancel_reason,
			&r.Issued_at, &r.Called_at, &r.Serving_at, &r.Finished_at, &r.Recalls, &r.Misses, &r.Transferred_from)
		return r, err
	}, `SELECT b.code, t.number, s.code, t.status, COALESCE(c.number::text, ''), COALESCE(u.display_name, ''),
		       t.issue_lang, t.cancel_reason, t.issued_at, t.first_called_at, t.serving_at, t.finished_at,
		       t.recall_count, t.miss_count, COALESCE(fs.code, '')
		FROM tickets t
		JOIN branches b ON b.id = t.branch_id
		JOIN services s ON s.id = t.service_id
		LEFT JOIN counters c ON c.id = t.counter_id
		LEFT JOIN users u ON u.id = t.agent_user_id
		LEFT JOIN services fs ON fs.id = t.transferred_from_service_id `+stats_where+`
		ORDER BY t.issued_at, t.id`, f.args()...)
}
