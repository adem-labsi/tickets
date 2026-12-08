// Package db holds the PostgreSQL connection and schema.
package db

import (
	"database/sql"
	"log"
	"os"

	_ "github.com/lib/pq"
)

// defaultDSN is used when DATABASE_URL isn't set, e.g. running outside the container.
const defaultDSN = "postgres://jiro:jiro@localhost:5432/tickets?sslmode=disable"

// PG is the shared connection pool, opened by Setup.
var PG *sql.DB

// DSN is the connection string Setup used. The events listener needs it to
// open its own LISTEN connection.
var DSN string

// NotifyChannel is the Postgres channel the triggers below notify on. The
// payload is the name of the table that changed.
const NotifyChannel = "changes"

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

CREATE OR REPLACE FUNCTION notify_change() RETURNS trigger AS $$
BEGIN
	PERFORM pg_notify('` + NotifyChannel + `', TG_TABLE_NAME);
	RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER tickets_notify AFTER INSERT OR UPDATE OR DELETE ON tickets
	FOR EACH STATEMENT EXECUTE FUNCTION notify_change();
CREATE OR REPLACE TRIGGER ads_notify AFTER INSERT OR UPDATE OR DELETE ON ads
	FOR EACH STATEMENT EXECUTE FUNCTION notify_change();
CREATE OR REPLACE TRIGGER services_notify AFTER INSERT OR UPDATE OR DELETE ON services
	FOR EACH STATEMENT EXECUTE FUNCTION notify_change();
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
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		dsn = defaultDSN
	}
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
