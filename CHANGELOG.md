# Changelog

## Unreleased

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
