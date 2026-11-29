<?php
// Label pictures: storing your own photos, and finding a picture of a bottle on the web
// (producer or shop page) to link to. Not served directly (.htaccess).
//
// Linked pictures are never copied to our server: we keep the picture's address and the page
// it was found on (shown as a credit), and the app loads it from there.

// ── Your own photos ──────────────────────────────────────────────────────────
// Validates an uploaded JPEG/PNG/WebP and stores it under uploads/labels/<sha1>.<ext>.
// Returns [public URL, mime, ext]; fail()s on bad input.
function store_label_photo($bin) {
    if (!$bin) fail(400, 'image (base64) required');
    if (strlen($bin) > 6 * 1024 * 1024) fail(413, 'Photo is too large — max 6 MB');
    $info = @getimagesizefromstring($bin);
    $types = [IMAGETYPE_JPEG => ['image/jpeg', 'jpg'], IMAGETYPE_PNG => ['image/png', 'png'], IMAGETYPE_WEBP => ['image/webp', 'webp']];
    if (!$info || !isset($types[$info[2]])) fail(400, 'Photo must be a JPEG, PNG or WebP image');
    [$mime, $ext] = $types[$info[2]];
    $dir = __DIR__ . '/uploads/labels';
    if (!is_dir($dir)) @mkdir($dir, 0755, true);
    $name = sha1($bin) . '.' . $ext;
    $url = null;
    if (is_dir($dir) && (is_file("$dir/$name") || @file_put_contents("$dir/$name", $bin) !== false)) {
        $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
        $base  = rtrim(dirname($_SERVER['SCRIPT_NAME']), '/');
        $url = ($https ? 'https' : 'http') . '://' . $_SERVER['HTTP_HOST'] . "$base/uploads/labels/$name";
    }
    return [$url, $mime, $ext];
}

// ── Fetching other people's pages safely ────────────────────────────────────
// Only public http(s) hosts (no internal addresses), redirects followed by hand and re-checked,
// a hard cap on bytes and time. Returns ['code', 'body', 'url', 'type'] or null.
function public_host($host) {
    if (defined('CELLAR_TEST_ALLOW_LOCAL') && in_array($host, ['127.0.0.1', 'localhost'], true)) return true; // local tests only
    if ($host === '' || preg_match('/(^|\.)(localhost|local|internal)$/i', $host)) return false;
    $ips = filter_var($host, FILTER_VALIDATE_IP) ? [$host] : (gethostbynamel($host) ?: []);
    if (!$ips) return false;
    foreach ($ips as $ip) {
        if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) return false;
    }
    return true;
}

function safe_fetch($url, $maxBytes = 1500000, $timeout = 7) {
    for ($hop = 0; $hop < 4; $hop++) {
        $p = parse_url($url);
        if (!$p || !in_array(strtolower($p['scheme'] ?? ''), ['http', 'https'], true) || !public_host($p['host'] ?? '')) return null;
        $body = '';
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_FOLLOWLOCATION => false, CURLOPT_HEADER => false, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 4,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS, CURLOPT_ENCODING => '',
            CURLOPT_USERAGENT => 'Mozilla/5.0 (compatible; CellarApp/1.0; +https://labanos.dk/cellar)',
            CURLOPT_HTTPHEADER => ['Accept-Language: da,en;q=0.8'],
            CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use (&$body, $maxBytes) {
                $body .= $chunk;
                return strlen($body) > $maxBytes ? 0 : strlen($chunk); // stop once we have enough
            },
        ]);
        curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $type = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
        $next = (string)curl_getinfo($ch, CURLINFO_REDIRECT_URL);
        curl_close($ch);
        if ($code >= 300 && $code < 400 && $next) { $url = $next; continue; }
        return $code ? ['code' => $code, 'body' => $body, 'url' => $url, 'type' => strtolower($type)] : null;
    }
    return null;
}

function absolute_url($src, $base) {
    $src = html_entity_decode(trim($src), ENT_QUOTES | ENT_HTML5);
    if ($src === '' || str_starts_with($src, 'data:')) return null;
    if (preg_match('#^https?://#i', $src)) return $src;
    $b = parse_url($base);
    if (!$b || empty($b['host'])) return null;
    $root = $b['scheme'] . '://' . $b['host'] . (isset($b['port']) ? ':' . $b['port'] : '');
    if (str_starts_with($src, '//')) return $b['scheme'] . ':' . $src;
    if (str_starts_with($src, '/')) return $root . $src;
    $dir = preg_replace('#/[^/]*$#', '/', $b['path'] ?? '/');
    return $root . $dir . $src;
}

