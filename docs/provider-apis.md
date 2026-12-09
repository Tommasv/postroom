# Provider APIs

Apps that send mail through a provider's HTTP API instead of SMTP can point the provider's official SDK at Postroom.
Postroom answers the way the provider does (status code, message ID, error format), stores the message in the same
inbox with all checks, and marks which API it came through. It never forwards anything to the provider.

All APIs live on the web port, so the address is the same for every provider: `http://localhost:8025` on your
machine, `http://postroom:8025` from another container on the same Docker network. Any key is accepted unless you
list keys in `POSTROOM_API_KEYS` (see [Configuration](configuration.md)); `POSTROOM_AUTH` does not apply to these
endpoints, they check the provider's own key instead.

What the message detail shows on top of a normal email: the API and operation, the message ID the app got back, the
provider template and its variables, tags, metadata (custom variables and arguments), sending options and, for one
request that sends to many recipients, its place in the batch with a link to the whole batch. Search with
`via:ses`, `via:mailgun`, … (`via:api` for all of them, `via:smtp` for the rest) and `batch:<id>`.

Templates stored at the provider are not available to Postroom: such a message has no body and the detail shows the
template name and variables. Templates that come with the request are filled in: SES inline templates and templates
created through the SES API (`CreateTemplate`, `CreateEmailTemplate`), Brevo `{{params.x}}`, Mailgun
`%recipient.x%`, SendGrid substitutions and Ecomail `*|x|*` merge tags (simple variables, no conditions or loops).

## Amazon SES (v1 and v2)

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

## Mailgun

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

## Postmark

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

## SendGrid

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

## Brevo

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

## Ecomail

| | |
|---|---|
| Endpoint | `http://localhost:8025` instead of `https://api2.ecomailapp.cz` |
| Key | Any `key`, or one of `POSTROOM_API_KEYS=ecomail=…` |
| Supported | `POST /transactional/send-message` and `/transactional/send-template` (merge tags, cc and bcc, attachments, options) |

```php
$ecomail = new Ecomail('local-key', Ecomail::JSONArray, 'http://postroom:8025');
```

Ecomail has no official JavaScript library; call the same endpoint with `fetch` and the `key` header.

## Testing failures

The **Faults** menu (or `PUT /api/faults`) makes every API answer with the provider's own error, so the SDK throws
the exception your app has to handle:

| Mode | SES v1 / v2 | Mailgun | Postmark | SendGrid | Brevo | Ecomail | SMTP |
|---|---|---|---|---|---|---|---|
| `auth` (invalid key) | `InvalidClientTokenId` / `UnrecognizedClientException` 403 | 401 | 401, code 10 | 401 | 401 `unauthorized` | 401 | 535 |
| `tempfail` (rate limit) | `Throttling` / `TooManyRequestsException` | 429 | 429 | 429 | 429 | 429 | 451 |
| `reject` (rejected recipient) | `MessageRejected` | 400 | 422, code 406 | 400 | 400 | `total_rejected_recipients` | 550 |
| `delay` | accepted after the delay | | | | | | |

In bulk requests (SES bulk, Postmark batch) a rejected recipient is reported per entry, as the provider does.
