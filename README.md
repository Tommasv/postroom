# Postroom

A local inbox for development. Your app sends mail to Postroom instead of real recipients, over SMTP or through the
HTTP API of Amazon SES, Mailgun, Postmark, SendGrid, Brevo or Ecomail; Postroom stores it, shows it, and tells you
how it will fare in Outlook, Gmail, Apple Mail and other clients.

It is a drop-in replacement for MailHog: same ports, same relaxed SMTP behaviour and the MailHog v1/v2 HTTP API that
existing tests use.

**Nothing ever leaves your machine.** Postroom has no relay, no forwarding, no webhooks, no version check and no
telemetry. Link and image checks run offline. The preview never loads remote images unless you ask for it.

## Quick start

```bash
docker compose up
```

- SMTP: `localhost:1025` (no TLS, any or no credentials)
- Web UI and API: <http://localhost:8025>

Or run the published image without cloning (amd64 and arm64):

```bash
docker run -d --name postroom -v postroom-data:/app/data -p 1025:1025 -p 8025:8025 ghcr.io/tommasv/postroom:0.4
```

To build it yourself instead: `docker build --target runtime -t postroom .`

Point your application's SMTP settings at `localhost:1025` (or `postroom:1025` from another container on the same
Docker network) and send a message. To try it without an app:

```bash
docker compose run --rm dev npm run sample -- host.docker.internal:1025
```

## What you get

- **Inbox**: list, full-text search (`to:`, `from:`, `subject:`, `project:`, `has:attachment`, `is:unread`,
  `is:pinned`), live updates, optional desktop notifications, HTML/text/source/headers/raw views, attachments and
  embedded `cid:` images. Pinned messages survive clean-ups and retention.
- **Bulk actions and filters**: select messages (click the avatar, Shift for a range) to mark read or unread, pin or
  delete them together; filter by project and by recipient. Shortcuts: `j`/`k` move, `x` select, `#` delete,
  `p` pin, `u` mark unread, `Esc` clear the selection, `/` search.
