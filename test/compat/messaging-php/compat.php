<?php

declare(strict_types=1);

require __DIR__ . '/vendor/autoload.php';

use Aws\Exception\AwsException;
use Aws\Sns\SnsClient;
use DigitalCz\GoSms\GoSms;
use Google\Service\Exception as GoogleException;
use Google\Service\FirebaseCloudMessaging;
use Google\Service\FirebaseCloudMessaging\SendMessageRequest;
use Minishlink\WebPush\Subscription;
use Minishlink\WebPush\VAPID;
use Minishlink\WebPush\WebPush;
use Pushok\AuthProvider\Token;
use Pushok\Client as ApnsClient;
use Pushok\Notification;
use Pushok\Payload;
use Pushok\Payload\Alert;
use Twilio\Exceptions\RestException;
use Twilio\Rest\Client as TwilioClient;
use Vonage\Client as VonageClient;
use Vonage\Client\Credentials\Basic;
use Vonage\Client\Exception\RequestException as VonageRequestException;
use Vonage\Messages\Channel\SMS\SMSText;
use Vonage\SMS\Message\SMS;

$base = getenv('POSTROOM_URL') ?: 'http://localhost:8025';
$run = substr((string) (int) (microtime(true) * 1000), -6);
$failures = 0;
$sequence = 0;

function phone(): string
{
    global $run, $sequence;

    return '+42073' . $run . str_pad((string) $sequence++, 2, '0', STR_PAD_LEFT);
}

function deviceToken(): string
{
    global $run, $sequence;

    return str_pad($run . str_pad((string) $sequence++, 4, '0', STR_PAD_LEFT), 64, 'b');
}

function check(bool $condition, string $message, mixed $detail = null): void
{
    global $failures;

    if ($condition) {
        echo "ok - {$message}\n";

        return;
    }

    $failures++;
    echo "not ok - {$message}" . ($detail === null ? '' : ' (' . json_encode($detail) . ')') . "\n";
}

function api(string $method, string $path, ?array $body = null): ?array
{
    global $base;

    $context = stream_context_create([
        'http' => [
            'method' => $method,
            'header' => "content-type: application/json\r\n",
            'content' => $body === null ? '' : json_encode($body),
            'ignore_errors' => true,
        ],
    ]);
    $response = file_get_contents($base . $path, false, $context);

    return $response === '' ? null : json_decode($response, true);
}

function received(string $recipient): ?array
{
    $summary = api('GET', '/api/messages/wait?to=' . rawurlencode($recipient) . '&timeout=5000');

    return isset($summary['id']) ? api('GET', '/api/messages/' . $summary['id']) : null;
}

function faults(string $mode): void
{
    api('PUT', '/api/faults', [
        'mode' => $mode,
        'probability' => 1,
        'recipient' => '',
    ]);
}

function failure(string $mode, callable $action): ?Throwable
{
    faults($mode);

    try {
        $action();

        return null;
    } catch (Throwable $error) {
        return $error;
    } finally {
        faults('off');
    }
}

function step(string $name, callable $action): void
{
    global $failures;

    try {
        $action();
    } catch (Throwable $error) {
        $failures++;
        echo "not ok - {$name} threw " . get_class($error) . ': ' . $error->getMessage() . "\n";
    }
}

step('Twilio', function (): void {
    $client = new TwilioClient('AC00000000000000000000000000000000', 'postroom-token');
    $to = phone();
    $message = $client->messages->create($to, [
        'from' => '+15005550006',
        'body' => 'Kód pro přihlášení: 123456',
    ]);

    check(str_starts_with($message->sid, 'SM') && $message->status === 'queued', 'Twilio: SDK gets a message SID');
    check((received($to)['channel'] ?? null) === 'twilio', 'Twilio: captured');

    $rejected = failure('reject', fn () => $client->messages->create(phone(), [
        'from' => '+15005550006',
        'body' => 'x',
    ]));

    check($rejected instanceof RestException && $rejected->getCode() === 21211, 'Twilio: rejected number error',
        $rejected?->getMessage());
});

