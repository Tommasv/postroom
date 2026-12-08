<?php

declare(strict_types=1);

require __DIR__ . '/vendor/autoload.php';

use Aws\Exception\AwsException;
use Aws\Ses\SesClient;
use Aws\SesV2\SesV2Client;
use Brevo\Brevo;
use Brevo\Exceptions\BrevoApiException;
use Brevo\TransactionalEmails\Requests\SendTransacEmailRequest;
use Brevo\TransactionalEmails\Types\SendTransacEmailRequestAttachmentItem;
use Brevo\TransactionalEmails\Types\SendTransacEmailRequestMessageVersionsItem;
use Brevo\TransactionalEmails\Types\SendTransacEmailRequestMessageVersionsItemToItem;
use Brevo\TransactionalEmails\Types\SendTransacEmailRequestSender;
use Brevo\TransactionalEmails\Types\SendTransacEmailRequestToItem;
use Mailgun\Exception\HttpClientException;
use Mailgun\Mailgun;
use Postmark\Models\PostmarkAttachment;
use Postmark\Models\PostmarkException;
use Postmark\PostmarkClient;
use SendGrid\Mail\Mail;

$base = getenv('POSTROOM_URL') ?: 'http://localhost:8025';
$run = base_convert((string) (int) (microtime(true) * 1000), 10, 36);
$pdf = "%PDF-1.4\n% Postroom test\n";
$failures = 0;

