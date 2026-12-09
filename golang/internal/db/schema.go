package db

// schema creates every table on a new database and is a no-op on one that
// is up to date (it runs on every start).
//
// NULL is used only where a value doesn't exist: a time that hasn't come
// yet (called_at of a waiting ticket), nobody (a closed counter's agent),
// no choice made (a display without a playlist, a ticket without a
// priority category, a playlist item that always plays).
//
// Triggers are row level: a statement that changes no row sends nothing, so
// a client re-reading /live never wakes the others for nothing. Postgres
// merges identical notifications of one transaction into one. A trigger may
// pass the event name (child tables notify as their parent).
const schema = `
CREATE TABLE IF NOT EXISTS branches (
	id       SERIAL PRIMARY KEY,
	code     TEXT NOT NULL UNIQUE,
	name     JSONB NOT NULL,
	timezone TEXT NOT NULL,
	active   BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS users (
	id            SERIAL PRIMARY KEY,
	username      TEXT NOT NULL UNIQUE,
	display_name  TEXT NOT NULL,
	password_hash TEXT NOT NULL,
	role          TEXT NOT NULL CONSTRAINT users_role_check
	              CHECK (role IN ('superadmin', 'bank_admin', 'branch_manager', 'agent', 'viewer')),
	active        BOOLEAN NOT NULL DEFAULT TRUE,
	last_login_at TIMESTAMPTZ,
	created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Branches a user can access; none = all branches.
CREATE TABLE IF NOT EXISTS user_branches (
	user_id   INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	branch_id INT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
	PRIMARY KEY (user_id, branch_id)
);

CREATE TABLE IF NOT EXISTS sessions (
	token_hash TEXT PRIMARY KEY,
	user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	expires_at TIMESTAMPTZ NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS assets (
	id         SERIAL PRIMARY KEY,
	kind       TEXT NOT NULL CHECK (kind IN ('logo', 'logoMono', 'ticketLogo', 'icon', 'background', 'font', 'voicePack')),
	name       TEXT NOT NULL,
	mime_type  TEXT NOT NULL,
	size_bytes BIGINT NOT NULL,
	sha256     TEXT NOT NULL,
	language   TEXT NOT NULL DEFAULT '' CHECK (language IN ('', 'fr', 'en', 'ar')), -- voice packs only
	file_name  TEXT NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Bank-wide. A deleted service that has tickets is kept, hidden (deleted).
CREATE TABLE IF NOT EXISTS services (
	id            SERIAL PRIMARY KEY,
	code          TEXT NOT NULL,
	name          JSONB NOT NULL,
	active        BOOLEAN NOT NULL DEFAULT TRUE,
	sort_order    INT NOT NULL DEFAULT 0,
	color         TEXT NOT NULL DEFAULT '#0B3D91',
	icon_asset_id INT REFERENCES assets(id),
	deleted       BOOLEAN NOT NULL DEFAULT FALSE,
	created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS services_code ON services (code) WHERE NOT deleted;

CREATE TABLE IF NOT EXISTS priority_categories (
	id         SERIAL PRIMARY KEY,
	name       JSONB NOT NULL,
	weight     INT NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 10),
	active     BOOLEAN NOT NULL DEFAULT TRUE,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS counters (
	id            SERIAL PRIMARY KEY,
	branch_id     INT NOT NULL REFERENCES branches(id),
	number        INT NOT NULL CHECK (number BETWEEN 1 AND 999),
	name          JSONB NOT NULL,
	status        TEXT NOT NULL DEFAULT 'closed' CHECK (status IN ('closed', 'open', 'paused')),
	agent_user_id INT REFERENCES users(id) ON DELETE SET NULL,
	active        BOOLEAN NOT NULL DEFAULT TRUE,
	deleted       BOOLEAN NOT NULL DEFAULT FALSE,
	created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS counters_branch_number ON counters (branch_id, number) WHERE NOT deleted;

-- An agent's default counter.
ALTER TABLE users ADD COLUMN IF NOT EXISTS counter_id INT REFERENCES counters(id) ON DELETE SET NULL;

-- Services a counter serves, position = preference order.
CREATE TABLE IF NOT EXISTS counter_services (
	counter_id INT NOT NULL REFERENCES counters(id) ON DELETE CASCADE,
	service_id INT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
	position   INT NOT NULL,
	PRIMARY KEY (counter_id, service_id)
);

-- issued_on is the branch's local date. number is what is printed and
-- shown ("A045"); it stays the same after a transfer. queued_at orders the
-- waiting queue (moved by reinsert, move to end and transfers).
CREATE TABLE IF NOT EXISTS tickets (
	id                          BIGSERIAL PRIMARY KEY,
	branch_id                   INT NOT NULL REFERENCES branches(id),
	issue_service_id            INT NOT NULL REFERENCES services(id),
	service_id                  INT NOT NULL REFERENCES services(id),
	seq                         INT NOT NULL,
	number                      TEXT NOT NULL,
	issued_on                   DATE NOT NULL,
	priority_category_id        INT REFERENCES priority_categories(id) ON DELETE SET NULL,
	status                      TEXT NOT NULL DEFAULT 'waiting' CONSTRAINT tickets_status_check
	                            CHECK (status IN ('waiting', 'called', 'serving', 'done', 'missed', 'cancelled')),
	issued_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
	queued_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
	first_called_at             TIMESTAMPTZ,
	called_at                   TIMESTAMPTZ,
	serving_at                  TIMESTAMPTZ,
	finished_at                 TIMESTAMPTZ,
	counter_id                  INT REFERENCES counters(id) ON DELETE SET NULL,
	agent_user_id               INT REFERENCES users(id) ON DELETE SET NULL,
	recall_count                INT NOT NULL DEFAULT 0,
	miss_count                  INT NOT NULL DEFAULT 0,
	requeue_count               INT NOT NULL DEFAULT 0,
	grace_until                 TIMESTAMPTZ,
	transferred_from_service_id INT REFERENCES services(id),
	cancel_reason               TEXT NOT NULL DEFAULT '',
	auto_recall_left            INT NOT NULL DEFAULT 0,
	next_auto_recall_at         TIMESTAMPTZ,
	issue_lang                  TEXT NOT NULL DEFAULT '',
	CONSTRAINT tickets_number_unique UNIQUE (branch_id, issue_service_id, issued_on, seq)
);
CREATE INDEX IF NOT EXISTS tickets_day_idx ON tickets (branch_id, issued_on, status);
CREATE INDEX IF NOT EXISTS tickets_queue_order_idx ON tickets (service_id, status, queued_at);

CREATE TABLE IF NOT EXISTS ads (
	id           SERIAL PRIMARY KEY,
	branch_id    INT NOT NULL REFERENCES branches(id),
	title        TEXT NOT NULL,
	kind         TEXT NOT NULL CHECK (kind IN ('video', 'image')),
	file_name    TEXT NOT NULL,
	mime_type    TEXT NOT NULL,
	size_bytes   BIGINT NOT NULL,
	sha256       TEXT NOT NULL,
	duration_sec INT, -- videos only: images have no length
	width        INT NOT NULL,
	height       INT NOT NULL,
	created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS playlists (
	id         SERIAL PRIMARY KEY,
	branch_id  INT NOT NULL REFERENCES branches(id),
	name       TEXT NOT NULL,
	updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
	created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- duration_sec NULL = the whole video; schedule NULL = always.
CREATE TABLE IF NOT EXISTS playlist_items (
	id           SERIAL PRIMARY KEY,
	playlist_id  INT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
	ad_id        INT NOT NULL REFERENCES ads(id),
	position     INT NOT NULL,
	duration_sec INT CHECK (duration_sec >= 1),
	weight       INT NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 10),
	schedule     JSONB
);

CREATE TABLE IF NOT EXISTS displays (
	id               SERIAL PRIMARY KEY,
	branch_id        INT NOT NULL REFERENCES branches(id),
	key              TEXT NOT NULL UNIQUE,
	name             TEXT NOT NULL,
	location         TEXT NOT NULL DEFAULT '',
	app_version      TEXT NOT NULL DEFAULT '',
	is_new           BOOLEAN NOT NULL DEFAULT TRUE,
	playlist_id      INT REFERENCES playlists(id) ON DELETE SET NULL,
	layout_overrides JSONB NOT NULL DEFAULT '{}',
	last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
	created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS display_commands (
	id         BIGSERIAL PRIMARY KEY,
	display_id INT NOT NULL REFERENCES displays(id) ON DELETE CASCADE,
	command    TEXT NOT NULL,
	args       JSONB NOT NULL DEFAULT '{}',
	issued_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Values set by an admin; a key without a row has its parent scope's value
-- (service -> branch -> global -> catalog default). scope_id 0 = global.
CREATE TABLE IF NOT EXISTS settings (
	key        TEXT NOT NULL,
	scope      TEXT NOT NULL CHECK (scope IN ('global', 'branch', 'service')),
	scope_id   INT NOT NULL DEFAULT 0,
	value      JSONB NOT NULL,
	updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
	updated_by INT REFERENCES users(id) ON DELETE SET NULL,
	PRIMARY KEY (key, scope, scope_id)
);

-- Text overrides per language (branch -> global -> catalog default).
CREATE TABLE IF NOT EXISTS texts (
	key        TEXT NOT NULL,
	scope      TEXT NOT NULL CHECK (scope IN ('global', 'branch')),
	scope_id   INT NOT NULL DEFAULT 0,
	lang       TEXT NOT NULL CHECK (lang IN ('fr', 'en', 'ar')),
	value      TEXT NOT NULL,
	updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
	updated_by INT REFERENCES users(id) ON DELETE SET NULL,
	PRIMARY KEY (key, scope, scope_id, lang)
);

CREATE TABLE IF NOT EXISTS audit_log (
	id        BIGSERIAL PRIMARY KEY,
	at        TIMESTAMPTZ NOT NULL DEFAULT now(),
	user_id   INT REFERENCES users(id) ON DELETE SET NULL,
	username  TEXT NOT NULL,
	action    TEXT NOT NULL,
	entity    TEXT NOT NULL,
	entity_id INT,
	before    JSONB,
	after     JSONB,
	branch_id INT REFERENCES branches(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS audit_log_at_idx ON audit_log (at DESC);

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
CREATE OR REPLACE TRIGGER user_branches_notify AFTER INSERT OR UPDATE OR DELETE ON user_branches
	FOR EACH ROW EXECUTE FUNCTION notify_change('users');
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
		OLD.branch_id IS DISTINCT FROM NEW.branch_id OR
		OLD.playlist_id IS DISTINCT FROM NEW.playlist_id OR
		OLD.layout_overrides IS DISTINCT FROM NEW.layout_overrides
	) EXECUTE FUNCTION notify_change();

-- Delivered commands are deleted; only a new one is news.
CREATE OR REPLACE TRIGGER display_commands_notify AFTER INSERT ON display_commands
	FOR EACH ROW EXECUTE FUNCTION notify_change();
`

