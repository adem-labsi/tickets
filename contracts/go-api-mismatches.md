# Contract vs the Go API: what still differs

Updated 2026-12-09: `contracts/` against the Go API on `jiro-claude` (`golang/`), after
merging `rania018/snake-case`.

The contract uses the Go API's names, and the Go API serves every operation of
`openapi.yaml` (80, with `/status` and `/status/stream`). `dev/go-api-check.py` checks the
routes and what the clients rely on.

## Decided

| Topic | Decision |
|---|---|
| Naming | snake_case for every JSON key, query and path parameter, type name, and setting and text key (`server_time`, `branch_id`, `ticket_issue_request`, `missed_call.policy`). Enum values stay as written (`adsLeft`, `restartApp`, `voicePack`), and so do template placeholders (`{ticketId}`). See the naming rule in `CLAUDE.md`. |
| Ids | Positive integers (`id`, `nullable_id`). |
| Paths | At the root, no prefix. nginx sends everything outside `/admin/` to Go, which also serves the ad and asset files (Range, ETag). |
| Login | `POST /auth/login` → `{token, expires_at, user}`; Bearer token; 12 h sessions; 401 `invalid_credentials`; 429 `too_many_attempts`. |
| Errors | `{"error": {"code", "message", "details"}}`; a body that isn't JSON gives 400 `invalid_json`. |
| Mock server | Removed. The Go API is the reference implementation. |

## Still different

- **Creating a user needs a password** in Go (`user_input.password` is optional in the
  contract). A user without a password could never log in.
- **Statistics metric names:** the contract lists `avg_wait_sec` and `avg_service_sec`; Go
  also accepts the older `avgWaitSec` and `avgServiceSec`.
