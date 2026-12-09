// Package db holds the PostgreSQL connection, the schema (schema.go), and
// one table type per table (User_table, Ticket_table...) whose methods read
// and write it.
package db

import (
	"database/sql"
	"errors"
	"log"

	"github.com/lib/pq"

	"ticket/internal/shared"
)

// default_dsn is used when DATABASE_URL isn't set, e.g. running outside the container.
const default_dsn = "postgres://jiro:jiro@localhost:5432/tickets?sslmode=disable"

// PG is the shared connection pool, opened by Setup.
var PG *sql.DB

// DSN is the connection string Setup used. The events listener needs it to
// open its own LISTEN connection.
var DSN string

// Notify_channel is the Postgres channel the triggers notify on. The
// payload is the event name: the table that changed.
const Notify_channel = "changes"

// Setup connects to PostgreSQL, upgrades an older schema, makes sure the
// schema exists and that there is at least one branch. It exits the
// program if the database can't be reached.
func Setup() {
	dsn := shared.Env("DATABASE_URL", default_dsn)
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		log.Fatal(err)
	}
	if err := db.Ping(); err != nil {
		log.Fatal(err)
	}
	if _, err := db.Exec(upgrade); err != nil {
		log.Fatal("schema upgrade: ", err)
	}
	if _, err := db.Exec(schema); err != nil {
		log.Fatal("schema: ", err)
	}
	// The first branch: its time zone comes from the system.
	if _, err := db.Exec(`
		INSERT INTO branches (code, name, timezone)
		SELECT 'main', '{"fr": "Agence principale", "en": "Main branch", "ar": "الوكالة الرئيسية"}', $1
		WHERE NOT EXISTS (SELECT 1 FROM branches)`, shared.Timezone()); err != nil {
		log.Fatal(err)
	}
	PG = db
	DSN = dsn
}

// scanner is a *sql.Row or *sql.Rows.
type scanner interface{ Scan(dest ...any) error }

// querier is PG or a transaction.
type querier interface {
	Query(query string, args ...any) (*sql.Rows, error)
	QueryRow(query string, args ...any) *sql.Row
	Exec(query string, args ...any) (sql.Result, error)
}

// query_list runs query and scans every row with scan.
func query_list[T any](scan func(scanner) (T, error), query string, args ...any) ([]T, error) {
	return query_list_on(PG, scan, query, args...)
}

func query_list_on[T any](q querier, scan func(scanner) (T, error), query string, args ...any) ([]T, error) {
	rows, err := q.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []T{}
	for rows.Next() {
		v, err := scan(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, v)
	}
	return list, rows.Err()
}

// one returns nil, nil when the row doesn't exist.
func one[T any](v T, err error) (*T, error) {
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &v, nil
}

// scan_int reads one int column.
func scan_int(row scanner) (int, error) {
	var n int
	err := row.Scan(&n)
	return n, err
}

// Is_unique_violation reports whether err is a unique constraint violation.
func Is_unique_violation(err error) bool {
	var pq_err *pq.Error
	return errors.As(err, &pq_err) && pq_err.Code == "23505"
}

// Is_foreign_key_violation reports whether err is a foreign key violation.
func Is_foreign_key_violation(err error) bool {
	var pq_err *pq.Error
	return errors.As(err, &pq_err) && pq_err.Code == "23503"
}

// Ints converts ids for an INT[] / BIGINT[] parameter.
func Ints(ids []int) pq.Int64Array {
	out := make(pq.Int64Array, len(ids))
	for i, id := range ids {
		out[i] = int64(id)
	}
	return out
}

// from_ints converts a scanned array.
func from_ints(a pq.Int64Array) []int {
	out := make([]int, len(a))
	for i, v := range a {
		out[i] = int(v)
	}
	return out
}