// Product pictures a page offers: schema.org Product image first, then og:image / twitter:image.
function page_images($html, $base) {
    $found = [];
    if (preg_match_all('#<script[^>]+application/ld\+json[^>]*>(.*?)</script>#is', $html, $m)) {
        foreach ($m[1] as $json) {
            $data = json_decode(trim($json), true);
            if (!is_array($data)) continue;
            $stack = [$data];
            while ($stack) {
                $n = array_pop($stack);
                if (!is_array($n)) continue;
                $type = $n['@type'] ?? '';
                if ((is_string($type) && stripos($type, 'Product') !== false) || (is_array($type) && preg_grep('/Product/i', $type))) {
                    foreach ((array)($n['image'] ?? []) as $img) {
                        $u = is_array($img) ? ($img['url'] ?? $img['contentUrl'] ?? '') : $img;
                        if (is_string($u) && $u !== '') $found[] = $u;
                    }
                }
                foreach ($n as $v) if (is_array($v)) $stack[] = $v;
            }
        }
    }
    foreach (['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src'] as $prop) {
        if (preg_match_all('#<meta[^>]+(?:property|name)=["\']' . preg_quote($prop, '#') . '["\'][^>]*>#i', $html, $mm)) {
            foreach ($mm[0] as $tag) if (preg_match('#content=["\']([^"\']+)#i', $tag, $c)) $found[] = $c[1];
        }
    }
    $out = [];
    foreach ($found as $u) { $abs = absolute_url($u, $base); if ($abs && !in_array($abs, $out, true)) $out[] = $abs; }
    return array_slice($out, 0, 4);
}

// Fetch the start of a picture to learn its size. Returns [w, h] or null.
function probe_image($url) {
    $r = safe_fetch($url, 400000, 6);
    if (!$r || $r['code'] >= 400) return null;
    $info = @getimagesizefromstring($r['body']);
    if (!$info || !in_array($info[2], [IMAGETYPE_JPEG, IMAGETYPE_PNG, IMAGETYPE_WEBP, IMAGETYPE_GIF], true)) return null;
    return [(int)$info[0], (int)$info[1]];
}

// Hosts the Google search behind a Gemini answer actually visited.
function grounded_hosts($res) {
    $seen = [];
    foreach ($res['candidates'][0]['groundingMetadata']['groundingChunks'] ?? [] as $ch) {
        foreach ([$ch['web']['title'] ?? '', parse_url($ch['web']['uri'] ?? '', PHP_URL_HOST) ?: ''] as $h) {
            $h = strtolower(preg_replace('/^www\./', '', trim($h)));
            if ($h !== '' && strpos($h, 'vertexaisearch') === false) $seen[$h] = true;
        }
    }
    return $seen;
}
function host_of($u) { return strtolower(preg_replace('/^www\./', '', (string)parse_url($u, PHP_URL_HOST))); }
function host_seen($u, $seen) {
    if (!$seen) return true;
    $h = host_of($u);
    foreach ($seen as $s => $_) if ($h === $s || str_ends_with($h, ".$s") || str_ends_with($s, ".$h")) return true;
    return false;
}

// Try pages in order (producer pages first) and return the best bottle/label picture:
// at least 300 px on the short side, upright pictures preferred (a bottle is tall).
function best_label_image($pages, $deadline) {
    $best = null;
    foreach ($pages as $i => $page) {
        if (microtime(true) > $deadline) break;
        $r = safe_fetch($page['url']);
        if (!$r || $r['code'] >= 400 || strpos($r['type'], 'html') === false) continue;
        foreach (array_slice(page_images($r['body'], $r['url']), 0, 2) as $img) {
            if (microtime(true) > $deadline) break 2;
            $dim = probe_image($img);
            if (!$dim || min($dim) < 300) continue;
            [$w, $h] = $dim;
            $score = ($page['kind'] === 'producer' ? 30 : 0) + ($h >= $w * 1.15 ? 40 : ($h >= $w * 0.9 ? 15 : 0)) + min(20, (int)(min($dim) / 60)) - $i * 3;
            if (!$best || $score > $best['score']) {
                $best = ['image_url' => $img, 'credit_url' => $r['url'], 'credit_host' => host_of($r['url']), 'kind' => $page['kind'],
                         'width' => $w, 'height' => $h, 'score' => $score];
            }
            if ($page['kind'] === 'producer' && $h >= $w * 1.15) break 2; // a tall picture from the producer: good enough
        }
    }
    if ($best) unset($best['score']);
    return $best;
}
