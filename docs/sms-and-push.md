# SMS and push notifications

Postroom also catches text messages and push notifications. Point the official SDK of the SMS provider or push
service at Postroom and the message lands in the same inbox as the mail, with the answer the SDK expects. Nothing
reaches a phone or the provider. Pick **SMS** or **Push** in the type filter, or search with `is:sms`, `is:push`
and `is:email`; the project filter works the same way as for mail.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/push-dark.png">
  <img alt="A push notification on the iOS and Android lock screens with the payload size and a cut-off warning" src="images/push-light.png">
</picture>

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
the name your apps use for the container with `POSTROOM_TLS_HOSTS`, e.g. `POSTROOM_TLS_HOSTS=mail.example.test`. `POSTROOM_TLS_HOSTS`
comes with the next release; 0.4.0 does not have it yet.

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

## SMS and push failures

The **Faults** menu works for SMS and push too. **Rejected recipient** simulates an invalid or expired device token
and an undeliverable number, so you can test token cleanup and bounce handling. The recipient filter matches the
phone number, the device token, the FCM topic or the Web Push subscription ID.

| Mode | Twilio | Vonage SMS / Messages | Amazon SNS | GoSMS | Firebase | APNs | Web Push |
|---|---|---|---|---|---|---|---|
| `auth` (invalid key) | 401, code 20003 | status 4 / 401 | `InvalidClientTokenId` 403 | 401 `access_denied` | 401 `THIRD_PARTY_AUTH_ERROR` | 403 `InvalidProviderToken` | 403 |
| `tempfail` (rate limit) | 429, code 20429 | status 1 / 429 | `Throttling` | 429 | 429 `QUOTA_EXCEEDED` | 429 `TooManyRequests` | 429 |
| `reject` (rejected recipient) | 400, code 21211 | status 6 / 422 | `InvalidParameter` | 400 blocked recipients | 404 `UNREGISTERED` | 410 `Unregistered` | 410 |
| `delay` | accepted after the delay | | | | | | |
