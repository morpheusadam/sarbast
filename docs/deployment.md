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

`desktop/src-tauri/tauri.conf.json` carries the same policy under `app.security.csp`, plus the
Tauri IPC origins (`ipc:`, `http://ipc.localhost`) and the local server origin
(`http://127.0.0.1:8700`, `http://localhost:8700`). If the desktop app talks to a server on
another origin (a build with `VITE_API_BASE` set), add exactly that origin to `connect-src`.

Status: written from reading what the app loads (module script from the bundle, Tesseract
workers and wasm from `/ocr`, the Vosk worker and wasm, `blob:` downloads, data-URL images).
It has NOT been run on a desktop build; open the desktop app once and watch the webview
console for `Content Security Policy` violations before shipping.
