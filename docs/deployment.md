# Deployment notes (security headers and desktop CSP)

Sarbast serves the web app and the API from one origin: the UI calls `/api`, and the session
cookie stays same-origin. The API server (default `127.0.0.1:8700`) must not be exposed
directly; put a TLS reverse proxy in front of it and let the proxy add the headers below.

## Reverse proxy (nginx example)

```nginx
server {
    listen 443 ssl http2;
    server_name sarbast.example.com;           # your own host name

    # TLS certificate lines go here.

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "no-referrer" always;
    add_header Permissions-Policy "camera=(self), microphone=(self), geolocation=()" always;
    add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' https://alphacephei.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" always;

    location /api/ {
        proxy_pass http://127.0.0.1:8700;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
    }
    location / {
        root /srv/sarbast/web;                 # ui/apps/web/dist
        try_files $uri /index.html;
    }
}
```

Notes:

- `frame-ancestors 'none'` and `X-Frame-Options: DENY` stop the app being framed (clickjacking).
- `https://alphacephei.com` in `connect-src` is only for the one-time voice model download;
  drop it if the voice feature is not used.
- `microphone=(self)` and `camera=(self)` are needed by voice input and slip photos.
- Send the headers on every response (`always`), including error pages.

## Desktop app (Tauri)

The desktop app shows an opening page from its own bundle (`desktop/splash`), starts a private
PostgreSQL and `sarbast-server` behind it (`server/crates/sarbast-host`), then moves to the
server's address (`http://127.0.0.1:8700`, or the next free port). The policy in
`desktop/src-tauri/tauri.conf.json` covers the opening page only; the app page is served by the
local server. That page may call the native commands named in `capabilities/default.json`.

The books are in `%LOCALAPPDATA%\Sarbast Data`: `pg/` (database), `files/`, `backups/` (made on
closing, every 24 hours while open, and before a new version changes the tables; the newest 30
are kept), `logs/` and `host.json` (generated passwords). Uninstalling leaves this folder alone.

Phones on the shop's network (`server/crates/sarbast-host/src/phones.rs`): off until the owner or
manager switches it on in Settings, Devices, on that computer. The server and the database keep
listening on `127.0.0.1` only; in front of them opens an HTTPS door on port 8743 (or the next free
one) that takes private IPv4 addresses only and answers 403 to every browser without a pairing
secret. The QR code pairs one browser, once, within ten minutes; `phones.json` in the data folder
keeps the certificate and the hashes of the secrets. After that people sign in as usual, and wrong
passwords are counted per phone. Known limits: the certificate is self-made, so the phone's browser
warns, and someone who already controls the Wi-Fi could show a false page at that moment; when the
computer gets another address the phones scan again (reserve its address in the router); Windows asks
once to let the program use private networks.

A file in `backups/` is the whole database, for repair by hand while the app is open:
`pg_restore --clean --if-exists -h 127.0.0.1 -p <port in line 4 of pg/postmaster.pid> -U postgres
-d sarbast <file>`, with `super_pw` from `host.json`. For everyday use the app has its own backup
and restore in Settings.

The Windows installer is built and tried by `.github/workflows/windows.yml`
(`desktop/tools/windows-program.ps1`, `desktop/tools/windows-smoke.ps1`). It is not code-signed,
so Windows SmartScreen warns on the first run.

Updates: the installed program looks at `latest.json` of the newest GitHub release at the start and
every six hours, and offers a newer version at the bottom right. It accepts only an installer signed
with our key (public half in `tauri.conf.json`, private half in the repository secret
`TAURI_SIGNING_PRIVATE_KEY`; without that key no installed program can ever be updated, so keep a
copy). To publish: raise the version, merge, then run `windows.yml` on `main` with "publish" on.
