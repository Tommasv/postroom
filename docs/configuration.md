# Configuration

| Variable | Default | Description |
|---|---|---|
| `POSTROOM_API_KEYS` | | Keys the provider APIs accept, comma-separated `provider=key`, e.g. `ses=AKIA…:secret,postmark=token`; a provider can be listed more than once. Providers not listed accept any key |
| `POSTROOM_AUTH` | | `user:password`: the web UI and API ask for these HTTP Basic credentials (see [Running on a server](#running-on-a-server)) |
| `POSTROOM_DATA_DIR` | `/app/data` | SQLite location; `:memory:` keeps nothing on disk |
| `POSTROOM_MAX_MESSAGES` | `1000` | Oldest messages beyond this are deleted (pinned ones stay) |
| `POSTROOM_MAX_AGE_DAYS` | `7` | Messages older than this are deleted (pinned ones stay) |
| `POSTROOM_MAX_MESSAGE_SIZE` | `52428800` | SMTP and import size limit in bytes |
| `POSTROOM_LOCAL_HOSTS` | | Extra comma-separated host patterns treated as local/development, e.g. `*.dev.example` |
| `POSTROOM_LISTEN_HOST` | `0.0.0.0` | Address both servers listen on inside the container |
| `POSTROOM_SMTP_LISTEN_PORT`, `POSTROOM_HTTP_LISTEN_PORT` | `1025`, `8025` | Ports inside the container |
| `POSTROOM_TLS_LISTEN_PORT` | `443` | HTTPS port for [SMS and push interception](sms-and-push.md) inside the container; `off` turns it off |
| `POSTROOM_TLS_HOSTS` | | Extra comma-separated names in the HTTPS and SMTP certificates for clients that send no host name (SNI), e.g. the container name your apps use. Not in 0.4.0, comes with the next release |
| `POSTROOM_SMTP_STARTTLS` | `off` | `on` offers STARTTLS on the SMTP port (see [SMTP over TLS](#smtp-over-tls)). Not in 0.4.0 |
| `POSTROOM_SMTPS_LISTEN_PORT` | | Port for SMTP with implicit TLS inside the container, e.g. `1465`; unset or `off` keeps it closed. Not in 0.4.0 |
| `POSTROOM_ALLOWED_HOSTS` | | Extra comma-separated host names or patterns such as `*.dev.example` under which the web UI and API answer without `POSTROOM_AUTH`; `*` allows any (see [Host names](#host-names)). Not in 0.4.0 |
| `POSTROOM_PUBLISHED_SMTP_PORT` | the SMTP listen port | SMTP port shown in the UI when you publish it on another port |
| `POSTROOM_SMTP_PORT`, `POSTROOM_HTTP_PORT` | `1025`, `8025` | Published ports in `compose.yaml` |
| `POSTROOM_TEMPLATE_FOLDERS` | | Comma-separated template folders for "Find in template", `path` or `container-path=host-path` |
| `POSTROOM_EDITOR_URL` | `phpstorm://open?file={file}&line={line}` | Editor link for template matches |
| `POSTROOM_URL` | `http://localhost:8025` | Postroom address for `postroom watch` (same as `--url`) |
| `POSTROOM_CANIEMAIL_FILE`, `POSTROOM_UI_DIR` | bundled files | Other caniemail data or web UI build, rarely needed |

Retention can also be changed in the UI settings; once saved there, it is stored in the database and wins over the
variables. Local hosts added in the UI come on top of `POSTROOM_LOCAL_HOSTS`. A numeric variable that is not a
number stops Postroom with an error instead of being ignored.

`localhost`, `*.localhost`, `*.test`, `*.local`, `*.internal` and private IP ranges are always treated as local. Links
to them are reported as unreachable for recipients, and images from them load in the preview.

# Host names

Without `POSTROOM_AUTH`, the web UI and API answer only when the request's host name is an IP address, a name without
a dot (`localhost`, a container name such as `postroom`) or one of the local host patterns above; any other name gets
`403`. This stops a web page you visit from reading your inbox through DNS rebinding. Add the names you really use to
`POSTROOM_ALLOWED_HOSTS`. `/api/health` and the provider APIs are not checked, and with `POSTROOM_AUTH` the check is
off, because the password already protects the inbox.

# SMTP over TLS

Postroom speaks plain SMTP by default, like MailHog. When the app insists on encryption, turn on STARTTLS, a port with
implicit TLS (SMTPS, usually 465 in production), or both:

```bash
docker run -d --name postroom \
    -e POSTROOM_SMTP_STARTTLS=on -e POSTROOM_SMTPS_LISTEN_PORT=1465 \
    -p 127.0.0.1:1025:1025 -p 127.0.0.1:1465:1465 -p 127.0.0.1:8025:8025 \
    -v postroom-data:/app/data ghcr.io/tommasv/postroom
```

- Plain SMTP on port 1025 keeps working with STARTTLS on; clients that do not ask for it are not refused.
- The certificate comes from Postroom's local certificate authority, the same one as for
  [SMS and push interception](sms-and-push.md). A client that sends a host name (SNI) gets a certificate for that
  name; one that sends none gets `postroom`, `localhost`, `127.0.0.1`, `::1` and the `POSTROOM_TLS_HOSTS` names.
- The app has to trust the authority (download it from `http://localhost:8025/api/ca.pem`) or skip certificate
  verification, which is acceptable for a development inbox only.
- STARTTLS is off by default because many mail libraries upgrade whenever the server offers it and then fail on a
  certificate they do not trust.

# Running on a server

Postroom is meant for development and test environments: it never delivers anything, but it shows everyone who can
open it every message it received. On a shared or public server:

- Set `POSTROOM_AUTH=user:password`. The web UI and every API endpoint, the MailHog-compatible ones included, then
  ask for these HTTP Basic credentials; only `/api/health` and the provider APIs stay open. Set
  `POSTROOM_API_KEYS` to make the provider APIs accept only your keys. Put HTTPS in front of it
  (any reverse proxy) so the password does not travel in clear text.
- Tools take the credentials in the URL: `new PostroomClient('https://user:password@mail.example.test')` in PHP and
  `postroom watch … --url https://user:password@mail.example.test`.
- Keep the SMTP port reachable only by your applications (the Docker network or a firewall). Like MailHog, it accepts
  mail from anyone without a password, so applications need no special settings; it stores it, never relays it.
- Give it its own host name or port behind the proxy. Serving it under a sub-path (`/postroom/`) is not supported.
- Retention (`POSTROOM_MAX_MESSAGES`, `POSTROOM_MAX_AGE_DAYS`) and `POSTROOM_MAX_MESSAGE_SIZE` cap the disk
  space it uses; data lives in the `/app/data` volume, so it survives restarts and new images.

```bash
docker run -d --name postroom --restart unless-stopped \
    -e POSTROOM_AUTH='team:a-long-password' \
    -v postroom-data:/app/data \
    -p 127.0.0.1:8025:8025 -p 1025:1025 \
    ghcr.io/tommasv/postroom:0.4
```
