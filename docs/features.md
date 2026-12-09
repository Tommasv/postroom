# Features

Everything Postroom shows for a message. The [README](../README.md) has the short version.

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
  Postroom; templates, tags, metadata and batches show in the message (see [Provider APIs](provider-apis.md)).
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

## Clients

| Client | Data |
|---|---|
| Outlook for Windows (classic) | caniemail `outlook/windows` |
| New Outlook for Windows | caniemail `outlook/outlook-com` (proxy: it uses the Outlook.com engine) |
| Outlook.com | caniemail `outlook/outlook-com` |
| Gmail web, Android, iOS | caniemail `gmail/*` (Google accounts) |
| Apple Mail macOS, iOS | caniemail `apple-mail/*` |
| Seznam Email | no public data exists; general safety rules, or your own test (see below) |

## Seznam Email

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

## How accurate is it?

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
