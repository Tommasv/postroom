# Changelog

## 0.1.0

First public version.

- SMTP inbox for development (no TLS, any credentials, nothing is ever delivered) with a web UI, live updates,
  search, projects, pins, bulk actions and retention.
- Drop-in replacement for MailHog: same ports and the MailHog v1/v2 HTTP API.
- Client checks for Outlook, Gmail, Apple Mail and Seznam from the bundled caniemail data, approximate previews,
  accessibility, deliverability, subject, plain text, attachment and calendar invite checks.
- Baselines and version comparison, links and one-time codes for tests, SMTP fault simulation.
- `deadletter check` and `deadletter watch` command line tools, a PHP test helper.
- Optional password protection (`DEADLETTER_AUTH`) for running it on a shared server.