step('Vonage', function () use ($base): void {
    $client = new VonageClient(new Basic('postroom', 'postroom-secret'), [
        'base_rest_url' => $base,
        'base_api_url' => $base,
    ]);
    $to = substr(phone(), 1);
    $sent = $client->sms()->send(new SMS($to, 'Postroom', 'Vonage from PHP'));

    check($sent->current()->getStatus() === 0 && $sent->current()->getMessageId() !== '', 'Vonage SMS API: accepted');
    check((received($to)['channel'] ?? null) === 'vonage', 'Vonage SMS API: captured');

    $messagesTo = substr(phone(), 1);
    $result = $client->messages()->send(new SMSText($messagesTo, 'Postroom', 'Messages API from PHP'));

    check(isset($result['message_uuid']), 'Vonage Messages API: message UUID', $result);
    check((received($messagesTo)['channel'] ?? null) === 'vonage', 'Vonage Messages API: captured');

    $denied = failure('auth', fn () => $client->sms()->send(new SMS(substr(phone(), 1), 'Postroom', 'x')));

    check($denied instanceof VonageRequestException && $denied->getCode() === 4, 'Vonage SMS API: invalid key error',
        $denied?->getMessage());
});

step('AWS SNS', function () use ($base): void {
    $sns = new SnsClient([
        'region' => 'eu-central-1',
        'version' => 'latest',
        'endpoint' => $base,
        'credentials' => [
            'key' => 'AKIAPOSTROOMEXAMPLE',
            'secret' => 'postroom-example-secret',
        ],
    ]);
    $to = phone();
    $result = $sns->publish([
        'PhoneNumber' => $to,
        'Message' => 'SNS from PHP',
    ]);

    check(preg_match('/^[0-9a-f-]{36}$/', (string) $result['MessageId']) === 1, 'SNS: message ID');
    check((received($to)['channel'] ?? null) === 'sns', 'SNS: captured');

    $limited = failure('tempfail', fn () => $sns->publish([
        'PhoneNumber' => phone(),
        'Message' => 'x',
    ]));

    check($limited instanceof AwsException && $limited->getAwsErrorCode() === 'Throttling', 'SNS: throttling error',
        $limited?->getMessage());
});

step('GoSMS', function () use ($base): void {
    $goSms = new GoSms([
        'client_id' => 'postroom_client',
        'client_secret' => 'postroom-secret',
        'api_base' => $base,
    ]);
    $to = phone();
    $sent = $goSms->messages()->create([
        'message' => 'Dobrý den, zásilka je na cestě.',
        'recipients' => [$to, 'not-a-number'],
        'channel' => 1,
    ]);

    check(str_starts_with($sent->link(), 'api/v1/messages/') && $sent->recipients->invalid === ['not-a-number'],
        'GoSMS: message link and invalid recipients', $sent->toArray());
    check((received($to)['channel'] ?? null) === 'gosms', 'GoSMS: captured');

    $test = $goSms->messages()->test([
        'message' => 'Dobrý den, zásilka je na cestě.',
        'recipients' => phone(),
        'channel' => 1,
    ]);

    check($test->stats->hasDiacritics === true, 'GoSMS: test endpoint reports diacritics');

    $blocked = failure('reject', fn () => $goSms->messages()->create([
        'message' => 'x',
        'recipients' => phone(),
        'channel' => 1,
    ]));

    check($blocked !== null && str_contains($blocked->getMessage(), 'Blocked recipients'), 'GoSMS: blocked recipient',
        $blocked?->getMessage());
});

