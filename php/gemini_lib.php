<?php
// Shared Gemini helpers for scan.php and prices.php. Not served directly (.htaccess).
require_once __DIR__ . '/ai_config.php';

function gemini_ready() {
    return GEMINI_API_KEY !== '' && strpos(GEMINI_API_KEY, '%%') === false;
}

// POST models/<model>:generateContent. Returns [http code, decoded body|null, curl error].
// A rate limit or overload (429/500/503) that comes back quickly is retried twice (after 5 s and 12 s),
// so a burst of lookups doesn't simply give up. Slow failures aren't retried (the request's time budget).
function gemini_call($payload) {
    foreach ([0, 5, 12] as $wait) {
        if ($wait) { sleep($wait); gemini_stat('wait_ms', $wait * 1000); }
        $t = microtime(true);
        [$code, $res, $err] = gemini_call_once($payload);
        $ms = (int)round((microtime(true) - $t) * 1000);
        gemini_stat('calls', 1); gemini_stat('call_ms', $ms);
        $GLOBALS['GEMINI_STATS']['codes'][] = $code;
        $u = $res['usageMetadata'] ?? [];
        gemini_stat('thoughts_tokens', (int)($u['thoughtsTokenCount'] ?? 0));
        gemini_stat('output_tokens', (int)($u['candidatesTokenCount'] ?? 0));
        gemini_stat('input_tokens', (int)($u['promptTokenCount'] ?? 0));
        if (!in_array($code, [429, 500, 503], true) || microtime(true) - $t > 20) break;
        error_log("gemini: HTTP $code, retrying");
    }
    return [$code, $res, $err];
}

// Timing/usage of this request's Gemini calls (for scan.php's `timing` and a Server-Timing header).
$GLOBALS['GEMINI_STATS'] = ['calls' => 0, 'call_ms' => 0, 'wait_ms' => 0, 'thoughts_tokens' => 0,
                            'output_tokens' => 0, 'input_tokens' => 0, 'codes' => []];
function gemini_stat($k, $n) { $GLOBALS['GEMINI_STATS'][$k] += $n; }

// Structured output (responseFormat / responseJsonSchema) got very slow on 2026-12-01: a one-field schema took
// ~20 s against ~2 s for the same prompt without it, so scans and price lookups ran past the 85 s timeout.
// Off for now: the schema goes into the prompt and JSON mode is used instead; answers are parsed and
// normalised as before. Check with features.php?action=gemini&gen=1 and switch back when it's quick again.
const GEMINI_STRUCTURED = false;

// Which generationConfig shape the API accepts (index into gemini_json()'s $configs),
// remembered per tools/no-tools so a refused shape costs a round trip once a day, not on every call.
function gemini_cfg_cache($key, $set = null) {
    $f = __DIR__ . '/uploads/gemini_cfg.json';
    $c = @json_decode((string)@file_get_contents($f), true) ?: [];
    if ($set === null) return (isset($c[$key]) && $c[$key]['at'] > time() - 86400) ? (int)$c[$key]['i'] : 0;
    if (($c[$key]['i'] ?? -1) === $set && $c[$key]['at'] > time() - 3600) return $set;
    $c[$key] = ['i' => $set, 'at' => time()];
    if (is_dir(dirname($f))) @file_put_contents($f, json_encode($c), LOCK_EX);
    return $set;
}

// Health check: the model's metadata (GET models/<model>) — no tokens, not billed. Says whether the key
// and model name work, plus which generationConfig shapes are remembered.
function gemini_ping() {
    $t = microtime(true);
    $ch = curl_init(GEMINI_API_BASE . '/models/' . rawurlencode(GEMINI_MODEL));
    curl_setopt_array($ch, [CURLOPT_HTTPHEADER => ['x-goog-api-key: ' . GEMINI_API_KEY], CURLOPT_RETURNTRANSFER => true,
                            CURLOPT_TIMEOUT => 15, CURLOPT_CONNECTTIMEOUT => 10]);
    $raw = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    $res = json_decode((string)$raw, true);
    return ['model' => GEMINI_MODEL, 'key_set' => gemini_ready(), 'http' => $code, 'ms' => (int)round((microtime(true) - $t) * 1000),
            'error' => $res['error']['message'] ?? ($err ?: null), 'found' => $res['name'] ?? null,
            'cfg' => @json_decode((string)@file_get_contents(__DIR__ . '/uploads/gemini_cfg.json'), true)];
}

