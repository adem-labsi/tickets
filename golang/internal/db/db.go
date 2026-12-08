// Package db stores repository metadata in PostgreSQL.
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

// CreateTableIfNotExists creates the repos table on first run.
func CreateTableIfNotExists(db *sql.DB) error {
	const query = `
	CREATE TABLE IF NOT EXISTS repos (
		id SERIAL PRIMARY KEY
	);`

	_, err := db.Exec(query)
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
	if err := CreateTableIfNotExists(db); err != nil {
		log.Fatal(err)
	}

	PG = db
}
