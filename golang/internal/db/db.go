// Package db holds the PostgreSQL connection, the schema, and one table type
// per table (User_table, Ticket_table...) whose methods read and write it.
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

// Notify_channel is the Postgres channel the triggers below notify on. The
// payload is the event name: the name of the table that changed.
const Notify_channel = "changes"

// Triggers are row level: a statement that changes no row sends nothing, so
// a client re-reading /live never wakes the others for nothing. Postgres
// merges identical notifications of one transaction into one. A trigger may
// pass the event name (child tables notify as their parent).
//
// NULL is only used where a value doesn't exist: a time that hasn't come
// yet (called_at of a waiting ticket), an open bound (a playlist item with
// no end date), or nobody (a closed counter has no agent).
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

-- One server per branch: one row, id 1 (seeded by Setup).
CREATE TABLE IF NOT EXISTS branches (
	id       SERIAL PRIMARY KEY,
	code     TEXT NOT NULL UNIQUE,
	name     JSONB NOT NULL,
	timezone TEXT NOT NULL,
	active   BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS assets (
	id         SERIAL PRIMARY KEY,
	kind       TEXT NOT NULL CHECK (kind IN ('logo', 'logoMono', 'ticketLogo', 'icon', 'background', 'font', 'voicePack')),
	name       TEXT NOT NULL,
	mime_type  TEXT NOT NULL,
	size_bytes BIGINT NOT NULL,
	sha256     TEXT NOT NULL,
	language   TEXT NOT NULL DEFAULT '' CHECK (language IN ('', 'fr', 'en', 'ar')),
	file_name  TEXT NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS services (
	id         SERIAL PRIMARY KEY,
	prefix     TEXT NOT NULL,
	label      TEXT NOT NULL,
	active     BOOLEAN NOT NULL DEFAULT TRUE,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE services ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0;
ALTER TABLE services ADD COLUMN IF NOT EXISTS color TEXT NOT NULL DEFAULT '#0B3D91';
ALTER TABLE services ADD COLUMN IF NOT EXISTS icon_asset_id INT REFERENCES assets(id);
CREATE UNIQUE INDEX IF NOT EXISTS services_active_prefix ON services (prefix) WHERE active;

CREATE TABLE IF NOT EXISTS priority_categories (
	id         SERIAL PRIMARY KEY,
	name       JSONB NOT NULL,
	weight     INT NOT NULL CHECK (weight BETWEEN 1 AND 10),
	active     BOOLEAN NOT NULL DEFAULT TRUE,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Category 1 is the normal (no priority) one every ticket gets by default.
INSERT INTO priority_categories (id, name, weight)
	VALUES (1, '{"fr": "Normal", "en": "Normal", "ar": "عادي"}', 1) ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('priority_categories', 'id'), (SELECT max(id) FROM priority_categories));

CREATE TABLE IF NOT EXISTS counters (
	id            SERIAL PRIMARY KEY,
	number        INT NOT NULL UNIQUE CHECK (number BETWEEN 1 AND 999),
	name          JSONB NOT NULL,
	status        TEXT NOT NULL DEFAULT 'closed' CHECK (status IN ('closed', 'open', 'paused')),
	agent_user_id INT REFERENCES users(id),
	active        BOOLEAN NOT NULL DEFAULT TRUE,
	created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Services a counter serves, position = preference order.
CREATE TABLE IF NOT EXISTS counter_services (
	counter_id INT NOT NULL REFERENCES counters(id) ON DELETE CASCADE,
	service_id INT NOT NULL REFERENCES services(id),
	position   INT NOT NULL,
	PRIMARY KEY (counter_id, service_id)
);

CREATE TABLE IF NOT EXISTS tickets (
	id          BIGSERIAL PRIMARY KEY,
	service_id  INT NOT NULL REFERENCES services(id),
	number      INT NOT NULL,
	issued_on   DATE NOT NULL DEFAULT current_date,
	status      TEXT NOT NULL DEFAULT 'waiting'
	            CHECK (status IN ('waiting', 'called', 'served', 'skipped')),
	created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
	called_at   TIMESTAMPTZ,
	finished_at TIMESTAMPTZ,
	UNIQUE (service_id, issued_on, number)
);
CREATE INDEX IF NOT EXISTS tickets_queue_idx ON tickets (service_id, issued_on, status, id);
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS recall_count INT NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS counter_id INT REFERENCES counters(id);
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS priority_category_id INT NOT NULL DEFAULT 1 REFERENCES priority_categories(id);
-- Upgrade: tickets used to keep a bare counter number. Each number becomes
-- a counter (serving every service) and the tickets point to it.
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'tickets' AND column_name = 'counter') THEN
		INSERT INTO counters (number, name)
			SELECT DISTINCT counter, jsonb_build_object('fr', 'Guichet ' || counter, 'en', 'Counter ' || counter, 'ar', 'الشباك ' || counter)
			FROM tickets WHERE counter IS NOT NULL
			ON CONFLICT (number) DO NOTHING;
		INSERT INTO counter_services (counter_id, service_id, position)
			SELECT c.id, s.id, row_number() OVER (PARTITION BY c.id ORDER BY s.id) - 1
			FROM counters c CROSS JOIN services s
			WHERE c.number IN (SELECT counter FROM tickets) AND s.active
			ON CONFLICT DO NOTHING;
		UPDATE tickets t SET counter_id = c.id FROM counters c WHERE c.number = t.counter;
		ALTER TABLE tickets DROP COLUMN counter;
	END IF;
END $$;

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
-- Filled from the file on upload; rows from before are filled by media.Setup.
ALTER TABLE ads ADD COLUMN IF NOT EXISTS mime_type TEXT NOT NULL DEFAULT 'video/mp4';
ALTER TABLE ads ADD COLUMN IF NOT EXISTS size_bytes BIGINT NOT NULL DEFAULT 0;
ALTER TABLE ads ADD COLUMN IF NOT EXISTS sha256 TEXT NOT NULL DEFAULT '';
ALTER TABLE ads ADD COLUMN IF NOT EXISTS duration_sec INT NOT NULL DEFAULT 0;
ALTER TABLE ads ADD COLUMN IF NOT EXISTS width INT NOT NULL DEFAULT 0;
ALTER TABLE ads ADD COLUMN IF NOT EXISTS height INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS playlists (
	id         SERIAL PRIMARY KEY,
	name       TEXT NOT NULL,
	updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
	created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Playlist 1 is the default: new displays get it, new ads are added to it.
INSERT INTO playlists (id, name) VALUES (1, 'default') ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('playlists', 'id'), (SELECT max(id) FROM playlists));

-- Created once; ads from before playlists existed join the default one then.
DO $$
BEGIN
	IF to_regclass('playlist_items') IS NULL THEN
		CREATE TABLE playlist_items (
			id           SERIAL PRIMARY KEY,
			playlist_id  INT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
			ad_id        INT NOT NULL REFERENCES ads(id) ON DELETE CASCADE,
			position     INT NOT NULL,
			duration_sec INT NOT NULL CHECK (duration_sec >= 0), -- 0 = the whole video
			weight       INT NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 10),
			days_of_week INT[] NOT NULL DEFAULT '{}',              -- empty = every day, 0 = Sunday
			start_date   DATE,                                     -- NULL = no bound
			end_date     DATE,
			start_time   TIME,
			end_time     TIME
		);
		INSERT INTO playlist_items (playlist_id, ad_id, position, duration_sec)
			SELECT 1, id, row_number() OVER (ORDER BY position, id) - 1, 0 FROM ads;
	END IF;
END $$;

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
ALTER TABLE displays ADD COLUMN IF NOT EXISTS playlist_id INT NOT NULL DEFAULT 1 REFERENCES playlists(id);
ALTER TABLE displays ADD COLUMN IF NOT EXISTS layout_overrides JSONB NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS display_commands (
	id         BIGSERIAL PRIMARY KEY,
	display_id INT NOT NULL REFERENCES displays(id) ON DELETE CASCADE,
	command    TEXT NOT NULL,
	args       JSONB NOT NULL DEFAULT '{}',
	issued_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Values set by the admin; a key without a row has its catalog default.
-- service_id 0 = the whole branch, otherwise an override for one service.
CREATE TABLE IF NOT EXISTS settings (
	key        TEXT NOT NULL,
	service_id INT NOT NULL DEFAULT 0,
	value      JSONB NOT NULL,
	updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
	PRIMARY KEY (key, service_id)
);

-- UI texts set by the admin; a missing language has its catalog default.
CREATE TABLE IF NOT EXISTS texts (
	key        TEXT NOT NULL,
	lang       TEXT NOT NULL CHECK (lang IN ('fr', 'en', 'ar')),
	value      TEXT NOT NULL,
	updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
	PRIMARY KEY (key, lang)
);

CREATE OR REPLACE FUNCTION notify_change() RETURNS trigger AS $$
BEGIN
	PERFORM pg_notify('` + Notify_channel + `', COALESCE(TG_ARGV[0], TG_TABLE_NAME));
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
CREATE OR REPLACE TRIGGER branches_notify AFTER INSERT OR UPDATE OR DELETE ON branches
	FOR EACH ROW EXECUTE FUNCTION notify_change();
CREATE OR REPLACE TRIGGER assets_notify AFTER INSERT OR UPDATE OR DELETE ON assets
	FOR EACH ROW EXECUTE FUNCTION notify_change();
CREATE OR REPLACE TRIGGER priority_categories_notify AFTER INSERT OR UPDATE OR DELETE ON priority_categories
	FOR EACH ROW EXECUTE FUNCTION notify_change();
CREATE OR REPLACE TRIGGER counters_notify AFTER INSERT OR UPDATE OR DELETE ON counters
	FOR EACH ROW EXECUTE FUNCTION notify_change();
CREATE OR REPLACE TRIGGER counter_services_notify AFTER INSERT OR UPDATE OR DELETE ON counter_services
	FOR EACH ROW EXECUTE FUNCTION notify_change('counters');
CREATE OR REPLACE TRIGGER playlists_notify AFTER INSERT OR UPDATE OR DELETE ON playlists
	FOR EACH ROW EXECUTE FUNCTION notify_change();
CREATE OR REPLACE TRIGGER playlist_items_notify AFTER INSERT OR UPDATE OR DELETE ON playlist_items
	FOR EACH ROW EXECUTE FUNCTION notify_change('playlists');
CREATE OR REPLACE TRIGGER settings_notify AFTER INSERT OR UPDATE OR DELETE ON settings
	FOR EACH ROW EXECUTE FUNCTION notify_change();
CREATE OR REPLACE TRIGGER texts_notify AFTER INSERT OR UPDATE OR DELETE ON texts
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
		OLD.is_new IS DISTINCT FROM NEW.is_new OR
		OLD.playlist_id IS DISTINCT FROM NEW.playlist_id OR
		OLD.layout_overrides IS DISTINCT FROM NEW.layout_overrides
	) EXECUTE FUNCTION notify_change();

-- Delivered commands are deleted; only a new one is news.
CREATE OR REPLACE TRIGGER display_commands_notify AFTER INSERT ON display_commands
	FOR EACH ROW EXECUTE FUNCTION notify_change();
`

// Create_tables_if_not_exist creates the schema on first run. It is safe to run
// on every start.
func Create_tables_if_not_exist(db *sql.DB) error {
	_, err := db.Exec(schema)
	return err
}

// Setup connects to PostgreSQL and makes sure the schema exists.
// It exits the program if the database can't be reached.
func Setup() {
	dsn := shared.Env("DATABASE_URL", default_dsn)
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		log.Fatal(err)
	}
	if err := db.Ping(); err != nil {
		log.Fatal(err)
	}
	if err := Create_tables_if_not_exist(db); err != nil {
		log.Fatal(err)
	}
	// The branch is seeded here: its time zone comes from the system.
	if _, err := db.Exec(`
		INSERT INTO branches (id, code, name, timezone)
		VALUES (1, 'main', '{"fr": "Agence principale", "en": "Main branch", "ar": "الوكالة الرئيسية"}', $1)
		ON CONFLICT (id) DO NOTHING`, shared.Timezone()); err != nil {
		log.Fatal(err)
	}

	PG = db
	DSN = dsn
}

// scanner is a *sql.Row or *sql.Rows.
type scanner interface{ Scan(dest ...any) error }

// query_list runs query and scans every row with scan.
func query_list[T any](scan func(scanner) (T, error), query string, args ...any) ([]T, error) {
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

// Is_unique_violation reports whether err is a unique constraint violation.
func Is_unique_violation(err error) bool {
	var pq_err *pq.Error
	return errors.As(err, &pq_err) && pq_err.Code == "23505"
}
