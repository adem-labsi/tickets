#!/bin/bash
# Run jiro's Go API (golang/ on a git ref) and its PostgreSQL in Docker, on
# http://127.0.0.1:8080, the port the admin dev server and tv.conf point at.
# No Go install needed: it builds in the golang image.
#
#   dev/go-api.sh up [ref]   start (ref: default origin/jiro-claude; run `git fetch` first)
#   dev/go-api.sh logs       follow the API's log
#   dev/go-api.sh down       stop both containers (the database volume is kept)
#   dev/go-api.sh reset      stop and delete the database volume too
#
# First admin: admin / admin1234 (ADMIN_USERNAME / ADMIN_PASSWORD to change).
# The dev-only /_test/ endpoints are on (BQ_DEV_ENDPOINTS=1): the dashboard
# e2e tests reset the database to the demo data before each test (users
# super, admin, manager, manager2, viewer, agent1-7, password "demo").
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
NET=bq-go
PG=bq-go-postgres
API=bq-go-api
SRC=${XDG_CACHE_HOME:-$HOME/.cache}/bq-go-api/src
GO_IMAGE=${GO_IMAGE:-docker.io/library/golang:1.27}
ADMIN_USERNAME=${ADMIN_USERNAME:-admin}
ADMIN_PASSWORD=${ADMIN_PASSWORD:-admin1234}

down() { docker rm -f "$API" "$PG" > /dev/null 2>&1 || true; }

case ${1:-up} in
up)
    ref=${2:-origin/jiro-claude}
    git -C "$ROOT" rev-parse --verify -q "$ref^{commit}" > /dev/null || { echo "unknown ref: $ref"; exit 1; }
    echo "Go API from $ref ($(git -C "$ROOT" log --oneline -1 "$ref"))"
    down
    for image in "$GO_IMAGE" docker.io/library/postgres:16; do
        docker image inspect "$image" > /dev/null 2>&1 || docker pull -q "$image" > /dev/null
    done
    # Fresh copy of golang/ from the ref, outside the repo.
    find "$SRC" -mindepth 1 -delete 2>/dev/null || true
    mkdir -p "$SRC"
    git -C "$ROOT" archive "$ref" golang | tar -x -C "$SRC" --strip-components=1
    docker network inspect "$NET" > /dev/null 2>&1 || docker network create "$NET" > /dev/null
    docker run -d --name "$PG" --network "$NET" \
        -e POSTGRES_USER=jiro -e POSTGRES_PASSWORD=jiro -e POSTGRES_DB=tickets \
        -v bq-go-pgdata:/var/lib/postgresql/data docker.io/library/postgres:16 > /dev/null
    until docker exec "$PG" pg_isready -q -U jiro -d tickets; do sleep 0.5; done
    docker run -d --name "$API" --network "$NET" -p 127.0.0.1:8080:8080 \
        -v "$SRC:/src:ro" -v bq-go-mod:/go/pkg/mod -v bq-go-build:/root/.cache/go-build -v bq-go-media:/media \
        -e DATABASE_URL="postgres://jiro:jiro@$PG:5432/tickets?sslmode=disable" \
        -e ADMIN_USERNAME="$ADMIN_USERNAME" -e ADMIN_PASSWORD="$ADMIN_PASSWORD" -e MEDIA_DIR=/media \
        -e BQ_DEV_ENDPOINTS=1 \
        -w /src "$GO_IMAGE" go run ./cmd/tickets > /dev/null
    echo -n "building and starting"
    for _ in $(seq 600); do
        if curl -s -o /dev/null http://127.0.0.1:8080/services; then echo; echo "up on http://127.0.0.1:8080  (admin: $ADMIN_USERNAME / $ADMIN_PASSWORD)"; exit 0; fi
        docker inspect -f '{{.State.Running}}' "$API" 2>/dev/null | grep -q true || { echo; docker logs "$API"; exit 1; }
        echo -n .; sleep 0.5
    done
    echo; echo "not up after 5 min, see: dev/go-api.sh logs"; exit 1 ;;
logs) docker logs -f "$API" ;;
down) down ;;
reset) down; docker volume rm bq-go-pgdata > /dev/null 2>&1 || true ;;
*) sed -n '2,14p' "$0"; exit 1 ;;
esac
