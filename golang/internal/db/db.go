// Package db holds the PostgreSQL connection, the schema, and one table type
// per table (UserTable, TicketTable...) whose methods read and write it.
package db

import (
	"database/sql"
	"errors"
	"log"

	"github.com/lib/pq"

	"ticket/internal/shared"
)

// defaultDSN is used when DATABASE_URL isn't set, e.g. running outside the container.
const defaultDSN = "postgres://jiro:jiro@localhost:5432/tickets?sslmode=disable"

// PG is the shared connection pool, opened by Setup.
var PG *sql.DB

// DSN is the connection string Setup used. The events listener needs it to
// open its own LISTEN connection.
var DSN string

// NotifyChannel is the Postgres channel the triggers below notify on. The
// payload is the event name: the name of the table that changed.
const NotifyChannel = "changes"

// Triggers are row level: a statement that changes no row sends nothing, so
// a client re-reading /live never wakes the others for nothing. Postgres
// merges identical notifications of one transaction into one.
const schema = `
CREATE TABLE IF NOT EXISTS users (
	id            SERIAL PRIMARY KEY,
	username      TEXT NOT NULL UNIQUE,
	password_hash TEXT NOT NULL,
	role          TEXT NOT NULL CHECK (role IN ('admin', 'guichet')),
	active        BOOLEAN NOT NULL DEFAULT TRUE,
	created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
	token_hash TEXT PRIMARY KEY,
	user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	expires_at TIMESTAMPTZ NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS services (
	id         SERIAL PRIMARY KEY,
	prefix     TEXT NOT NULL,
	label      TEXT NOT NULL,
	active     BOOLEAN NOT NULL DEFAULT TRUE,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tickets (
	id          BIGSERIAL PRIMARY KEY,
	service_id  INT NOT NULL REFERENCES services(id),
	number      INT NOT NULL,
	issued_on   DATE NOT NULL DEFAULT current_date,
	status      TEXT NOT NULL DEFAULT 'waiting'
	            CHECK (status IN ('waiting', 'called', 'served', 'skipped')),
	counter     INT,
	created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
	called_at   TIMESTAMPTZ,
	finished_at TIMESTAMPTZ,
	UNIQUE (service_id, issued_on, number)
);
CREATE INDEX IF NOT EXISTS tickets_queue_idx ON tickets (service_id, issued_on, status, id);
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS recall_count INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS ads (
	id         SERIAL PRIMARY KEY,
	title      TEXT NOT NULL,
	file_name  TEXT NOT NULL,
	position   INT NOT NULL DEFAULT 0,
	active     BOOLEAN NOT NULL DEFAULT TRUE,
	start_at   TIMESTAMPTZ,
	end_at     TIMESTAMPTZ,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS displays (
	id           SERIAL PRIMARY KEY,
	key          TEXT NOT NULL UNIQUE,
	name         TEXT NOT NULL,
	location     TEXT NOT NULL DEFAULT '',
	app_version  TEXT NOT NULL DEFAULT '',
	is_new       BOOLEAN NOT NULL DEFAULT TRUE,
	last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
	created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS display_commands (
	id         BIGSERIAL PRIMARY KEY,
	display_id INT NOT NULL REFERENCES displays(id) ON DELETE CASCADE,
	command    TEXT NOT NULL,
	args       JSONB NOT NULL DEFAULT '{}',
	issued_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION notify_change() RETURNS trigger AS $$
BEGIN
	PERFORM pg_notify('` + NotifyChannel + `', TG_TABLE_NAME);
	RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER tickets_notify AFTER INSERT OR UPDATE OR DELETE ON tickets
	FOR EACH ROW EXECUTE FUNCTION notify_change();
CREATE OR REPLACE TRIGGER ads_notify AFTER INSERT OR UPDATE OR DELETE ON ads
	FOR EACH ROW EXECUTE FUNCTION notify_change();
CREATE OR REPLACE TRIGGER services_notify AFTER INSERT OR UPDATE OR DELETE ON services
	FOR EACH ROW EXECUTE FUNCTION notify_change();
CREATE OR REPLACE TRIGGER users_notify AFTER INSERT OR UPDATE OR DELETE ON users
	FOR EACH ROW EXECUTE FUNCTION notify_change();

-- A display's /live read only moves last_seen_at: that must not wake every
-- client, or each read would cause another one.
CREATE OR REPLACE TRIGGER displays_notify AFTER INSERT OR DELETE ON displays
	FOR EACH ROW EXECUTE FUNCTION notify_change();
CREATE OR REPLACE TRIGGER displays_notify_update AFTER UPDATE ON displays
	FOR EACH ROW WHEN (
		OLD.name IS DISTINCT FROM NEW.name OR
		OLD.location IS DISTINCT FROM NEW.location OR
		OLD.app_version IS DISTINCT FROM NEW.app_version OR
		OLD.is_new IS DISTINCT FROM NEW.is_new
	) EXECUTE FUNCTION notify_change();

-- Delivered commands are deleted; only a new one is news.
CREATE OR REPLACE TRIGGER display_commands_notify AFTER INSERT ON display_commands
	FOR EACH ROW EXECUTE FUNCTION notify_change();
`

// CreateTablesIfNotExist creates the schema on first run. It is safe to run
// on every start.
func CreateTablesIfNotExist(db *sql.DB) error {
	_, err := db.Exec(schema)
	return err
}

// Setup connects to PostgreSQL and makes sure the schema exists.
// It exits the program if the database can't be reached.
func Setup() {
	dsn := shared.Env("DATABASE_URL", defaultDSN)
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		log.Fatal(err)
	}
	if err := db.Ping(); err != nil {
		log.Fatal(err)
	}
	if err := CreateTablesIfNotExist(db); err != nil {
		log.Fatal(err)
	}

	PG = db
	DSN = dsn
}

// scanner is a *sql.Row or *sql.Rows.
type scanner interface{ Scan(dest ...any) error }

// queryList runs query and scans every row with scan.
func queryList[T any](scan func(scanner) (T, error), query string, args ...any) ([]T, error) {
	rows, err := PG.Query(query, args...)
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

// IsUniqueViolation reports whether err is a unique constraint violation.
func IsUniqueViolation(err error) bool {
	var pqErr *pq.Error
	return errors.As(err, &pqErr) && pqErr.Code == "23505"
}