function gemini_call_once($payload) {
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
// $thinking: Gemini thinkingLevel (MINIMAL | LOW | MEDIUM | HIGH).
function gemini_json($parts, $schema, $tools = null, $soft = false, $thinking = 'LOW') {
    $base = ['thinkingConfig' => ['thinkingLevel' => $thinking]];
    if (GEMINI_STRUCTURED) {
        $configs = [
            $base + ['responseFormat' => ['text' => ['mimeType' => 'APPLICATION_JSON', 'schema' => $schema]]],
            $base + ['responseMimeType' => 'application/json', 'responseJsonSchema' => $schema],
        ];
        if ($tools) $configs[] = $base; // last resort: free text, JSON asked for in the prompt
    } else {
        // Schema in the prompt; JSON mode without a schema, else free text (JSON is picked out of it below).
        $parts[] = ['text' => "Answer only with one JSON object (no code fences, no text around it) matching this JSON schema; "
                            . "fill every required property:\n" . json_encode($schema, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)];
        $configs = [$base + ['responseMimeType' => 'application/json'], $base];
    }
    $msg = '';
    $ckey = ($tools ? 'tools' : 'plain') . (GEMINI_STRUCTURED ? '' : '-noschema');
    $start = min(gemini_cfg_cache($ckey), count($configs) - 1);
    foreach ($configs as $i => $cfg) {
        if ($i < $start) continue;
        $payload = ['contents' => [['role' => 'user', 'parts' => $parts]], 'generationConfig' => $cfg];
        if ($tools) $payload['tools'] = $tools;
        [$code, $res, $err] = gemini_call($payload);
        $msg = $res['error']['message'] ?? '';
        $last = $i === count($configs) - 1;
        if ($code === 400 && !$last && preg_match('/responseFormat|responseJsonSchema|Unknown name|Invalid JSON payload|not supported|tool/i', $msg)) continue;
        if ($code === 200) gemini_cfg_cache($ckey, $i);
        break;
    }
    // A shape we skipped may have become supported again: the cache entry expires after a day.
    if ($code === 400 && $start > 0) gemini_cfg_cache($ckey, 0);
    if ($code !== 200 || !$res) {
        $secs = (int)round($GLOBALS['GEMINI_STATS']['call_ms'] / 1000);
        error_log("gemini: HTTP $code after {$secs}s $err " . substr($msg, 0, 300));
        if ($soft) return [null, $res ?: []];
        // Say what went wrong, so a screenshot of the error is enough to tell a timeout from an outage.
        fail(502, $code === 429 ? 'Gemini rate limit or quota reached — try again in a minute.'
               : ($code === 400 || $code === 403 ? 'Gemini rejected the request: ' . substr($msg, 0, 160)
               : ($code === 0 ? "Gemini didn’t answer in time ({$secs} s) — try again."
               : "Couldn’t reach Gemini (HTTP $code" . ($msg !== '' ? ': ' . substr($msg, 0, 120) : '') . ') — try again.')));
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

// ── Whisky ───────────────────────────────────────────────────────────────────────
// Whisky releases differ by age, strength, bottled year, cask and bottler, so lookups describe
// the exact bottling. $w: producer (distillery), name, bottler, spirit_type, region, country,
// vintage (distilled year, 0 = unknown), bottled_year, age_years, alcohol_pct, cask, cask_no, edition.
function is_spirit($w) { return ($w['kind'] ?? '') === 'spirit' || ($w['style'] ?? '') === 'whisky'; }

// "Springbank 15 years" (+ " bottled by Cadenhead's") — short, for search phrases.
function spirit_name($w) {
    $n = trim(($w['producer'] ?? '') . ' ' . ($w['name'] ?? ''));
    $age = (float)($w['age_years'] ?? 0);
    if ($age && !preg_match('/\b' . preg_quote(rtrim(rtrim(number_format($age, 1, '.', ''), '0'), '.'), '/') . '\b/', $n)) {
        $n .= ' ' . rtrim(rtrim(number_format($age, 1, '.', ''), '0'), '.') . ' years';
    }
    if (!empty($w['bottler'])) $n .= " (bottled by {$w['bottler']})";
    return $n;
}

// Every detail we have, one per line, for the prompt.
function spirit_details($w) {
    $num = fn($x) => rtrim(rtrim(number_format((float)$x, 1, '.', ''), '0'), '.');
    $lines = [
        'Distillery' => $w['producer'] ?? '',
        'Name' => $w['name'] ?? '',
        'Bottled by' => !empty($w['bottler']) ? "{$w['bottler']} (independent bottling)" : 'the distillery itself (official bottling)',
        'Type' => $w['spirit_type'] ?? '',
        'Origin' => implode(', ', array_filter([$w['region'] ?? '', $w['country'] ?? ''])),
        'Age' => (float)($w['age_years'] ?? 0) ? $num($w['age_years']) . ' years' : 'no age statement known',
        'Distilled' => (int)($w['vintage'] ?? 0) ?: '',
        'Bottled' => (int)($w['bottled_year'] ?? 0) ?: '',
        'Strength' => (float)($w['alcohol_pct'] ?? 0) ? $num($w['alcohol_pct']) . '% ABV' : '',
        'Cask' => $w['cask'] ?? '',
        'Cask no.' => $w['cask_no'] ?? '',
        'Edition / series' => $w['edition'] ?? '',
    ];
    $out = [];
    foreach ($lines as $k => $v) if ((string)$v !== '') $out[] = "- $k: $v";
    return implode("\n", $out);
}

// Non-Scotch whisky (Danish, Japanese, Irish …) is mostly sold at home and by the distillery itself,
// so point the search there first. Empty for Scotland / unknown.
function spirit_where($w) {
    $c = trim((string)($w['country'] ?? ''));
    if ($c === '' || strcasecmp($c, 'Scotland') === 0) return '';
    return "This is a whisky from $c: check whisky shops in $c and the distillery's own webshop first"
         . (strcasecmp($c, 'Denmark') === 0 ? ' (Danish shops show prices in DKK incl. moms)' : '') . ". ";
}
