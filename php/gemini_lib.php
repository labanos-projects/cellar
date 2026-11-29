<?php
// Shared Gemini helpers for scan.php and prices.php. Not served directly (.htaccess).
require_once __DIR__ . '/ai_config.php';

function gemini_ready() {
    return GEMINI_API_KEY !== '' && strpos(GEMINI_API_KEY, '%%') === false;
}

// POST models/<model>:generateContent. Returns [http code, decoded body|null, curl error].
function gemini_call($payload) {
    $url = GEMINI_API_BASE . '/models/' . rawurlencode(GEMINI_MODEL) . ':generateContent';
    $json = json_encode($payload);
    $headers = ['Content-Type: application/json', 'x-goog-api-key: ' . GEMINI_API_KEY];
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $json, CURLOPT_HTTPHEADER => $headers,
                                CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 85, CURLOPT_CONNECTTIMEOUT => 10]);
        $raw = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);
    } else {
        $ctx = stream_context_create(['http' => ['method' => 'POST', 'header' => implode("\r\n", $headers),
                                                 'content' => $json, 'timeout' => 85, 'ignore_errors' => true]]);
        $raw = @file_get_contents($url, false, $ctx);
        $code = 0;
        foreach ($http_response_header ?? [] as $h) if (preg_match('#^HTTP/\S+ (\d+)#', $h, $m)) $code = (int)$m[1];
        $err = $raw === false ? 'request failed' : '';
    }
    return [$code, $raw === false ? null : json_decode($raw, true), $err];
}

// Ask for JSON matching $schema. Tries the current responseFormat config first and falls back
// to responseMimeType + responseJsonSchema, then (with tools, if structured output is refused)
// to plain text with JSON parsed out of it. Returns [decoded array, full response]; fail()s on error.
// $soft: on an API error return [null, $res] instead of failing the request (for best-effort lookups).
function gemini_json($parts, $schema, $tools = null, $soft = false) {
    $base = ['thinkingConfig' => ['thinkingLevel' => 'LOW']];
    $configs = [
        $base + ['responseFormat' => ['text' => ['mimeType' => 'APPLICATION_JSON', 'schema' => $schema]]],
        $base + ['responseMimeType' => 'application/json', 'responseJsonSchema' => $schema],
    ];
    if ($tools) $configs[] = $base; // last resort: free text, JSON asked for in the prompt
    $msg = '';
    foreach ($configs as $i => $cfg) {
        $payload = ['contents' => [['role' => 'user', 'parts' => $parts]], 'generationConfig' => $cfg];
        if ($tools) $payload['tools'] = $tools;
        [$code, $res, $err] = gemini_call($payload);
        $msg = $res['error']['message'] ?? '';
        $last = $i === count($configs) - 1;
        if ($code === 400 && !$last && preg_match('/responseFormat|responseJsonSchema|Unknown name|Invalid JSON payload|not supported|tool/i', $msg)) continue;
        break;
    }
    if ($code !== 200 || !$res) {
        error_log("gemini: HTTP $code $err " . substr($msg, 0, 300));
        if ($soft) return [null, $res ?: []];
        fail(502, $code === 429 ? 'Gemini rate limit or quota reached — try again in a minute.'
               : ($code === 400 || $code === 403 ? 'Gemini rejected the request: ' . substr($msg, 0, 160)
               : 'Couldn’t reach Gemini — try again.'));
    }
    $cand = $res['candidates'][0] ?? null;
    $text = '';
    foreach ($cand['content']['parts'] ?? [] as $p) {
        if (!empty($p['thought'])) continue;
        if (isset($p['text'])) $text .= $p['text'];
    }
    $text = trim(preg_replace('/^```(?:json)?|```$/m', '', $text));
    $data = json_decode($text, true);
    if (!is_array($data) && preg_match('/\{.*\}/s', $text, $m)) $data = json_decode($m[0], true);
    if (!is_array($data)) {
        error_log('gemini: unreadable output, finishReason=' . ($cand['finishReason'] ?? ($res['promptFeedback']['blockReason'] ?? 'unknown')));
        return [null, $res];
    }
    return [$data, $res];
}
