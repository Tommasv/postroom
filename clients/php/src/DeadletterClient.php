<?php

declare(strict_types=1);

namespace Deadletter;

use RuntimeException;

final class DeadletterClient
{
    public function __construct(
        private readonly string $baseUrl = 'http://dep--deadletter:8025',
        private readonly int $timeoutSeconds = 30,
    ) {
    }

    public function waitFor(array $filter, int $timeoutMs = 10000, ?string $since = null): array
    {
        $query = $filter + ['timeout' => (string) $timeoutMs] + ($since === null ? [] : ['since' => $since]);
        [$status, $body] = $this->request('GET', '/api/messages/wait?' . http_build_query($query));

        if ($status === 408) {
            throw new RuntimeException(
                'No message matching ' . json_encode($filter) . " arrived within {$timeoutMs} ms.",
            );
        }

        return $this->decode($status, $body);
    }

    public function messages(array $filter = [], int $limit = 50): array
    {
        return $this->get('/api/messages?' . http_build_query($filter + ['limit' => (string) $limit]))['messages'];
    }

    public function message(string $id): array
    {
        return $this->get('/api/messages/' . rawurlencode($id));
    }

    public function links(string $id): array
    {
        return $this->get('/api/messages/' . rawurlencode($id) . '/links');
    }

    public function link(string $id, string $contains): string
    {
        foreach ($this->links($id) as $link) {
            if (str_contains($link['url'], $contains) || str_contains($link['text'], $contains)) {
                return $link['url'];
            }
        }

        throw new RuntimeException("Message {$id} has no link containing \"{$contains}\".");
    }

    public function codes(string $id): array
    {
        return array_column($this->get('/api/messages/' . rawurlencode($id) . '/codes'), 'code');
    }

    public function report(string $id): array
    {
        return $this->get('/api/messages/' . rawurlencode($id) . '/report');
    }

    public function assertCompatible(
        string $id,
        int $minScore = 0,
        array $clients = [],
        bool $noErrors = false,
        array $ignore = [],
    ): array {
        $report = $this->report($id);
        $problems = [];

        if ($report['score'] !== null && $report['score'] < $minScore) {
            $problems[] = "overall score {$report['score']} % is below {$minScore} %";
        }

        foreach ($report['clients'] as $client) {
            if ($clients !== [] && ! in_array($client['id'], $clients, true)) {
                continue;
            }

            if ($clients !== [] && $client['score'] !== null && $client['score'] < $minScore) {
                $problems[] = "{$client['name']} score {$client['score']} % is below {$minScore} %";
            }

            if (! $noErrors) {
                continue;
            }

            foreach ($client['issues'] as $issue) {
                if ($issue['severity'] === 'error' && ! in_array($issue['slug'], $ignore, true)) {
                    $line = $issue['locations'][0]['line'] ?? '?';
                    $problems[] = "{$client['name']}: {$issue['title']} is not supported (line {$line})";
                }
            }
        }

        if ($noErrors) {
            foreach ($report['general'] as $issue) {
                if ($issue['severity'] === 'error' && ! in_array($issue['id'], $ignore, true)) {
                    $problems[] = $issue['title'];
                }
            }
        }

        if ($problems !== []) {
            throw new RuntimeException("Email {$id} is not compatible enough:\n- " . implode("\n- ", $problems));
        }

        return $report;
    }

    public function delete(string $id): void
    {
        $this->request('DELETE', '/api/messages/' . rawurlencode($id));
    }

    public function clear(?string $source = null): void
    {
        $query = $source === null ? '' : '?' . http_build_query(['source' => $source]);

        $this->request('DELETE', '/api/messages' . $query);
    }

    private function get(string $path): array
    {
        return $this->decode(...$this->request('GET', $path));
    }

    private function request(string $method, string $path): array
    {
        $context = stream_context_create([
            'http' => [
                'method' => $method,
                'ignore_errors' => true,
                'timeout' => $this->timeoutSeconds,
            ],
        ]);
        $body = @file_get_contents(rtrim($this->baseUrl, '/') . $path, false, $context);

        if ($body === false) {
            throw new RuntimeException("Deadletter is not reachable at {$this->baseUrl}.");
        }

        $statusLine = $http_response_header[0] ?? '';

        return [(int) (explode(' ', $statusLine)[1] ?? 0), $body];
    }

    private function decode(int $status, string $body): array
    {
        if ($status >= 400) {
            throw new RuntimeException("Deadletter returned HTTP {$status}: {$body}");
        }

        return json_decode($body, true, flags: JSON_THROW_ON_ERROR);
    }
}
