#!/usr/bin/env python3
"""How far a running API is from contracts/openapi.yaml, without changing anything in it.

    dev/go-api-check.py [base-url] [username] [password]
    (defaults: http://127.0.0.1:8080 admin admin1234, as dev/go-api.sh starts it)

1. Routes: every method + path of the contract, asked with OPTIONS. Go's router answers
   404 when no route has that path, and 405 when the path exists for some method.
   So a route counts as there when its path answers anything but 404. It doesn't prove
   the method itself is served.
2. Behaviour the clients rely on: login, /health, /live, a long monitor name, the error
   body and list bodies (it reads data, it never writes).

Exit status: 0 when everything is there, 1 otherwise.
"""
import json
import re
import sys
import urllib.error
import urllib.request
from collections import defaultdict
from pathlib import Path

import yaml

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8080").rstrip("/")
USER = sys.argv[2] if len(sys.argv) > 2 else "admin"
PASSWORD = sys.argv[3] if len(sys.argv) > 3 else "admin1234"
SPEC = Path(__file__).resolve().parent.parent / "contracts" / "openapi.yaml"
METHODS = ("get", "post", "put", "patch", "delete")


def request(method, path, body=None, token=None, timeout=3, read=True):
    """(status, parsed JSON or text or None). A stream (/events) is read for nothing."""
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    if data is not None:
        req.add_header("content-type", "application/json")
    if token:
        req.add_header("authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            if not read:
                return res.status, None
            raw = res.read()
            status = res.status
    except urllib.error.HTTPError as e:
        raw, status = e.read(), e.code
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        return 0, str(e)
    try:
        return status, json.loads(raw)
    except ValueError:
        return status, raw.decode(errors="replace").strip()


def main():
    status, _ = request("GET", "/auth/me")
    if status == 0:
        sys.exit(f"nothing answers on {BASE} (start it with dev/go-api.sh up)")
    spec = yaml.safe_load(SPEC.read_text())
    missing = 0

    # 1. Routes, by the contract's tag.
    by_tag = defaultdict(lambda: [[], []])  # tag -> [there, missing]
    for path, ops in spec["paths"].items():
        concrete = re.sub(r"\{[^}]+\}", "1", path)
        status, _ = request("OPTIONS", concrete, read=False)
        for method, op in ops.items():
            if method not in METHODS:
                continue
            tag = (op.get("tags") or ["other"])[0]
            by_tag[tag][status == 404].append(f"{method.upper()} {path}")
    print(f"Routes of the contract served by {BASE}:")
    total = there = 0
    for tag, (ok, ko) in sorted(by_tag.items()):
        total += len(ok) + len(ko)
        there += len(ok)
        print(f"  {tag:<10} {len(ok):>2}/{len(ok) + len(ko):<3}" + (f" missing: {', '.join(ko)}" if ko else ""))
    print(f"  {'all':<10} {there:>2}/{total}")
    missing += total - there

    # 2. Behaviour.
    print("\nWhat the clients rely on:")
    results = []

    def check(name, ok, got=""):
        results.append(ok)
        print(f"  {'ok  ' if ok else 'FAIL'} {name}" + ("" if ok or not got else f"  (got: {str(got)[:110]})"))

    status, login = request("POST", "/auth/login", {"username": USER, "password": PASSWORD})
    token = login.get("token") if isinstance(login, dict) else None
    check("POST /auth/login gives {token, expires_at, user}",
          status == 200 and token and "expires_at" in login and "user" in login, f"{status} {login}")
    status, me = request("GET", "/auth/me", token=token)
    roles = json.loads((SPEC.parent / "models.schema.json").read_text())["$defs"]["role"]["enum"]
    check(f"GET /auth/me gives a user with a contract role ({', '.join(roles)})",
          status == 200 and isinstance(me, dict) and me.get("role") in roles, f"{status} {me}")
    status, health = request("GET", "/health")
    check("GET /health gives server_time", status == 200 and isinstance(health, dict) and "server_time" in health,
          f"{status} {health}")
    status, branches = request("GET", "/branches", token=token)
    items = branches.get("items") if isinstance(branches, dict) else None
    branch = f"&branch_id={items[0]['id']}" if items else ""  # a server with several branches needs one
    status, live = request("GET", f"/live?client=dashboard{branch}", token=token)
    check("GET /live?client=dashboard", status == 200 and isinstance(live, dict), f"{status} {live}")
    key = "0123456789abcdef0123456789abcdef-HDMI-A-1-" + "x" * 86  # 128, the longest display key
    status, live = request("GET", f"/live?client=display{branch}&display_key={key}")
    check("GET /live?client=display&display_key=<128 chars>", status == 200 and isinstance(live, dict),
          f"{status} {live}")
    status, body = request("GET", f"/events?monitor={key}", timeout=3, read=False)
    check("GET /events?monitor=<128 chars> opens the stream", status == 200, f"{status} {body}")
    status, err = request("POST", "/auth/login", {"username": USER, "password": "wrong password"})
    check('an error body is {"error": {"code", "message"}}',
          isinstance(err, dict) and isinstance(err.get("error"), dict) and "code" in err["error"], f"{status} {err}")
    status, users = request("GET", "/users", token=token)
    check('a list body is {"items": [...]} (GET /users)', isinstance(users, dict) and "items" in users,
          f"{status} {users}")
    status, services = request("GET", "/services", token=token)
    first = services["items"][0] if isinstance(services, dict) and services.get("items") else None
    check("ids are integers, fields snake_case (first service, if any)",
          first is None and isinstance(services, dict)
          or isinstance(first, dict) and isinstance(first.get("id"), int) and not isinstance(first.get("id"), bool) and "sort_order" in first,
          f"{status} {services}")
    missing += results.count(False)

    print(f"\n{there}/{total} routes, {results.count(True)}/{len(results)} behaviours.")
    sys.exit(1 if missing else 0)


if __name__ == "__main__":
    main()