- **Projects**: messages are grouped by the app that sent them: the `X-Postroom-Project` header if present,
  otherwise the SMTP HELO name (`shop.example.test` → `shop`), otherwise the sending container's name on a Docker
  network (looked up only through Docker's embedded DNS) or its IP address. Filter and clear the inbox per project.
- **Check a template without sending it**: drop an `.eml` or `.html` file on the inbox (or `POST` it to
  `/api/messages/import`), or run the `postroom check` command line tool.
- **Baselines**: mark a message as the baseline for its subject (flag button or `PUT /api/messages/:id/baseline`).
  Every later version with the same subject from the same project is compared with it; a lower score, new risky
  features or more errors are flagged in the list and in the message.
- **Compare versions**: send the email again after a change and compare it with the earlier one: score change, new
  or fixed risky features, side-by-side previews and a line diff of the HTML and text.
- **Links & codes**: every link and one-time code in a message, ready to copy, and the same data in the API for tests.
- **Provider APIs**: the official SDKs of Amazon SES, Mailgun, Postmark, SendGrid, Brevo and Ecomail can send to
  Postroom; templates, tags, metadata and batches show in the message (see [Provider APIs](#provider-apis)).
- **Fault simulation**: answer with an invalid key error, a rate limit (`451` over SMTP), a rejected recipient
  (`550`) or accept slowly, over SMTP and in each provider API's own error format, for all recipients or only
  matching ones, with a probability, to test retries, bounces and timeouts.
- **Compatibility score** per client and overall (share of the email's HTML and CSS features each client supports).
- **Client checks**: for each client a list of HTML and CSS features it does not (or only partly) support, each with
  the line in the HTML source, the caniemail notes and a suggested fix. Switch to "By feature" for a support matrix.
- **Findings in the code**: the HTML tab underlines the exact property, selector or tag that a client does not
  support. Point at it (or tap it) to see which clients are affected and how to fix it; filter by client and severity
  and jump between findings with `N` / `Shift+N`. Minified or inlined HTML is shown formatted, one tag and one CSS rule
  per line (only in the view; the email itself is unchanged).
- **Outlook for Windows rules** on top of caniemail, which only knows "partial" for most layout properties: padding
  outside table cells and on button links, CSS width and height on `<div>`/`<p>`/`<span>`, max-width without an
  Outlook-only table, `margin: auto` and negative margins, line-height without `mso-line-height-rule`, images without a
  width attribute, web fonts that fall back to Times New Roman and a missing `PixelsPerInch` setting. Markup inside
  `<!--[if !mso]><!-->` is not checked for Outlook, because Outlook never sees it. A block that sits directly in an
  Outlook-only table with a width, `align="center"` or padding counts as fixed.
- **Fix for Outlook**: one click turns the Outlook findings it can fix safely into markup that only Outlook reads, so
  other clients do not change: Outlook-only tables for max-width, fixed widths, `margin: auto` and padding, an
  Outlook-only cell for padded button links, `align="center"` on tables, `mso-line-height-rule: exactly`, width
  attributes on images, `mso-font-alt` for web fonts and the `PixelsPerInch` setting. You see every change, the Outlook
  score before and after and what is left to fix by hand, and can copy or download the fixed HTML to carry the changes
  over to your template.
- **Approximate previews** per client and width (320–1024 px), with dark mode, blocked images and Gmail clipping.
  The Outlook for Windows preview draws VML shapes (bulletproof buttons, `v:rect` backgrounds) from `<!--[if mso]>`
  blocks, so you can see whether the Outlook fallback works, and applies the Word engine rules to inline styles:
  padding only in table cells, no width or height on `<div>`/`<p>`/`<span>`, max-width only on tables, CSS sizes of
  images ignored, `margin: auto` ignored, web fonts without `mso-font-alt` shown in Times New Roman and
  `mso-hide: all` hidden.
- **Inbox list preview**: how the subject and preview text (preheader) look in webmail, phone and desktop lists, with
  checks for "View in browser" boilerplate, short or repeated preview text.
- **General checks**: links and images pointing to local or development hosts, relative URLs, `http://`, missing
  `alt`, missing `cid:` parts, Gmail's 102 kB clipping limit and 16 kB `<style>` limit, missing text part.
- **Plain text and attachments**: HTML links missing from the text part, a text part much shorter than the HTML or
  containing HTML tags; blocked attachment types, file names with unencoded special characters (shown as "noname" in
  Outlook), attachments without a name, attachments over 10 MB.
- **Subject**: length versus mobile truncation, emoji that classic Outlook shows as boxes, garbled UTF-8 and headers
  that are not MIME-encoded.
- **Calendar invites**: `text/calendar` parts are shown as an event card (time, place, organizer, attendees) and checked
  for what Outlook and Gmail need to treat them as invitations: METHOD, UID, DTSTART, VTIMEZONE, ORGANIZER.
- **Export**: download the checks as Markdown for an issue or a colleague (`GET /api/messages/:id/report.md`).
- **From a finding to the template**: mount your template folders read-only, add them in Settings → Templates, and
  "Find in template" on a highlighted finding in the HTML tab finds the template line it most likely comes from and
  opens it in your editor (PhpStorm by default; `vscode://file{file}:{line}` for VS Code). Use
  `container-path=host-path` when the folder is mounted elsewhere than on the host so the editor gets host paths.
- **Settings in the UI**: retention and extra local hosts, plus re-checking all messages.
- **Embedded images**: dimensions and weight read offline from `cid:` and `data:` images; stretched images,
  missing high-resolution versions, heavy or oversized files.
- **Accessibility**: text contrast (WCAG AA), vague link text, skipped heading levels, layout tables without
  `role="presentation"`, missing `lang`.
- **Deliverability**: missing From or Subject, `List-Unsubscribe` and one-click unsubscribe (RFC 8058) required by
  Gmail and Yahoo for bulk senders, Message-ID and Date.
- **Czech text** (for emails with `lang="cs"`/`"sk"` or Czech letters): one-letter words (k, s, v, z, o, u, a, i) and
  numbers with units (100 Kč, 20 %) that can end a line without a non-breaking space, and straight quotes instead of
  „…“.

### Clients

| Client | Data |
|---|---|
| Outlook for Windows (classic) | caniemail `outlook/windows` |
| New Outlook for Windows | caniemail `outlook/outlook-com` (proxy: it uses the Outlook.com engine) |
| Outlook.com | caniemail `outlook/outlook-com` |
| Gmail web, Android, iOS | caniemail `gmail/*` (Google accounts) |
| Apple Mail macOS, iOS | caniemail `apple-mail/*` |
| Seznam Email | no public data exists; general safety rules, or your own test (see below) |

### Seznam Email

No public support data exists for Seznam Email, so Postroom lets you test it yourself once: Settings › Seznam Email
gives you a test email with about twenty numbered boxes that turn green when a feature works. Send it to your Seznam
mailbox yourself (Postroom never sends anything), for example with Apple Mail's Message › Send Again, Thunderbird's
Edit as New Message, or over the SMTP server of any account you have:

```bash
curl --ssl-reqd --url smtps://smtp.example.test:465 --user you@example.test \
    --mail-from you@example.test --mail-rcpt you@seznam.cz --upload-file postroom-seznam-test.eml
```

Write down what you see and every email is then checked against your results; features you did not test keep the
general rules. Export the profile as JSON to share it or to use it with `postroom check --seznam-profile`.

### How accurate is it?

There are two different things here, and the UI keeps them apart.

- **Support checks** are deterministic: Postroom parses the HTML and CSS and looks every feature up in the
  [caniemail](https://www.caniemail.com) dataset (latest tested version per client). They are as good as that data,
  which is partly several years old. A finding means "this client is known not to support this", not "the email
  will break".
- **Previews** are approximations. Postroom removes what each client does not support, applies Outlook's
  conditional comments, simulates dark mode and Gmail clipping, then renders the result in your browser. This is
  close for clients built on browser engines (Apple Mail, Gmail, Outlook.com, new Outlook). It is only a rough sketch
  for classic Outlook for Windows, which renders with the Word engine; nothing short of the real client shows that
  faithfully.

## Provider APIs

Apps that send mail through a provider's HTTP API instead of SMTP can point the provider's official SDK at Postroom.
Postroom answers the way the provider does (status code, message ID, error format), stores the message in the same
inbox with all checks, and marks which API it came through. It never forwards anything to the provider.

All APIs live on the web port, so the address is the same for every provider: `http://localhost:8025` on your
machine, `http://postroom:8025` from another container on the same Docker network. Any key is accepted unless you
list keys in `POSTROOM_API_KEYS` (see [Configuration](#configuration)); `POSTROOM_AUTH` does not apply to these
endpoints, they check the provider's own key instead.

What the message detail shows on top of a normal email: the API and operation, the message ID the app got back, the
provider template and its variables, tags, metadata (custom variables and arguments), sending options and, for one
request that sends to many recipients, its place in the batch with a link to the whole batch. Search with
`via:ses`, `via:mailgun`, … (`via:api` for all of them, `via:smtp` for the rest) and `batch:<id>`.

Templates stored at the provider are not available to Postroom: such a message has no body and the detail shows the
template name and variables. Templates that come with the request are filled in: SES inline templates and templates
created through the SES API (`CreateTemplate`, `CreateEmailTemplate`), Brevo `{{params.x}}`, Mailgun
`%recipient.x%`, SendGrid substitutions and Ecomail `*|x|*` merge tags (simple variables, no conditions or loops).

### Amazon SES (v1 and v2)

| | |
|---|---|
| Endpoint | `endpoint` option of the SDK client: `http://localhost:8025` |
| Key | Any access key and secret. With `POSTROOM_API_KEYS=ses=ACCESS_KEY_ID:SECRET` every request is checked with SigV4 and a wrong secret fails with `SignatureDoesNotMatch` like AWS |
| Supported | v1 `SendEmail`, `SendRawEmail`, `SendTemplatedEmail`, `SendBulkTemplatedEmail`, `CreateTemplate`, `UpdateTemplate`, `DeleteTemplate`; v2 `SendEmail` (simple, raw and template content, attachments), `SendBulkEmail`, `CreateEmailTemplate`, `UpdateEmailTemplate`, `DeleteEmailTemplate` |

```php
$ses = new Aws\SesV2\SesV2Client([
    'region' => 'eu-central-1',
    'endpoint' => 'http://postroom:8025',
    'credentials' => ['key' => 'local', 'secret' => 'local'],
]);
```

```js
const ses = new SESv2Client({
    region: 'eu-central-1',
    endpoint: 'http://postroom:8025',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
})
```

Raw messages are stored exactly as sent. Configuration set and tags are shown in the detail.

### Mailgun

| | |
|---|---|
| Endpoint | API base URL `http://localhost:8025` (instead of `https://api.mailgun.net` or the EU one) |
| Key | Any API key, or one of `POSTROOM_API_KEYS=mailgun=key-…` |
| Supported | `POST /v3/{domain}/messages` (attachments, inline images, `o:tag`, `v:` variables, `h:` headers, `template` with `t:variables`, batch sending with `recipient-variables`) and `POST /v3/{domain}/messages.mime` |

```php
$mailgun = Mailgun\Mailgun::create('key-local', 'http://postroom:8025');
```

```js
const mailgun = new Mailgun(FormData).client({ username: 'api', key: 'key-local', url: 'http://postroom:8025' })
```

### Postmark

| | |
|---|---|
| Endpoint | `http://localhost:8025` instead of `https://api.postmarkapp.com` |
| Key | Any server token, or one of `POSTROOM_API_KEYS=postmark=…` |
| Supported | `/email`, `/email/withTemplate`, `/email/batch`, `/email/batchWithTemplates` (tag, metadata, headers, attachments, message stream) |

```php
Postmark\PostmarkClient::$BASE_URL = 'http://postroom:8025';
$postmark = new Postmark\PostmarkClient('server-token');
```

```js
const postmark = new ServerClient('server-token', { useHttps: false, requestHost: 'postroom:8025' })
```

### SendGrid

| | |
|---|---|
| Endpoint | `http://localhost:8025` instead of `https://api.sendgrid.com` |
| Key | Any API key, or one of `POSTROOM_API_KEYS=sendgrid=SG.…` |
| Supported | `POST /v3/mail/send`: every personalization becomes its own message (one batch), categories, custom args, dynamic template data, attachments, sandbox mode |

```php
$sendgrid = new SendGrid('SG.local', ['host' => 'http://postroom:8025']);
```

```js
client.setApiKey('SG.local')
client.setDefaultRequest('baseUrl', 'http://postroom:8025')
sgMail.setClient(client) // client from @sendgrid/client, sgMail from @sendgrid/mail
```

### Brevo

| | |
|---|---|
| Endpoint | `http://localhost:8025/v3` instead of `https://api.brevo.com/v3` |
| Key | Any `api-key`, or one of `POSTROOM_API_KEYS=brevo=xkeysib-…` |
| Supported | `POST /v3/smtp/email`: params, tags, headers, attachments (an attachment given by URL is not downloaded, the URL is stored instead), `templateId`, `messageVersions` as a batch |

```php
$brevo = new Brevo\Brevo(apiKey: 'xkeysib-local', options: ['baseUrl' => 'http://postroom:8025/v3']);
```

```js
const brevo = new BrevoClient({ apiKey: 'xkeysib-local', baseUrl: 'http://postroom:8025/v3' })
```

### Ecomail

| | |
|---|---|
| Endpoint | `http://localhost:8025` instead of `https://api2.ecomailapp.cz` |
| Key | Any `key`, or one of `POSTROOM_API_KEYS=ecomail=…` |
| Supported | `POST /transactional/send-message` and `/transactional/send-template` (merge tags, cc and bcc, attachments, options) |

```php
$ecomail = new Ecomail('local-key', Ecomail::JSONArray, 'http://postroom:8025');
```

Ecomail has no official JavaScript library; call the same endpoint with `fetch` and the `key` header.

### Testing failures

The **Faults** menu (or `PUT /api/faults`) makes every API answer with the provider's own error, so the SDK throws
the exception your app has to handle:

| Mode | SES v1 / v2 | Mailgun | Postmark | SendGrid | Brevo | Ecomail | SMTP |
|---|---|---|---|---|---|---|---|
| `auth` (invalid key) | `InvalidClientTokenId` / `UnrecognizedClientException` 403 | 401 | 401, code 10 | 401 | 401 `unauthorized` | 401 | 535 |
| `tempfail` (rate limit) | `Throttling` / `TooManyRequestsException` | 429 | 429 | 429 | 429 | 429 | 451 |
| `reject` (rejected recipient) | `MessageRejected` | 400 | 422, code 406 | 400 | 400 | `total_rejected_recipients` | 550 |
| `delay` | accepted after the delay | | | | | | |

In bulk requests (SES bulk, Postmark batch) a rejected recipient is reported per entry, as the provider does.

## SMS and push notifications

Postroom also catches text messages and push notifications. Point the official SDK of the SMS provider or push
service at Postroom and the message lands in the same inbox as the mail, with the answer the SDK expects. Nothing
reaches a phone or the provider. Pick **SMS** or **Push** in the type filter, or search with `is:sms`, `is:push`
and `is:email`; the project filter works the same way as for mail.

- **SMS**: a phone preview, the number of characters, GSM-7 or UCS-2 encoding and how many parts operators bill.
  The detail lists the characters that switch the message to UCS-2 (Czech diacritics, typographic quotes and dashes,
  emoji), what the message would cost with them replaced, characters that count twice in GSM-7 (`€ [ ] { } ~ ^ \ |`)
  and where each part ends.
- **Push**: lock screen previews for iOS and Android (collapsed and expanded) and a desktop browser notification,
  warnings for text the device cuts off, silent (data-only) messages and the payload size against the 4 KB limit, the
  custom data and the request as it came in (without the `Authorization` header).

Two of the services let you change their address in the SDK; the others are reached through **HTTPS
interception**: Postroom answers HTTPS (port 443 inside the container, `POSTROOM_TLS_LISTEN_PORT`) for the
provider's host name with certificates from its own local certificate authority. Give Postroom the provider host
names in your Docker network and trust its authority in your app's container:

```yaml
services:
    postroom:
        networks:
            default:
                aliases:
                    - fcm.googleapis.com
                    - oauth2.googleapis.com
                    - api.push.apple.com
                    - api.sandbox.push.apple.com
                    - api.development.push.apple.com
                    - api.twilio.com
    app:
        environment:
            NODE_EXTRA_CA_CERTS: /certs/postroom-ca.pem
```

Download the authority from `http://postroom:8025/api/ca.pem` (or **Settings › SMS and push**, which also lists
every host name). Node reads it from `NODE_EXTRA_CA_CERTS`; for PHP and most other runtimes copy it to
`/usr/local/share/ca-certificates/postroom.crt` and run `update-ca-certificates`. The authority is created on first
start and kept in the data folder. Only use these aliases on a development network: everything the app sends to
those hosts ends up in Postroom.

A client that sends the host name (SNI) gets a certificate for exactly that name. A client that sends none, for
example one that connects by IP address, gets a certificate for `postroom`, `localhost`, `127.0.0.1` and `::1`; add
the name your apps use for the container with `POSTROOM_TLS_HOSTS`, e.g. `POSTROOM_TLS_HOSTS=mail.example.test`.

| Service | How to reach Postroom | Supported |
|---|---|---|
| Twilio | HTTPS interception of `api.twilio.com` | `POST /2010-04-01/Accounts/{sid}/Messages.json`: body, media URLs, messaging service, content templates (`ContentSid`, `ContentVariables`) |
| Vonage | `restHost` / `apiHost` option: `http://postroom:8025` (PHP `base_rest_url` / `base_api_url`), or interception of `rest.nexmo.com` and `api.nexmo.com` | SMS API `POST /sms/json` (text and unicode, a message ID for every part), Messages API `POST /v1/messages` with the `sms` channel |
| Amazon SNS | `endpoint` option: `http://postroom:8025` | `Publish` with `PhoneNumber`, sender ID and SMS type attributes; SigV4 is checked with the `ses=` key of `POSTROOM_API_KEYS` |
| GoSMS | `api_base` option of the PHP library: `http://postroom:8025`, or interception of `app.gosms.eu` | OAuth token, `POST /api/v1/messages` and `/api/v1/messages/test`; invalid numbers are reported like GoSMS does |
| Firebase Cloud Messaging | HTTPS interception of `fcm.googleapis.com` and `oauth2.googleapis.com`; any service account key works | HTTP v1 `messages:send` with `token`, `topic` or `condition`, notification, data and the `android`, `apns` and `webpush` overrides, `validate_only` |
| Apple Push Notification service | HTTPS interception of `api.push.apple.com` (and the sandbox and development hosts), HTTP/2 like Apple | `POST /3/device/{token}` with token (JWT) or certificate authentication, `apns-topic`, `apns-push-type` and the other headers |
| Web Push | Subscriptions created in **Settings › SMS and push** or with `POST /api/webpush/subscriptions` | Payloads encrypted with `aes128gcm` or `aesgcm` are decrypted; with the VAPID public key given at creation the signature, audience and expiry are checked |

```js
const vonage = new Vonage(credentials, { restHost: 'http://postroom:8025', apiHost: 'http://postroom:8025' })
const sns = new SNSClient({ region: 'eu-central-1', endpoint: 'http://postroom:8025', credentials })
```

```php
$vonage = new Vonage\Client($credentials, ['base_rest_url' => 'http://postroom:8025', 'base_api_url' => 'http://postroom:8025']);
$goSms = new DigitalCz\GoSms\GoSms(['client_id' => '…', 'client_secret' => '…', 'api_base' => 'http://postroom:8025']);
```

A Web Push subscription created in Postroom is a JSON object with an `endpoint` and `keys`, the same as the one a
browser gives your app. Store it in place of a real one and send to it with any Web Push library:

```bash
curl -X POST http://localhost:8025/api/webpush/subscriptions -H 'Content-Type: application/json' \
  -d '{"label": "Test browser", "applicationServerKey": "<your VAPID public key>", "base": "https://postroom"}'
```

The endpoint uses HTTPS when interception is on, because Web Push libraries such as `web-push` for Node only speak
HTTPS; `base` sets the host name your app uses for Postroom.

Known limits: `firebase-admin` for Node sends `sendEach` and `sendEachForMulticast` over HTTP/2 with a malformed
`:scheme` header that Google accepts but Node's HTTP/2 server rejects; call `getMessaging().enableLegacyHttpTransport()`
in development to send them over HTTP/1.1 (`send` is not affected). Twilio content templates are stored at Twilio, so
the detail shows the template ID and variables instead of the text.

### SMS and push failures

The **Faults** menu works for SMS and push too. **Rejected recipient** simulates an invalid or expired device token
and an undeliverable number, so you can test token cleanup and bounce handling. The recipient filter matches the
phone number, the device token, the FCM topic or the Web Push subscription ID.

| Mode | Twilio | Vonage SMS / Messages | Amazon SNS | GoSMS | Firebase | APNs | Web Push |
|---|---|---|---|---|---|---|---|
| `auth` (invalid key) | 401, code 20003 | status 4 / 401 | `InvalidClientTokenId` 403 | 401 `access_denied` | 401 `THIRD_PARTY_AUTH_ERROR` | 403 `InvalidProviderToken` | 403 |
| `tempfail` (rate limit) | 429, code 20429 | status 1 / 429 | `Throttling` | 429 | 429 `QUOTA_EXCEEDED` | 429 `TooManyRequests` | 429 |
| `reject` (rejected recipient) | 400, code 21211 | status 6 / 422 | `InvalidParameter` | 400 blocked recipients | 404 `UNREGISTERED` | 410 `Unregistered` | 410 |
| `delay` | accepted after the delay | | | | | | |

## API for tests

Wait for a message instead of sleeping:

```bash
curl "http://localhost:8025/api/messages/wait?to=user@example.test&timeout=10000"
```

| Method and path | Description |
|---|---|
| `GET /api/messages?query=&from=&to=&subject=&channel=&since=&limit=&offset=` | List and search (`channel`: `smtp`, `api` or a provider) |
| `GET /api/messages/wait?…&timeout=ms` | First matching message, waiting up to `timeout`; `408` if none arrives |
| `GET /api/messages/:id` | Parsed message (headers, HTML, text, attachments, `api` details for provider API messages) |
| `GET /api/messages/:id/raw` | Original `.eml` |
| `GET /api/messages/:id/report` | Client checks as JSON |
| `GET /api/messages/:id/preview?client=&dark=1&images=none\|local\|all` | Approximate preview HTML |
| `GET /api/messages/:id/attachments/:index` | Attachment download |
| `PATCH /api/messages/:id` | `{"read": true}`, `{"pinned": true}` |
| `DELETE /api/messages/:id`, `DELETE /api/messages?source=&keepPinned=1` | Delete one, all or one project |
| `GET /api/messages/:id/links`, `GET /api/messages/:id/codes` | Links and one-time codes for tests |
| `GET /api/messages/:id/previous`, `GET /api/messages/:id/diff/:other` | Earlier version and a diff against it |
| `POST /api/messages/import?source=&name=` | Import an `.eml` (`message/rfc822`) or HTML (`text/html`) body |
| `PUT /api/messages/:id/baseline`, `DELETE …/baseline` | Set or remove the baseline for the message's subject |
| `GET /api/sources` | Projects with message counts |
| `GET /api/recipients?source=` | Recipients with message counts |
| `POST /api/messages/bulk` | `{"ids": [...], "action": "delete\|read\|unread\|pin\|unpin"}` |
| `GET /api/settings`, `PUT /api/settings` | Retention, extra local hosts, template folders and editor link, stored in the database |
| `POST /api/messages/recheck` | Run all checks again on every message |
| `GET /api/messages/:id/report.md` | Checks as Markdown |
| `POST /api/messages/:id/outlook-fix` | Outlook fixes with every change, the score before and after and what is left (`{"fixes": ["ghost-table", "dpi"]}` limits them; the body may be empty) |
| `GET /api/messages/:id/outlook-fix.html?fixes=…` | Download the fixed HTML |
| `GET /api/messages/:id/template?offset=&length=` | Template lines that most likely produced this part of the HTML, with editor links |
| `GET /api/seznam` | Seznam Email tests and the stored profile |
| `GET /api/seznam/test.eml`, `POST /api/seznam/test/import` | Download the Seznam Email test email, or add it to the inbox |
| `PUT /api/seznam/profile`, `DELETE /api/seznam/profile` | Store (`{"testedAt": "2026-12-06", "results": {"css-at-media": "y"}}`, `y`/`a`/`n`) or delete the profile; rechecks all messages |
| `GET /api/seznam/profile.json` | Export the profile |
| `GET /api/faults`, `PUT /api/faults` | Fault simulation: `{"mode": "off\|auth\|reject\|tempfail\|delay", ...}` |
| `GET /api/events` | Server-sent events: `created`, `deleted`, `updated`, `faults` |
| `GET /api/info`, `GET /api/health` | Metadata and health |

MailHog-compatible endpoints: `GET /api/v2/messages`, `GET /api/v2/search?kind=from|to|containing&query=`,
`GET|DELETE /api/v1/messages`, `GET|DELETE /api/v1/messages/:id`, `GET /api/v1/messages/:id/download`.

## Command line check

Check rendered templates offline, for example before a push. Exit code 1 means issues at the `--fail-on` level
(default `error`) were found:

```bash
docker run --rm -v "$PWD":/work -w /work ghcr.io/tommasv/postroom:0.4 postroom check var/mail/*.html --client outlook-windows,gmail-web
```

Options: `--client <id,...>` limits the clients, `--fail-on error|warning|never`,
`--format text|json|junit|codequality|github` (`--json` is short for `--format json`), `--output <file>` writes the
formatted result to a file and prints the text summary, `--baseline <report.json>` reports and fails only on findings
that are not in an earlier `--format json` result, `--seznam-profile <file.json>` uses a Seznam Email profile exported
from the web UI.
Client ids: `outlook-windows`, `outlook-new`, `outlook-com`, `gmail-web`, `gmail-android`, `gmail-ios`,
`apple-mail-macos`, `apple-mail-ios`, `seznam`.

### In CI

`junit` and `codequality` show the findings in GitLab merge requests (test report and Code Quality widget), `github`
prints annotations for GitHub Actions. With a baseline from the main branch, a merge request fails only on what it
makes worse. A GitLab CI example, where an earlier job renders the templates into `var/mail`:

```yaml
email-check:
  image: ghcr.io/tommasv/postroom:0.4
  script:
    - postroom check var/mail/*.html --format json --output postroom.json --fail-on never
    - postroom check var/mail/*.html --format codequality --output gl-code-quality.json
        $([ -f baseline/postroom.json ] && echo --baseline baseline/postroom.json)
  artifacts:
    when: always
    paths: [postroom.json]
    reports:
      codequality: gl-code-quality.json
```

Store `postroom.json` from the main branch (for example with `needs: [{pipeline: …, artifacts: true}]` or a cache) as
`baseline/postroom.json` to compare with it.

## Live template preview

`postroom watch` imports rendered `.html` (and `.eml`) files into a running Postroom and imports them again on
every save, so the inbox shows client checks while you edit a template. The project is `templates` by default and the
subject is the `<title>` or the file name:

```bash
docker run --rm -v "$PWD/var/mail":/work ghcr.io/tommasv/postroom:0.4 postroom watch /work --url http://host.docker.internal:8025
```

Mark the first good version as the baseline and every save is compared with it.

## PHP test helper

`clients/php/src/PostroomClient.php` (no dependencies; autoloadable through the root `composer.json`):

```php
$inbox = new Postroom\PostroomClient('http://postroom:8025');
$message = $inbox->waitFor(['to' => 'anna@example.test', 'subject' => 'Reset']);
$resetUrl = $inbox->link($message['id'], 'reset');
[$code] = $inbox->codes($message['id']);
$inbox->assertCompatible($message['id'], minScore: 85, clients: ['outlook-windows', 'gmail-web'], noErrors: true);
$inbox->clear('my-project');
```

## Configuration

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
| `POSTROOM_TLS_LISTEN_PORT` | `443` | HTTPS port for [SMS and push interception](#sms-and-push-notifications) inside the container; `off` turns it off |
| `POSTROOM_TLS_HOSTS` | | Extra comma-separated names in the HTTPS certificate for clients that send no host name (SNI), e.g. the container name your apps use |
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

## Running on a server

Postroom is meant for development and test environments: it never delivers anything, but it shows everyone who can
open it every message it received. On a shared or public server:

- Set `POSTROOM_AUTH=user:password`. The web UI and every API endpoint, the MailHog-compatible ones included, then
  ask for these HTTP Basic credentials; only `/api/health` and the provider APIs stay open. Set
  `POSTROOM_API_KEYS` to make the provider APIs accept only your keys. Put HTTPS in front of it
  (any reverse proxy) so the password does not travel in clear text.
- Tools take the credentials in the URL: `new PostroomClient('https://user:password@mail.example.dev')` in PHP and
  `postroom watch … --url https://user:password@mail.example.dev`.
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

## Development

Everything runs in Docker:

```bash
docker compose run --rm dev                    # lint, typecheck, unit tests, build
docker compose --profile test run --rm e2e     # end-to-end tests against an isolated container without internet
docker compose --profile test run --rm e2e-php # the PHP test helper against the same container
docker compose --profile test down
docker compose --profile compat run --rm compat-js  # official JavaScript SDKs of the mail providers
docker compose --profile compat run --rm compat-php # official PHP SDKs of the mail providers
docker compose --profile compat down
```

The compatibility suites install the latest official SDKs when the image is built and then run on the same
internal network, so the SDKs cannot reach the real providers.

The end-to-end tests run Postroom on an internal Docker network without a default route, so they also prove that
it works fully offline. ESLint forbids outbound network clients in `src/`.

To refresh the bundled caniemail data (the only command that downloads anything):

```bash
docker compose run --rm dev npm run caniemail:update
```

## License

MIT. Client support data comes from [caniemail](https://github.com/hteumeuleu/caniemail) by Rémi Parmentier,
MIT licensed, bundled in `resources/caniemail.json` (license in `resources/caniemail.LICENSE`).