step('Firebase Cloud Messaging', function (): void {
    $key = openssl_pkey_new([
        'private_key_type' => OPENSSL_KEYTYPE_RSA,
        'private_key_bits' => 2048,
    ]);
    openssl_pkey_export($key, $pem);

    $client = new Google\Client();
    $client->setAuthConfig([
        'type' => 'service_account',
        'project_id' => 'postroom-test',
        'private_key_id' => 'postroom',
        'private_key' => $pem,
        'client_email' => 'firebase-adminsdk@postroom-test.iam.gserviceaccount.com',
        'client_id' => '1',
        'token_uri' => 'https://oauth2.googleapis.com/token',
    ]);
    $client->addScope(FirebaseCloudMessaging::FIREBASE_MESSAGING);

    $fcm = new FirebaseCloudMessaging($client);
    $token = 'fcm-php-' . deviceToken();
    $sent = $fcm->projects_messages->send('projects/postroom-test', new SendMessageRequest([
        'message' => [
            'token' => $token,
            'notification' => [
                'title' => 'Objednávka odeslána',
                'body' => 'Vaše objednávka 1234 je na cestě.',
            ],
            'data' => [
                'orderId' => '1234',
            ],
        ],
    ]));

    check(str_starts_with((string) $sent->getName(), 'projects/postroom-test/messages/'), 'FCM: message name');
    check((received($token)['push']['views']['android']['title'] ?? null) === 'Objednávka odeslána',
        'FCM: captured');

    $gone = failure('reject', fn () => $fcm->projects_messages->send('projects/postroom-test', new SendMessageRequest([
        'message' => [
            'token' => 'fcm-php-gone',
            'notification' => [
                'title' => 'x',
            ],
        ],
    ])));

    check($gone instanceof GoogleException && $gone->getCode() === 404, 'FCM: unregistered token error',
        $gone?->getMessage());
});

step('APNs', function (): void {
    $key = openssl_pkey_new([
        'private_key_type' => OPENSSL_KEYTYPE_EC,
        'curve_name' => 'prime256v1',
    ]);
    openssl_pkey_export($key, $pem);

    $auth = Token::create([
        'key_id' => 'ABC123DEFG',
        'team_id' => 'DEF123GHIJ',
        'app_bundle_id' => 'com.example.app',
        'private_key_content' => $pem,
        'private_key_secret' => null,
    ]);
    $payload = Payload::create()
        ->setAlert(Alert::create()->setTitle('Nová zpráva')->setBody('Dorazila nová zpráva od Anny.'))
        ->setBadge(1)
        ->setSound('default')
        ->setCustomValue('conversation', '42');
    $token = deviceToken();
    $client = new ApnsClient($auth, false);

    $client->addNotification(new Notification($payload, $token));
    $response = $client->push()[0];

    check($response->getStatusCode() === 200 && $response->getApnsId() !== null, 'APNs: notification accepted',
        $response->getErrorReason());
    check((received($token)['push']['views']['ios']['title'] ?? null) === 'Nová zpráva', 'APNs: captured');

    faults('tempfail');
    $client->addNotification(new Notification($payload, deviceToken()));
    $limited = $client->push()[0];
    faults('off');

    check($limited->getStatusCode() === 429 && $limited->getErrorReason() === 'TooManyRequests',
        'APNs: rate limit error', $limited->getErrorReason());
});

step('Web Push', function (): void {
    $vapid = VAPID::createVapidKeys();
    $label = 'php-browser-' . deviceToken();
    $created = api('POST', '/api/webpush/subscriptions', [
        'label' => $label,
        'applicationServerKey' => $vapid['publicKey'],
    ]);
    $webPush = new WebPush([
        'VAPID' => [
            'subject' => 'mailto:dev@example.test',
            'publicKey' => $vapid['publicKey'],
            'privateKey' => $vapid['privateKey'],
        ],
    ]);
    $subscription = Subscription::create($created['subscription'] + [
        'contentEncoding' => 'aes128gcm',
    ]);
    $report = $webPush->sendOneNotification($subscription, json_encode([
        'title' => 'Web Push z PHP',
        'body' => 'Šifrováno aes128gcm',
    ]));

    check($report->isSuccess(), 'Web Push: accepted', $report->getReason());
    check((received($label)['push']['views']['web']['body'] ?? null) === 'Šifrováno aes128gcm',
        'Web Push: decrypted');

    faults('reject');
    $gone = $webPush->sendOneNotification($subscription, 'x');
    faults('off');

    check($gone->isSubscriptionExpired(), 'Web Push: expired subscription', $gone->getReason());
});

echo $failures === 0 ? "All messaging compatibility checks passed\n" : "{$failures} checks failed\n";
exit($failures === 0 ? 0 : 1);
