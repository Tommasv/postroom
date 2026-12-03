<?php

declare(strict_types=1);

require __DIR__ . '/../../clients/php/src/DeadletterClient.php';

use Deadletter\DeadletterClient;

function check(bool $condition, string $message): void
{
    if (! $condition) {
        fwrite(STDERR, "FAIL: {$message}\n");
        exit(1);
    }

    echo "ok - {$message}\n";
}

function sendMail(string $host, int $port, string $to, string $subject, string $html): void
{
    $socket = fsockopen($host, $port, $errorCode, $errorMessage, 5);
    $read = static fn (): string => (string) fgets($socket);
    $command = static function (string $line) use ($socket, $read): string {
        fwrite($socket, $line . "\r\n");

        do {
            $response = $read();
        } while (isset($response[3]) && $response[3] === '-');

        return $response;
    };

    $read();
    $command('EHLO php-client.example.test');
    $command('MAIL FROM:<app@example.test>');
    $command("RCPT TO:<{$to}>");
    $command('DATA');
    $command(implode("\r\n", [
        'From: App <app@example.test>',
        "To: {$to}",
        "Subject: {$subject}",
        'X-Deadletter-Project: php-suite',
        'Content-Type: text/html; charset=utf-8',
        '',
        $html,
        '.',
    ]));
    $command('QUIT');
    fclose($socket);
}

[$smtpHost, $smtpPort] = explode(':', getenv('DEADLETTER_SMTP') ?: 'localhost:1025');
$client = new DeadletterClient(getenv('DEADLETTER_URL') ?: 'http://localhost:8025');
$recipient = 'php-' . bin2hex(random_bytes(4)) . '@example.test';

sendMail($smtpHost, (int) $smtpPort, $recipient, 'Reset your password',
    '<p>Your code is 518204.</p><a href="https://app.example.test/reset?token=abc">Reset password</a>');

$message = $client->waitFor(['to' => $recipient]);

check($message['subject'] === 'Reset your password', 'waitFor returns the message');
check($message['source'] === 'php-suite', 'project header sets the source');
check($client->link($message['id'], 'Reset') === 'https://app.example.test/reset?token=abc', 'link() finds the link');
check($client->codes($message['id']) === ['518204'], 'codes() finds the one-time code');
check(isset($client->report($message['id'])['clients']), 'report() returns client checks');

check($client->assertCompatible($message['id'], minScore: 50)['score'] >= 50, 'assertCompatible passes a good mail');

try {
    $client->assertCompatible($message['id'], minScore: 101);
    check(false, 'assertCompatible fails below the minimum score');
} catch (RuntimeException $exception) {
    check(str_contains($exception->getMessage(), 'below 101'), 'assertCompatible fails below the minimum score');
}

$client->clear('php-suite');
check($client->messages(['source' => 'php-suite']) === [], 'clear() removes the project messages');

try {
    $client->waitFor(['to' => 'nobody@example.test'], 300);
    check(false, 'waitFor times out');
} catch (RuntimeException) {
    check(true, 'waitFor times out');
}