// upgrade turns a database made by an earlier version of the API into the
// current schema. Each step checks for the old shape first, so it does
// nothing on a new or up-to-date database.
const upgrade = `
DO $$
DECLARE
	has_table BOOLEAN;
BEGIN
	SELECT to_regclass('users') IS NOT NULL INTO has_table;
	IF NOT has_table THEN
		RETURN; -- new database: schema creates everything
	END IF;

	-- branches came with the counters; very old databases have none.
	CREATE TABLE IF NOT EXISTS branches (
		id SERIAL PRIMARY KEY, code TEXT NOT NULL UNIQUE, name JSONB NOT NULL,
		timezone TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE);
	INSERT INTO branches (code, name, timezone)
		SELECT 'main', '{"fr": "Agence principale", "en": "Main branch", "ar": "الوكالة الرئيسية"}', current_setting('TIMEZONE')
		WHERE NOT EXISTS (SELECT 1 FROM branches);

	-- Roles: admin -> superadmin (it could do everything), guichet -> agent.
	IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_role_check'
	           AND pg_get_constraintdef(oid) LIKE '%guichet%') THEN
		ALTER TABLE users DROP CONSTRAINT users_role_check;
		UPDATE users SET role = 'superadmin' WHERE role = 'admin';
		UPDATE users SET role = 'agent' WHERE role = 'guichet';
		ALTER TABLE users ADD CONSTRAINT users_role_check
			CHECK (role IN ('superadmin', 'bank_admin', 'branch_manager', 'agent', 'viewer'));
	END IF;
	IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'display_name') THEN
		ALTER TABLE users ADD COLUMN display_name TEXT;
		UPDATE users SET display_name = username;
		ALTER TABLE users ALTER COLUMN display_name SET NOT NULL;
		ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
	END IF;

	-- Services: prefix/label -> code/name {fr}.
	IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'services' AND column_name = 'prefix') THEN
		DROP INDEX IF EXISTS services_active_prefix;
		ALTER TABLE services RENAME COLUMN prefix TO code;
		ALTER TABLE services ADD COLUMN name JSONB;
		UPDATE services SET name = jsonb_build_object('fr', label);
		ALTER TABLE services ALTER COLUMN name SET NOT NULL;
		ALTER TABLE services DROP COLUMN label;
		ALTER TABLE services ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0;
		ALTER TABLE services ADD COLUMN IF NOT EXISTS color TEXT NOT NULL DEFAULT '#0B3D91';
		ALTER TABLE services ADD COLUMN IF NOT EXISTS icon_asset_id INT;
		ALTER TABLE services ADD COLUMN deleted BOOLEAN NOT NULL DEFAULT FALSE;
	END IF;

	-- Counters: per branch.
	IF to_regclass('counters') IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM information_schema.columns WHERE table_name = 'counters' AND column_name = 'branch_id') THEN
		ALTER TABLE counters ADD COLUMN branch_id INT NOT NULL DEFAULT 1 REFERENCES branches(id);
		ALTER TABLE counters ALTER COLUMN branch_id DROP DEFAULT;
		ALTER TABLE counters ADD COLUMN deleted BOOLEAN NOT NULL DEFAULT FALSE;
		ALTER TABLE counters DROP CONSTRAINT IF EXISTS counters_number_key;
	END IF;

	-- Tickets: contract statuses, branch, printed number, lifecycle columns.
	IF to_regclass('tickets') IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM information_schema.columns WHERE table_name = 'tickets' AND column_name = 'seq') THEN
		ALTER TABLE tickets DROP CONSTRAINT IF EXISTS tickets_service_id_issued_on_number_key;
		ALTER TABLE tickets DROP CONSTRAINT IF EXISTS tickets_status_check;
		DROP INDEX IF EXISTS tickets_queue_idx;
		UPDATE tickets SET status = 'done' WHERE status = 'served';
		UPDATE tickets SET status = 'missed' WHERE status = 'skipped';
		ALTER TABLE tickets ADD CONSTRAINT tickets_status_check
			CHECK (status IN ('waiting', 'called', 'serving', 'done', 'missed', 'cancelled'));
		ALTER TABLE tickets RENAME COLUMN number TO seq;
		ALTER TABLE tickets RENAME COLUMN created_at TO issued_at;
		ALTER TABLE tickets ADD COLUMN branch_id INT NOT NULL DEFAULT 1 REFERENCES branches(id);
		ALTER TABLE tickets ALTER COLUMN branch_id DROP DEFAULT;
		ALTER TABLE tickets ADD COLUMN issue_service_id INT REFERENCES services(id);
		UPDATE tickets SET issue_service_id = service_id;
		ALTER TABLE tickets ALTER COLUMN issue_service_id SET NOT NULL;
		ALTER TABLE tickets ADD COLUMN number TEXT;
		UPDATE tickets t SET number = s.code || lpad(t.seq::text, 3, '0') FROM services s WHERE s.id = t.service_id;
		ALTER TABLE tickets ALTER COLUMN number SET NOT NULL;
		ALTER TABLE tickets ADD COLUMN queued_at TIMESTAMPTZ;
		UPDATE tickets SET queued_at = issued_at;
		ALTER TABLE tickets ALTER COLUMN queued_at SET NOT NULL;
		ALTER TABLE tickets ALTER COLUMN queued_at SET DEFAULT now();
		ALTER TABLE tickets ADD COLUMN first_called_at TIMESTAMPTZ;
		UPDATE tickets SET first_called_at = called_at;
		ALTER TABLE tickets ADD COLUMN serving_at TIMESTAMPTZ;
		ALTER TABLE tickets ADD COLUMN agent_user_id INT REFERENCES users(id) ON DELETE SET NULL;
		ALTER TABLE tickets ADD COLUMN miss_count INT NOT NULL DEFAULT 0;
		ALTER TABLE tickets ADD COLUMN requeue_count INT NOT NULL DEFAULT 0;
		ALTER TABLE tickets ADD COLUMN grace_until TIMESTAMPTZ;
		ALTER TABLE tickets ADD COLUMN transferred_from_service_id INT REFERENCES services(id);
		ALTER TABLE tickets ADD COLUMN cancel_reason TEXT NOT NULL DEFAULT '';
		ALTER TABLE tickets ADD COLUMN auto_recall_left INT NOT NULL DEFAULT 0;
		ALTER TABLE tickets ADD COLUMN next_auto_recall_at TIMESTAMPTZ;
		ALTER TABLE tickets ADD COLUMN issue_lang TEXT NOT NULL DEFAULT '';
		ALTER TABLE tickets ADD CONSTRAINT tickets_number_unique UNIQUE (branch_id, issue_service_id, issued_on, seq);
		-- Tickets without priority have no category (the old seeded "normal" one goes).
		ALTER TABLE tickets ALTER COLUMN priority_category_id DROP DEFAULT;
		ALTER TABLE tickets ALTER COLUMN priority_category_id DROP NOT NULL;
		IF EXISTS (SELECT 1 FROM priority_categories WHERE id = 1 AND name->>'fr' = 'Normal' AND weight = 1) THEN
			UPDATE tickets SET priority_category_id = NULL WHERE priority_category_id = 1;
			DELETE FROM priority_categories WHERE id = 1;
		END IF;
	END IF;

	-- Ads: per branch, video or image; scheduling moved to playlists.
	IF to_regclass('ads') IS NOT NULL AND EXISTS (
		SELECT 1 FROM information_schema.columns WHERE table_name = 'ads' AND column_name = 'position') THEN
		ALTER TABLE ads ADD COLUMN branch_id INT NOT NULL DEFAULT 1 REFERENCES branches(id);
		ALTER TABLE ads ALTER COLUMN branch_id DROP DEFAULT;
		ALTER TABLE ads ADD COLUMN kind TEXT NOT NULL DEFAULT 'video' CHECK (kind IN ('video', 'image'));
		ALTER TABLE ads ALTER COLUMN kind DROP DEFAULT;
		ALTER TABLE ads DROP COLUMN position, DROP COLUMN active, DROP COLUMN start_at, DROP COLUMN end_at;
		ALTER TABLE ads ALTER COLUMN duration_sec DROP NOT NULL, ALTER COLUMN duration_sec DROP DEFAULT;
	END IF;

	-- Playlists: per branch; item schedule as one object, NULL = always.
	IF to_regclass('playlists') IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM information_schema.columns WHERE table_name = 'playlists' AND column_name = 'branch_id') THEN
		ALTER TABLE playlists ADD COLUMN branch_id INT NOT NULL DEFAULT 1 REFERENCES branches(id);
		ALTER TABLE playlists ALTER COLUMN branch_id DROP DEFAULT;
	END IF;
	IF to_regclass('playlist_items') IS NOT NULL AND EXISTS (
		SELECT 1 FROM information_schema.columns WHERE table_name = 'playlist_items' AND column_name = 'days_of_week') THEN
		ALTER TABLE playlist_items ADD COLUMN schedule JSONB;
		UPDATE playlist_items SET schedule = jsonb_build_object(
			'start_date', to_char(start_date, 'YYYY-MM-DD'), 'end_date', to_char(end_date, 'YYYY-MM-DD'),
			'days_of_week', to_jsonb(days_of_week),
			'start_time', to_char(start_time, 'HH24:MI'), 'end_time', to_char(end_time, 'HH24:MI'))
		WHERE start_date IS NOT NULL OR end_date IS NOT NULL OR start_time IS NOT NULL
		   OR end_time IS NOT NULL OR cardinality(days_of_week) > 0;
		ALTER TABLE playlist_items DROP COLUMN days_of_week, DROP COLUMN start_date, DROP COLUMN end_date,
			DROP COLUMN start_time, DROP COLUMN end_time;
		ALTER TABLE playlist_items DROP CONSTRAINT IF EXISTS playlist_items_duration_sec_check;
		ALTER TABLE playlist_items ALTER COLUMN duration_sec DROP NOT NULL;
		UPDATE playlist_items SET duration_sec = NULL WHERE duration_sec = 0;
		ALTER TABLE playlist_items ADD CONSTRAINT playlist_items_duration_sec_check CHECK (duration_sec >= 1);
		-- An ad in a playlist can't be deleted (409 ad_in_use) instead of vanishing from it.
		ALTER TABLE playlist_items DROP CONSTRAINT IF EXISTS playlist_items_ad_id_fkey;
		ALTER TABLE playlist_items ADD CONSTRAINT playlist_items_ad_id_fkey FOREIGN KEY (ad_id) REFERENCES ads(id);
	END IF;

	-- Displays: per branch; no playlist is a choice (NULL).
	IF to_regclass('displays') IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM information_schema.columns WHERE table_name = 'displays' AND column_name = 'branch_id') THEN
		ALTER TABLE displays ADD COLUMN branch_id INT NOT NULL DEFAULT 1 REFERENCES branches(id);
		ALTER TABLE displays ALTER COLUMN branch_id DROP DEFAULT;
		ALTER TABLE displays ALTER COLUMN playlist_id DROP NOT NULL, ALTER COLUMN playlist_id DROP DEFAULT;
		ALTER TABLE displays DROP CONSTRAINT IF EXISTS displays_playlist_id_fkey;
		ALTER TABLE displays ADD CONSTRAINT displays_playlist_id_fkey
			FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE SET NULL;
	END IF;

	-- Settings and texts: scopes.
	IF to_regclass('settings') IS NOT NULL AND EXISTS (
		SELECT 1 FROM information_schema.columns WHERE table_name = 'settings' AND column_name = 'service_id') THEN
		ALTER TABLE settings ADD COLUMN scope TEXT;
		ALTER TABLE settings ADD COLUMN scope_id INT;
		UPDATE settings SET scope = CASE WHEN service_id = 0 THEN 'global' ELSE 'service' END, scope_id = service_id;
		ALTER TABLE settings DROP CONSTRAINT settings_pkey;
		ALTER TABLE settings DROP COLUMN service_id;
		ALTER TABLE settings ALTER COLUMN scope SET NOT NULL, ALTER COLUMN scope_id SET NOT NULL,
			ALTER COLUMN scope_id SET DEFAULT 0;
		ALTER TABLE settings ADD CONSTRAINT settings_scope_check CHECK (scope IN ('global', 'branch', 'service'));
		ALTER TABLE settings ADD PRIMARY KEY (key, scope, scope_id);
		ALTER TABLE settings ADD COLUMN updated_by INT REFERENCES users(id) ON DELETE SET NULL;
	END IF;
	IF to_regclass('texts') IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM information_schema.columns WHERE table_name = 'texts' AND column_name = 'scope') THEN
		ALTER TABLE texts ADD COLUMN scope TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('global', 'branch'));
		ALTER TABLE texts ALTER COLUMN scope DROP DEFAULT;
		ALTER TABLE texts ADD COLUMN scope_id INT NOT NULL DEFAULT 0;
		ALTER TABLE texts DROP CONSTRAINT texts_pkey;
		ALTER TABLE texts ADD PRIMARY KEY (key, scope, scope_id, lang);
		ALTER TABLE texts ADD COLUMN updated_by INT REFERENCES users(id) ON DELETE SET NULL;
	END IF;
END $$;
`
