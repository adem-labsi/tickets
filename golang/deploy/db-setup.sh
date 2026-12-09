#!/bin/sh
# Creates the "tickets" Postgres role and database if they don't exist yet.
# Run as root before the API starts (ExecStartPre in tickets-api.service).
# The API connects over the Unix socket with peer auth, so no DB password.
set -e
cd /

# Postgres may still be starting at boot.
i=0
until pg_isready -q; do
    i=$((i + 1))
    [ "$i" -ge 30 ] && { echo "postgres not ready after 30 s" >&2; exit 1; }
    sleep 1
done

as_pg() { runuser -u postgres -- "$@"; }

as_pg psql -qtAc "SELECT 1 FROM pg_roles WHERE rolname = 'tickets'" | grep -q 1 ||
    as_pg createuser tickets
as_pg psql -qtAc "SELECT 1 FROM pg_database WHERE datname = 'tickets'" | grep -q 1 ||
    as_pg createdb -O tickets tickets
