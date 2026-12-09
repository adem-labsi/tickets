# Contract vs the Go API: what still differs

Updated 2026-12-09: `contracts/` against the Go API on `jiro-claude` (`golang/`).

The contract now uses the Go API's names, and the Go API serves every operation of
`openapi.yaml` (80 with `/status` and `/status/stream`, which were added to the contract).
`dev/go-api-check.py` finds 78/78 of the routes it lists.

## Decided

| Topic | Decision |
|---|---|
| Naming | snake_case for every JSON key, query parameter, path parameter, and setting and text key (`server_time`, `branch_id`, `missed_call.policy`, `tv.now_serving`). Enum values stay as written (`adsLeft`, `restartApp`, `voicePack`, `hourOfDay`), and so do template placeholders (`{ticketId}`). |
| Ids | Positive integers (`Id`, `NullableId`). |
| Paths | At the root, no prefix. nginx sends everything outside `/admin/` to Go, which also serves the ad and asset files (Range, ETag). |
| Login | `POST /auth/login` → `{token, expires_at, user}`; Bearer token; 12 h sessions; 401 `invalid_credentials`; 429 `too_many_attempts`. |
| Errors | `{"error": {"code", "message", "details"}}`; a body that isn't JSON gives 400 `invalid_json`. |
| Mock server | Removed. The Go API is the reference implementation. |

## Still different

- **Creating a user needs a password** in Go (`UserInput.password` is optional in the
  contract). A user without a password could never log in.
- **`dev/go-api-check.py`** still checks for camelCase keys (`serverTime`, `displayKey`,
  `sortOrder`), the `branchId` parameter and string ids, so 4 of its 9 behaviour checks fail.
  It needs the new names.

## Clients

The admin dashboard and the TV app still use the old names (camelCase keys, string ids,
`branchId`, `displayKey`, `missedCall.*` setting keys). Their generated types come from this
contract, so regenerating them shows every place to change.
