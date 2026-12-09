# API for tests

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

# PHP test helper

`clients/php/src/PostroomClient.php` (no dependencies; autoloadable through the root `composer.json`):

```php
$inbox = new Postroom\PostroomClient('http://postroom:8025');
$message = $inbox->waitFor(['to' => 'anna@example.test', 'subject' => 'Reset']);
$resetUrl = $inbox->link($message['id'], 'reset');
[$code] = $inbox->codes($message['id']);
$inbox->assertCompatible($message['id'], minScore: 85, clients: ['outlook-windows', 'gmail-web'], noErrors: true);
$inbox->clear('my-project');
```
