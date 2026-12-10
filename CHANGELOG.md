# Changelog

## Unreleased

- README rewritten for first-time users: a screenshot and animation from a made-up shop, a one-command start, a
  comparison with MailHog, Mailpit, Mailtrap, Litmus and Email on Acid, and the project status. The reference parts
  moved to `docs/`.
- `docker compose --profile demo run --rm demo` regenerates the README screenshots and animation.
- Without `POSTROOM_AUTH`, the web UI and API answer only under IP addresses, names without a dot and the local host
  patterns, so a web page cannot read the inbox through DNS rebinding. `POSTROOM_ALLOWED_HOSTS` adds names, `*`
  turns the check off. A setup that opens Postroom under another name without a password needs this variable.
- Optional SMTP over TLS: `POSTROOM_SMTP_STARTTLS=on` offers STARTTLS on the SMTP port and
  `POSTROOM_SMTPS_LISTEN_PORT` opens a port with implicit TLS, both with a certificate from Postroom's local authority.
  Plain SMTP stays the default.
- The README's `docker run` publishes the ports on `127.0.0.1` only.
- GitHub Actions run the checks, the end-to-end tests and, every week, the official provider SDK suites; a version tag
  publishes the multi-arch image to ghcr.io and the GitHub release.
- `POSTROOM_TLS_HOSTS` adds names to the HTTPS and SMTP certificates served to clients that send no host name (SNI). The
  default certificate no longer carries a container name from a particular setup.

## 0.4.0

- Provider APIs: the official SDKs of Amazon SES (v1 and v2), Mailgun, Postmark, SendGrid, Brevo and Ecomail can
  send to Postroom. Each API answers like the provider, the message lands in the inbox with all checks, and the
  detail shows the API, the returned message ID, template and variables, tags, metadata and the batch. SES requests
  are verified with SigV4 when `POSTROOM_API_KEYS` lists the key. Search with `via:` and `batch:`.
- Fault simulation covers the provider APIs in each provider's error format and adds an invalid key mode (`535`
  over SMTP).
- SMS and push notifications: Twilio, Vonage (SMS and Messages API), Amazon SNS, GoSMS, Firebase Cloud Messaging
  (HTTP v1), Apple Push Notification service and Web Push land in the inbox next to the mail, with the answer their
  SDKs expect. Services whose SDKs have no address setting are reached through HTTPS interception with Postroom's
  own certificate authority. Filter by type or search with `is:sms`, `is:push` and `is:email`.
- SMS detail: phone preview, characters, GSM-7 or UCS-2, billed parts, the characters that switch to UCS-2 with their
  replacements and where each part ends. Push detail: iOS and Android lock screen and browser previews, cut-off text,
  silent messages, payload size, data and the request.
- Fault simulation answers SMS and push requests with each service's error, such as an invalid device token or an
  undeliverable number.

## 0.3.0

- Fix for Outlook: turns the Outlook for Windows findings it can fix safely into Outlook-only markup (tables in
  `<!--[if mso]>` for width, centering and padding, cells for padded buttons, `mso-line-height-rule`, `mso-font-alt`,
  image width attributes, `align="center"` and `PixelsPerInch`), shows every change and the score before and after,
  and lets you copy or download the fixed HTML.
- Outlook for Windows no longer reports `width` and `height` attributes in pixels (the standard way to size tables
  and images for it), only percentages on images; the 120 DPI problem is reported by the PixelsPerInch rule.
- Outlook rules accept a block that sits directly in an Outlook-only table with a width, `align="center"` or padding.
- The Outlook for Windows preview applies the Word engine rules to inline styles (padding only in table cells, widths
  and max-width only where Outlook honours them, CSS image sizes and `margin: auto` ignored, `align` honoured, web
  fonts replaced, `mso-hide: all` hidden), so a missing fallback shows up as a broken layout.
- Czech text checks for Czech and Slovak emails: one-letter words and numbers with units that can end a line, and
  straight quotes.
- `postroom check --format junit|codequality|github` for merge request reports and annotations, `--output` to write
  the result to a file and `--baseline` to report and fail only on findings that are new against an earlier run.
- Find in template: a highlighted finding in the HTML tab finds the template line it most likely comes from in the
  folders set in Settings or `POSTROOM_TEMPLATE_FOLDERS`, with a link that opens it in PhpStorm or another editor.

## 0.2.0

- The HTML tab underlines the exact place of every client finding, with the affected clients and the fix on hover,
  a client and severity filter, keyboard navigation between findings and a formatted view of minified HTML.
- Outlook for Windows rules that depend on the element: padding outside table cells, width, height and max-width,
  `margin: auto`, negative margins, line-height, images without a width attribute, web font fallbacks and the
  PixelsPerInch setting. Markup hidden from Outlook with `<!--[if !mso]><!-->` is no longer reported for it.
- Seznam Email profile: a test email to send to your own mailbox, a checklist for the results, and checks, scores and
  previews based on them; export and import as JSON, `postroom check --seznam-profile`.
- Previews load `cid:` images referenced from CSS (`background-image: url(cid:…)`).

## 0.1.0

First public version.

- SMTP inbox for development (no TLS, any credentials, nothing is ever delivered) with a web UI, live updates,
  search, projects, pins, bulk actions and retention.
- Drop-in replacement for MailHog: same ports and the MailHog v1/v2 HTTP API.
- Client checks for Outlook, Gmail, Apple Mail and Seznam from the bundled caniemail data, approximate previews,
  accessibility, deliverability, subject, plain text, attachment and calendar invite checks.
- Baselines and version comparison, links and one-time codes for tests, SMTP fault simulation.
- `postroom check` and `postroom watch` command line tools, a PHP test helper.
- Optional password protection (`POSTROOM_AUTH`) for running it on a shared server.