function address(string $name): string
{
    global $run;

    return "php-{$name}-{$run}@example.test";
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

function api(string $path, string $method = 'GET', ?array $body = null): mixed
{
    global $base;

    $context = stream_context_create([
        'http' => [
            'method' => $method,
            'header' => "Content-Type: application/json\r\n",
            'content' => $body === null ? '' : json_encode($body),
            'ignore_errors' => true,
        ],
    ]);
    $response = file_get_contents($base . $path, false, $context);

    return $response === '' || $response === false ? null : json_decode($response, true);
}

function received(string $recipient): ?array
{
    $summary = api('/api/messages/wait?timeout=5000&to=' . rawurlencode($recipient));

    return isset($summary['id']) ? api('/api/messages/' . $summary['id']) : null;
}

function all(string $part): array
{
    return api('/api/messages?limit=50&to=' . rawurlencode($part))['messages'] ?? [];
}

function faults(string $mode): void
{
    api('/api/faults', 'PUT', [
        'mode' => $mode,
        'probability' => 1,
        'recipient' => '',
    ]);
}

function failure(callable $action): ?array
{
    try {
        $result = $action();

        return is_array($result) && isset($result['error']) ? [
            'class' => 'array',
            'status' => $result['error'],
        ] : null;
    } catch (Throwable $exception) {
        return [
            'class' => (new ReflectionClass($exception))->getShortName(),
            'status' => match (true) {
                $exception instanceof AwsException => $exception->getStatusCode(),
                $exception instanceof PostmarkException => $exception->getHttpStatusCode(),
                $exception instanceof BrevoApiException => $exception->getCode(),
                default => $exception->getCode(),
            },
            'code' => match (true) {
                $exception instanceof AwsException => $exception->getAwsErrorCode(),
                $exception instanceof PostmarkException => $exception->getPostmarkApiErrorCode(),
                default => null,
            },
            'message' => substr($exception->getMessage(), 0, 160),
        ];
    }
}

function withFaults(string $label, callable $send, array $expectations): void
{
    foreach ($expectations as $mode => $expected) {
        faults($mode);
        $error = failure($send);
        faults('off');
        check($error !== null && $expected($error), "{$label}: fault \"{$mode}\" surfaces as the provider error", $error);
    }
}

function ses(): void
{
    global $base, $pdf, $run;

    $config = static fn (string $secret = 'postroom-example-secret'): array => [
        'region' => 'eu-central-1',
        'version' => 'latest',
        'endpoint' => $base,
        'credentials' => [
            'key' => 'AKIAPOSTROOMEXAMPLE',
            'secret' => $secret,
        ],
    ];
    $ses = new SesClient($config());
    $to = address('ses1');
    $sent = $ses->sendEmail([
        'Source' => 'Obchod <shop@example.test>',
        'Destination' => [
            'ToAddresses' => [$to],
        ],
        'Message' => [
            'Subject' => [
                'Data' => 'Potvrzení objednávky',
                'Charset' => 'UTF-8',
            ],
            'Body' => [
                'Html' => [
                    'Data' => '<p>Děkujeme</p>',
                    'Charset' => 'UTF-8',
                ],
            ],
        ],
        'Tags' => [[
            'Name' => 'type',
            'Value' => 'order',
        ]],
    ]);
    $message = received($to);

    check(($message['api']['messageId'] ?? null) === $sent['MessageId'] && $message['subject'] === 'Potvrzení objednávky',
        'SES v1 sendEmail is stored with the returned MessageId', $message['api'] ?? null);

    $rawTo = address('ses1-raw');

    $ses->sendRawEmail([
        'RawMessage' => [
            'Data' => "From: shop@example.test\r\nTo: {$rawTo}\r\nSubject: Raw PHP\r\n\r\nHello",
        ],
    ]);
    check((received($rawTo)['api']['operation'] ?? null) === 'SendRawEmail', 'SES v1 sendRawEmail is stored');

    $ses->createTemplate([
        'Template' => [
            'TemplateName' => "php-welcome-{$run}",
            'SubjectPart' => 'Vítejte, {{name}}',
            'HtmlPart' => '<p>Ahoj {{name}}</p>',
        ],
    ]);

    $templateTo = address('ses1-template');

    $ses->sendTemplatedEmail([
        'Source' => 'shop@example.test',
        'Destination' => [
            'ToAddresses' => [$templateTo],
        ],
        'Template' => "php-welcome-{$run}",
        'TemplateData' => json_encode([
            'name' => 'Jana',
        ]),
    ]);
    check((received($templateTo)['subject'] ?? null) === 'Vítejte, Jana', 'SES v1 renders a template created via the SDK');

    $bulk = $ses->sendBulkTemplatedEmail([
        'Source' => 'shop@example.test',
        'Template' => "php-welcome-{$run}",
        'DefaultTemplateData' => json_encode([
            'name' => 'všichni',
        ]),
        'Destinations' => [[
            'Destination' => [
                'ToAddresses' => [address('ses1-bulk-a')],
            ],
        ], [
            'Destination' => [
                'ToAddresses' => [address('ses1-bulk-b')],
            ],
        ]],
    ]);

    check(count($bulk['Status']) === 2 && count(all('php-ses1-bulk-')) === 2,
        'SES v1 sendBulkTemplatedEmail stores each destination');

    $bad = failure(static fn () => (new SesClient($config('wrong')))->sendEmail([
        'Source' => 'shop@example.test',
        'Destination' => [
            'ToAddresses' => [address('ses1-bad')],
        ],
        'Message' => [
            'Subject' => [
                'Data' => 'x',
            ],
            'Body' => [
                'Text' => [
                    'Data' => 'x',
                ],
            ],
        ],
    ]));

    check(($bad['code'] ?? null) === 'SignatureDoesNotMatch', 'SES v1 verifies the SigV4 signature', $bad);

    withFaults('SES v1', static fn () => $ses->sendEmail([
        'Source' => 'shop@example.test',
        'Destination' => [
            'ToAddresses' => [address('ses1-fault')],
        ],
        'Message' => [
            'Subject' => [
                'Data' => 'x',
            ],
            'Body' => [
                'Text' => [
                    'Data' => 'x',
                ],
            ],
        ],
    ]), [
        'auth' => static fn (array $error) => $error['code'] === 'InvalidClientTokenId',
        'tempfail' => static fn (array $error) => $error['code'] === 'Throttling',
        'reject' => static fn (array $error) => $error['code'] === 'MessageRejected',
    ]);

    $v2 = new SesV2Client($config());
    $v2To = address('ses2');
    $v2Sent = $v2->sendEmail([
        'FromEmailAddress' => 'shop@example.test',
        'Destination' => [
            'ToAddresses' => [$v2To],
        ],
        'Content' => [
            'Simple' => [
                'Subject' => [
                    'Data' => 'Faktura',
                ],
                'Body' => [
                    'Text' => [
                        'Data' => 'Faktura v příloze',
                    ],
                ],
                'Attachments' => [[
                    'FileName' => 'faktura.pdf',
                    'ContentType' => 'application/pdf',
                    'RawContent' => $pdf,
                ]],
            ],
        ],
        'EmailTags' => [[
            'Name' => 'campaign',
            'Value' => 'invoice',
        ]],
    ]);
    $v2Message = received($v2To);

    check(($v2Message['api']['messageId'] ?? null) === $v2Sent['MessageId']
        && ($v2Message['attachments'][0]['filename'] ?? null) === 'faktura.pdf',
        'SES v2 sendEmail keeps the attachment and MessageId', $v2Message['api'] ?? null);

    $v2->createEmailTemplate([
        'TemplateName' => "php-reset-{$run}",
        'TemplateContent' => [
            'Subject' => 'Reset pro {{name}}',
            'Text' => 'Kód {{code}}',
        ],
    ]);

    $result = $v2->sendBulkEmail([
        'FromEmailAddress' => 'shop@example.test',
        'DefaultContent' => [
            'Template' => [
                'TemplateName' => "php-reset-{$run}",
                'TemplateData' => json_encode([
                    'name' => 'x',
                    'code' => '0',
                ]),
            ],
        ],
        'BulkEmailEntries' => array_map(static fn (string $suffix): array => [
            'Destination' => [
                'ToAddresses' => [address("ses2-bulk-{$suffix}")],
            ],
            'ReplacementEmailContent' => [
                'ReplacementTemplate' => [
                    'ReplacementTemplateData' => json_encode([
                        'name' => $suffix,
                        'code' => "{$suffix}1",
                    ]),
                ],
            ],
        ], ['a', 'b']),
    ]);

    check(count($result['BulkEmailEntryResults']) === 2 && count(all('php-ses2-bulk-')) === 2,
        'SES v2 sendBulkEmail stores each entry');

    $v2Bad = failure(static fn () => (new SesV2Client($config('wrong')))->sendEmail([
        'FromEmailAddress' => 'shop@example.test',
        'Destination' => [
            'ToAddresses' => [address('ses2-bad')],
        ],
        'Content' => [
            'Raw' => [
                'Data' => "Subject: x\r\n\r\nx",
            ],
        ],
    ]));

    check(($v2Bad['code'] ?? null) === 'InvalidSignatureException' && $v2Bad['status'] === 403,
        'SES v2 verifies the SigV4 signature', $v2Bad);

    withFaults('SES v2', static fn () => $v2->sendEmail([
        'FromEmailAddress' => 'shop@example.test',
        'Destination' => [
            'ToAddresses' => [address('ses2-fault')],
        ],
        'Content' => [
            'Simple' => [
                'Subject' => [
                    'Data' => 'x',
                ],
                'Body' => [
                    'Text' => [
                        'Data' => 'x',
                    ],
                ],
            ],
        ],
    ]), [
        'auth' => static fn (array $error) => $error['code'] === 'UnrecognizedClientException',
        'tempfail' => static fn (array $error) => $error['code'] === 'TooManyRequestsException',
        'reject' => static fn (array $error) => $error['code'] === 'MessageRejected',
    ]);
}

function mailgun(): void
{
    global $base, $pdf;

    $mg = Mailgun::create('key-example', $base);
    $to = address('mailgun');
    $sent = $mg->messages()->send('mg.example.test', [
        'from' => 'Obchod <shop@mg.example.test>',
        'to' => $to,
        'subject' => 'Mailgun PHP',
        'html' => '<p>Ahoj</p>',
        'o:tag' => ['welcome'],
        'v:user-id' => '42',
        'attachment' => [[
            'fileContent' => $pdf,
            'filename' => 'invoice.pdf',
        ]],
    ]);
    $message = received($to);

    check(($message['api']['messageId'] ?? null) === $sent->getId() && $sent->getMessage() === 'Queued. Thank you.',
        'Mailgun messages()->send is stored with the returned id', $message['api'] ?? null);
    check(($message['api']['tags'][0] ?? null) === 'welcome' && ($message['api']['metadata']['user-id'] ?? null) === '42'
        && ($message['attachments'][0]['filename'] ?? null) === 'invoice.pdf',
        'Mailgun keeps tags, variables and attachments', $message['api'] ?? null);

    $mimeTo = address('mailgun-mime');

    $mg->messages()->sendMime('mg.example.test', [$mimeTo],
        "From: shop@mg.example.test\r\nTo: {$mimeTo}\r\nSubject: MIME PHP\r\n\r\nHello", []);
    check((received($mimeTo)['api']['operation'] ?? null) === 'messages.mime', 'Mailgun sendMime is stored');

    $bad = failure(static fn () => Mailgun::create('wrong', $base)->messages()->send('mg.example.test', [
        'from' => 'shop@mg.example.test',
        'to' => address('mailgun-bad'),
        'subject' => 'x',
        'text' => 'x',
    ]));

    check(($bad['status'] ?? null) === 401, 'Mailgun rejects a wrong API key', $bad);

    withFaults('Mailgun', static fn () => $mg->messages()->send('mg.example.test', [
        'from' => 'shop@mg.example.test',
        'to' => address('mailgun-fault'),
        'subject' => 'x',
        'text' => 'x',
    ]), [
        'auth' => static fn (array $error) => $error['status'] === 401,
        'tempfail' => static fn (array $error) => $error['status'] === 429,
        'reject' => static fn (array $error) => $error['status'] === 400,
    ]);
}

function postmark(): void
{
    global $base, $pdf;

    PostmarkClient::$BASE_URL = $base;

    $client = new PostmarkClient('postmark-example-token');
    $to = address('postmark');
    $sent = $client->sendEmail('shop@example.test', $to, 'Postmark PHP', '<p>Ahoj</p>', 'Ahoj', 'welcome', true, null,
        null, null, ['X-Order-Id' => '1001'], [PostmarkAttachment::fromRawData($pdf, 'invoice.pdf', 'application/pdf')],
        null, ['userId' => '42'], 'outbound');
    $message = received($to);

    check(($message['api']['messageId'] ?? null) === $sent->MessageID && ($message['api']['tags'][0] ?? null) === 'welcome'
        && ($message['attachments'][0]['filename'] ?? null) === 'invoice.pdf',
        'Postmark sendEmail is stored with the returned MessageID, tag and attachment', $message['api'] ?? null);

    $templateTo = address('postmark-template');

    $client->sendEmailWithTemplate('shop@example.test', $templateTo, 'welcome', [
        'name' => 'Jana',
    ]);
    check((received($templateTo)['api']['template']['id'] ?? null) === 'welcome',
        'Postmark sendEmailWithTemplate keeps the alias and model');

    $batch = $client->sendEmailBatch(array_map(static fn (string $suffix): array => [
        'From' => 'shop@example.test',
        'To' => address("postmark-batch-{$suffix}"),
        'Subject' => "Batch {$suffix}",
        'TextBody' => 'x',
    ], ['a', 'b']));

    check(count($batch) === 2 && count(all('php-postmark-batch-')) === 2, 'Postmark sendEmailBatch stores each message');

    $bad = failure(static fn () => (new PostmarkClient('wrong'))->sendEmail('shop@example.test',
        address('postmark-bad'), 'x', null, 'x'));

    check(($bad['status'] ?? null) === 401, 'Postmark rejects a wrong server token', $bad);

    withFaults('Postmark', static fn () => $client->sendEmail('shop@example.test', address('postmark-fault'), 'x',
        null, 'x'), [
        'auth' => static fn (array $error) => $error['status'] === 401,
        'tempfail' => static fn (array $error) => $error['status'] === 429,
        'reject' => static fn (array $error) => $error['status'] === 422 && $error['code'] === 406,
    ]);
}

function sendgrid(): void
{
    global $base, $pdf;

    $client = static fn (string $key = 'SG.example') => new SendGrid($key, [
        'host' => $base,
    ]);
    $mail = static function (string $to, string $subject): Mail {
        $mail = new Mail();

        $mail->setFrom('shop@example.test', 'Obchod');
        $mail->addTo($to);
        $mail->setSubject($subject);
        $mail->addContent('text/html', '<p>Ahoj</p>');

        return $mail;
    };
    $to = address('sendgrid');
    $email = $mail($to, 'SendGrid PHP');

    $email->addCategory('welcome');
    $email->addCustomArg('userId', '42');
    $email->addAttachment(base64_encode($pdf), 'application/pdf', 'invoice.pdf', 'attachment');

    $response = $client()->send($email);
    $message = received($to);
    $messageId = '';

    foreach ($response->headers() as $line) {
        if (stripos($line, 'x-message-id:') === 0) {
            $messageId = trim(substr($line, 13));
        }
    }

    check($response->statusCode() === 202 && $messageId !== ''
        && str_starts_with($message['api']['messageId'] ?? '', $messageId)
        && ($message['api']['metadata']['userId'] ?? null) === '42'
        && ($message['attachments'][0]['filename'] ?? null) === 'invoice.pdf',
        'SendGrid send answers 202 with X-Message-Id and keeps custom args and attachment', $message['api'] ?? null);

    $template = new Mail();

    $template->setFrom('shop@example.test');
    $template->setTemplateId('d-0123456789abcdef');
    $template->addTo(address('sendgrid-tpl'), null, [
        'name' => 'Jana',
    ]);

    $client()->send($template);
    check((received(address('sendgrid-tpl'))['api']['template']['variables']['name'] ?? null) === 'Jana',
        'SendGrid keeps the dynamic template data');

    $bad = $client('SG.wrong')->send($mail(address('sendgrid-bad'), 'x'));

    check($bad->statusCode() === 401, 'SendGrid rejects a wrong API key', $bad->statusCode());

    foreach (['auth' => 401, 'tempfail' => 429, 'reject' => 400] as $mode => $status) {
        faults($mode);
        $code = $client()->send($mail(address('sendgrid-fault'), 'x'))->statusCode();
        faults('off');
        check($code === $status, "SendGrid: fault \"{$mode}\" surfaces as the provider error", $code);
    }
}

function brevo(): void
{
    global $base, $pdf;

    $client = static fn (string $key = 'xkeysib-example') => new Brevo(apiKey: $key, options: [
        'baseUrl' => "{$base}/v3",
        'maxRetries' => 0,
    ]);
    $to = address('brevo');
    $request = static fn (string $to, array $extra = []) => new SendTransacEmailRequest([
        'sender' => new SendTransacEmailRequestSender([
            'email' => 'shop@example.test',
            'name' => 'Obchod',
        ]),
        'to' => [new SendTransacEmailRequestToItem([
            'email' => $to,
        ])],
        'subject' => 'Ahoj {{params.name}}',
        'htmlContent' => '<p>Ahoj {{ params.name }}</p>',
        ...$extra,
    ]);
    $sent = $client()->transactionalEmails->sendTransacEmail($request($to, [
        'params' => [
            'name' => 'Jano',
        ],
        'tags' => ['welcome'],
        'attachment' => [new SendTransacEmailRequestAttachmentItem([
            'name' => 'invoice.pdf',
            'content' => base64_encode($pdf),
        ])],
    ]));
    $message = received($to);

    check(($message['api']['messageId'] ?? null) === $sent?->messageId && ($message['subject'] ?? null) === 'Ahoj Jano'
        && ($message['attachments'][0]['filename'] ?? null) === 'invoice.pdf',
        'Brevo sendTransacEmail is stored with the returned messageId, params and attachment', $message['api'] ?? null);

    $versions = $client()->transactionalEmails->sendTransacEmail($request(address('brevo-batch-x'), [
        'messageVersions' => array_map(static fn (string $suffix) => new SendTransacEmailRequestMessageVersionsItem([
            'to' => [new SendTransacEmailRequestMessageVersionsItemToItem([
                'email' => address("brevo-batch-{$suffix}"),
            ])],
            'params' => [
                'name' => $suffix,
            ],
        ]), ['a', 'b']),
    ]));

    check(count($versions?->messageIds ?? []) === 2 && count(all('php-brevo-batch-')) === 2,
        'Brevo messageVersions store one message per version');

    $bad = failure(static fn () => $client('wrong')->transactionalEmails->sendTransacEmail($request(address('brevo-bad'))));

    check(($bad['status'] ?? null) === 401, 'Brevo rejects a wrong API key', $bad);

    withFaults('Brevo', static fn () => $client()->transactionalEmails->sendTransacEmail(
        $request(address('brevo-fault')),
    ), [
        'auth' => static fn (array $error) => $error['status'] === 401,
        'tempfail' => static fn (array $error) => $error['status'] === 429,
        'reject' => static fn (array $error) => $error['status'] === 400,
    ]);
}

function ecomail(): void
{
    global $base, $pdf;

    $client = static fn (string $key = 'ecomail-example') => new Ecomail($key, Ecomail::JSONArray, $base);
    $to = address('ecomail');
    $sent = $client()->sendTransactionalEmail([
        'message' => [
            'subject' => 'Objednávka *|order|*',
            'from_name' => 'Obchod',
            'from_email' => 'shop@example.test',
            'reply_to' => 'help@example.test',
            'html' => '<p>Číslo objednávky *|order|*</p>',
            'to' => [[
                'email' => $to,
                'name' => 'Jana',
                'cc' => address('ecomail-cc'),
            ]],
            'global_merge_vars' => [[
                'name' => 'order',
                'content' => '1001',
            ]],
            'attachments' => [[
                'type' => 'application/pdf',
                'name' => 'invoice.pdf',
                'content' => base64_encode($pdf),
            ]],
            'options' => [
                'click_tracking' => true,
            ],
        ],
    ]);
    $message = received($to);

    check(($sent['results']['total_accepted_recipients'] ?? null) === 1 && ($message['subject'] ?? null) === 'Objednávka 1001'
        && ($message['attachments'][0]['filename'] ?? null) === 'invoice.pdf' && ($message['channel'] ?? null) === 'ecomail',
        'Ecomail sendTransactionalEmail is stored with merge tags and attachment', [$sent, $message['api'] ?? null]);

    $templateTo = address('ecomail-template');

    $client()->sendTransactionalTemplate([
        'message' => [
            'template_id' => 12,
            'subject' => 'Šablona',
            'from_name' => 'Obchod',
            'from_email' => 'shop@example.test',
            'to' => [[
                'email' => $templateTo,
            ]],
            'global_merge_vars' => [[
                'name' => 'name',
                'content' => 'Jana',
            ]],
        ],
    ]);
    check((received($templateTo)['api']['template']['variables']['name'] ?? null) === 'Jana',
        'Ecomail sendTransactionalTemplate keeps the template id and merge vars');

    $bad = $client('wrong')->sendTransactionalEmail([
        'message' => [
            'subject' => 'x',
            'from_name' => 'x',
            'from_email' => 'shop@example.test',
            'text' => 'x',
            'to' => [[
                'email' => address('ecomail-bad'),
            ]],
        ],
    ]);

    check(($bad['error'] ?? null) === 401, 'Ecomail rejects a wrong API key', $bad);

    foreach (['auth' => 401, 'tempfail' => 429] as $mode => $status) {
        faults($mode);
        $result = $client()->sendTransactionalEmail([
            'message' => [
                'subject' => 'x',
                'from_name' => 'x',
                'from_email' => 'shop@example.test',
                'text' => 'x',
                'to' => [[
                    'email' => address('ecomail-fault'),
                ]],
            ],
        ]);
        faults('off');
        check(($result['error'] ?? null) === $status, "Ecomail: fault \"{$mode}\" surfaces as the provider error", $result);
    }

    faults('reject');
    $rejected = $client()->sendTransactionalEmail([
        'message' => [
            'subject' => 'x',
            'from_name' => 'x',
            'from_email' => 'shop@example.test',
            'text' => 'x',
            'to' => [[
                'email' => address('ecomail-reject'),
            ]],
        ],
    ]);
    faults('off');
    check(($rejected['results']['total_rejected_recipients'] ?? null) === 1,
        'Ecomail: fault "reject" reports a rejected recipient', $rejected);
}

foreach (['ses', 'mailgun', 'postmark', 'sendgrid', 'brevo', 'ecomail'] as $suite) {
    echo "# {$suite}\n";

    try {
        $suite();
    } catch (Throwable $exception) {
        $failures++;
        echo "not ok - {$suite} crashed: " . get_class($exception) . ': ' . $exception->getMessage() . "\n";
    }
}

faults('off');
echo $failures === 0 ? "# all PHP SDK checks passed\n" : "# {$failures} PHP SDK checks failed\n";
exit($failures === 0 ? 0 : 1);
