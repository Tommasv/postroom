# Postroom

A local inbox for development that catches your app's emails, SMS and push notifications and shows how each email
will fare in Outlook, Gmail and Apple Mail: a drop-in replacement for MailHog with client checks built in.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/compatibility-dark.png">
  <img alt="An order confirmation in Postroom with its compatibility score and the problems found for each mail client" src="docs/images/compatibility-light.png">
</picture>

```bash
docker run -d --name postroom \
    -p 127.0.0.1:1025:1025 -p 127.0.0.1:8025:8025 \
    -v postroom-data:/app/data ghcr.io/tommasv/postroom:0.4
```

Point your app's SMTP settings at `localhost:1025` and open <http://localhost:8025>.

![An app places an order, the confirmation email appears in Postroom and its Outlook and Gmail findings open](docs/images/demo.gif)

## What it does

- **Catches everything, sends nothing.** SMTP on port 1025 with MailHog's relaxed behaviour and its v1/v2 HTTP API,
  plus the HTTP APIs of Amazon SES, Mailgun, Postmark, SendGrid, Brevo and Ecomail, so their official SDKs can send
  to it. No relay, no forwarding, no telemetry; link and image checks run offline.
- **Client checks.** A compatibility score per client and a list of the HTML and CSS features each one does not
  support, based on [caniemail](https://www.caniemail.com) data, with extra rules for classic Outlook for Windows.
  The HTML view underlines the exact property, selector or tag and suggests a fix.
- **Fix for Outlook.** One click adds Outlook-only markup for the problems it can fix safely and shows the score before
  and after.
- **Previews** per client and width, with dark mode, blocked images, Gmail clipping and an approximation of Outlook's
  Word engine, VML included.
- **More checks**: links to development hosts, accessibility, plain-text part, attachments, subject, preview text,
  deliverability headers and calendar invites.
- **SMS and push notifications** from Twilio, Vonage, Amazon SNS, GoSMS, Firebase Cloud Messaging, Apple Push
  Notification service and Web Push land in the same inbox, with phone and lock screen previews.
- **For tests and CI**: wait for a message over the API, read links and one-time codes, simulate provider errors and
  rate limits, and run `postroom check` on rendered templates in a pipeline.

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/html-findings-dark.png">
        <img alt="The HTML source with every unsupported property underlined" src="docs/images/html-findings-light.png">
      </picture>
      <p align="center">Findings in the HTML source</p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/outlook-fix-dark.png">
        <img alt="The Fix for Outlook dialog with the score before and after and the fixes it applies" src="docs/images/outlook-fix-light.png">
      </picture>
      <p align="center">Fix for Outlook</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/outlook-preview-dark.png">
        <img alt="An approximate preview of the email in classic Outlook for Windows" src="docs/images/outlook-preview-light.png">
      </picture>
      <p align="center">Approximate Outlook preview</p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/sms-dark.png">
        <img alt="An SMS with its encoding, billed parts and the characters that make it longer" src="docs/images/sms-light.png">
      </picture>
      <p align="center">SMS with encoding and billed parts</p>
    </td>
  </tr>
</table>

The full list is in [Features](docs/features.md).

## Quick start

Run the published image (amd64 and arm64):

```bash
docker run -d --name postroom \
    -p 127.0.0.1:1025:1025 -p 127.0.0.1:8025:8025 \
    -v postroom-data:/app/data ghcr.io/tommasv/postroom:0.4
```

- SMTP: `localhost:1025`, plain SMTP, any or no credentials. From another container on the same user-defined Docker
  network use `postroom:1025`. STARTTLS and SMTPS can be turned on, see [SMTP over TLS](docs/configuration.md#smtp-over-tls).
- Web UI and API: <http://localhost:8025>
- The ports are published on `127.0.0.1` only, so nobody else on your network can read your mail. To share it, see
  [Running on a server](docs/configuration.md#running-on-a-server).

Send a test email without an app:

```bash
cat > hello.eml <<'EOF'
From: shop@example.test
To: jane@example.test
Subject: Hello
Content-Type: text/html

<p style="margin:auto">Hello from the shop</p>
EOF
curl smtp://localhost:1025 --mail-from shop@example.test --mail-rcpt jane@example.test \
    --upload-file hello.eml
```

Or from a clone, with Docker Compose (builds the image locally):

```bash
docker compose up -d
docker compose run --rm dev npm run sample -- postroom:1025
```

Stop and remove it with `docker rm -f postroom` and `docker volume rm postroom-data`.

## How it compares

Postroom is for development and test environments: it never delivers anything and shows every message to everyone
who can open it. It is not a sending service and not a replacement for testing in real clients before a big campaign.

| | Postroom | [MailHog](https://github.com/mailhog/MailHog) | [Mailpit](https://mailpit.axllent.org) | [Mailtrap Email Sandbox](https://mailtrap.io/email-sandbox/) | [Litmus](https://www.litmus.com/email-testing), [Email on Acid](https://www.emailonacid.com) |
|---|---|---|---|---|---|
| Runs on your machine, free | Yes, MIT | Yes, MIT | Yes, MIT | No, hosted service with a free plan | No, paid hosted services |
| Catches mail over SMTP | Yes | Yes | Yes | Yes | — |
| Release or relay to a real server | No, by design | Yes | Yes | Forwarding, not on the free plan | — |
| HTML and CSS client support check | Yes, caniemail plus Outlook rules | No | Yes, caniemail | Yes | Yes |
| Screenshots from real clients | No, approximate previews only | No | No | Paid add-on | Yes, 100+ clients and devices |
| Spam filter score | No | No | Yes, SpamAssassin or Rspamd | Yes, SpamAssassin | Yes (Email on Acid: Premium plan) |
| Link check | Offline: flags development hosts and `http://` | No | Yes, checks that links respond | Not stated | — |
| MailHog API | Yes, v1 and v2 | Yes | Not stated | Not stated | — |
| Provider HTTP APIs (SES, Mailgun, Postmark, SendGrid, Brevo, Ecomail) | Yes, their official SDKs | No | No | Its own sending API | — |
| SMS and push notifications | Yes | No | No | Not stated | — |
| POP3 | No | No | Yes | Not stated | — |
| Latest release | 0.4.0, December 2026 | 1.0.1, August 2020 | 1.34.1, November 2026 | Hosted | Hosted |

Compared on 9 December 2026 from each project's own README, documentation and pricing page. Litmus is now part of
Validity, and Email on Acid is moving into Mailgun Inspect. "Not stated" and "—" mean the documentation does not say;
if something here is wrong or out of date, please open an issue.

Choose Mailpit if you need a spam score, POP3 or relaying mail out. Use Litmus or Email on Acid when you need
screenshots from real clients. Postroom is for catching everything an app sends locally and fixing client problems
while you build the template.

## Documentation

- [Features](docs/features.md): every check, the clients, Seznam Email and how accurate the results are
- [Provider APIs](docs/provider-apis.md): SES, Mailgun, Postmark, SendGrid, Brevo and Ecomail, and fault simulation
- [SMS and push notifications](docs/sms-and-push.md): Twilio, Vonage, Amazon SNS, GoSMS, Firebase, APNs, Web Push
- [API for tests](docs/api.md): endpoints, the MailHog-compatible API and the PHP test helper
- [Command line check](docs/cli.md): `postroom check` in CI and `postroom watch` for live template preview
- [Configuration](docs/configuration.md): environment variables and running it on a shared server
- [Development](docs/development.md): tests, compatibility suites and how the screenshots are made
- [Changelog](CHANGELOG.md)

## Project status

Postroom is a personal project. I mainly fix and build what I use myself, but bug reports and pull requests are
welcome. It is written with the help of AI and covered by unit, end-to-end and SDK compatibility tests.

## License

MIT. Client support data comes from [caniemail](https://github.com/hteumeuleu/caniemail) by Rémi Parmentier,
MIT licensed, bundled in `resources/caniemail.json` (license in `resources/caniemail.LICENSE`).

## Related tools

Other local development tools from the same author:

- [hayloft](https://github.com/Tommasv/hayloft): S3-compatible object storage for local development and tests, with a
  file browser and a live request log.
- [strata](https://github.com/Tommasv/strata): a local database studio with one-click database states and a rule-based
  query advisor.
- [docket](https://github.com/Tommasv/docket): a background job queue that needs nothing but PostgreSQL, with a
  dashboard and a SQL protocol.
- [source-cascade](https://github.com/Tommasv/source-cascade): query several unreliable sources in order, fall back on
  outages and keep the provenance of every answer.
