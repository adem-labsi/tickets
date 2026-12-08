# Build and deployment

## Build output

- `cd admin && npm ci && npm run build` → `admin/build/` (static files, `index.html` fallback).
- Base path `/admin` (`kit.paths.base`). All asset URLs are relative to it; no external URL.
- Node ≥ 22 is needed on the machine that builds the ISO, not on the installed system.

## Installed layout

| What | Path on the installed system |
|---|---|
| Static files | `/usr/share/bank-queue/admin/` |
| nginx snippet | `/etc/nginx/snippets/bank-queue-admin.conf` (from `admin/deploy/nginx-admin.conf`) |

## nginx

The site that also proxies the Go API includes the snippet:

```nginx
# /admin/: the dashboard SPA
location = /admin { return 301 /admin/; }
location /admin/ {
    alias /usr/share/bank-queue/admin/;
    try_files $uri $uri/ /admin/index.html;
    location /admin/_app/immutable/ { add_header Cache-Control "public, max-age=31536000, immutable"; }
    add_header Cache-Control "no-cache";
}
```

The `/api/` proxy (owned by the backend/site config, not this feature) must forward
`Upgrade` and `Connection` for `/api/v1/ws`, and raise `client_max_body_size` to at least
`520m` for ad uploads. `/` may redirect to `/admin/` until the counter UI exists.

## Development

- `vite.config.ts`: `server.proxy = { '/api': { target: 'http://localhost:8080', ws: true } }`
  so cookies are same-origin with the mock (contract README §7).
- `npm run dev` expects `contracts/mock-server` running (`npm start`).

## ISO

`build-iso.sh` builds `admin/` before packaging and copies `admin/build/` and the nginx
snippet into the ISO; `scripts/main.sh` installs them to the paths above. No Debian package
is added.
