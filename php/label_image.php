<?php
// Find a picture of a bottle on the web, to link to until you take your own photo.
//   POST label_image.php {vintage_id}                                  wine already in the catalogue
//   POST label_image.php {producer, wine, vintage, appellation, region, country}   not saved yet
//   → {image_url, credit_url, credit_host, kind: producer|shop, width, height} or {image_url: null}
// Pages come from shop links we already found while checking prices, plus a Gemini + Google Search
// lookup for the producer's own product page. Nothing is stored here; the app saves the choice.
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/gemini_lib.php';
require_once __DIR__ . '/label_lib.php';
require_user($pdo);
if (method() !== 'POST') fail(405, 'Method not allowed');
@set_time_limit(75);
$started = microtime(true);

$d = body();
$vid = (int)($d['vintage_id'] ?? 0);
$known = [];
if ($vid) {
    $s = $pdo->prepare("SELECT v.vintage, w.name, w.appellation, w.region, w.country, p.name AS producer
                        FROM cellar_vintages v JOIN cellar_wines w ON w.id = v.wine_id JOIN cellar_producers p ON p.id = w.producer_id
                        WHERE v.id = ?");
    $s->execute([$vid]);
    $w = $s->fetch();
    if (!$w) fail(404, 'vintage not found');
    // Shop pages we already found for this vintage (newest first) — free to try.
    $m = $pdo->prepare("SELECT url FROM cellar_market_prices WHERE vintage_id = ? AND url IS NOT NULL ORDER BY observed_on DESC, price LIMIT 4");
    $m->execute([$vid]);
    foreach ($m->fetchAll() as $r) $known[] = ['url' => $r['url'], 'kind' => 'shop'];
} else {
    $w = ['producer' => trim((string)($d['producer'] ?? '')), 'name' => trim((string)($d['wine'] ?? '')),
          'vintage' => (int)($d['vintage'] ?? 0), 'appellation' => trim((string)($d['appellation'] ?? '')),
          'region' => trim((string)($d['region'] ?? '')), 'country' => trim((string)($d['country'] ?? ''))];
    if ($w['producer'] === '' && $w['name'] === '') fail(400, 'producer or wine required');
}

$pages = [];
if (gemini_ready()) {
    $wine = trim("{$w['producer']} {$w['name']}") . ((int)$w['vintage'] ? " {$w['vintage']}" : '');
    $where = implode(', ', array_filter([$w['appellation'], $w['region'], $w['country']]));
    $prompt = "Find web pages that show a photo of this bottle: $wine" . ($where ? " ($where)" : '') . ".\n"
        . "First the producer's own product page for this wine (on the producer's official website), then up to 3 wine shop "
        . "product pages for exactly this wine (any vintage is fine for the picture; prefer Danish and EU shops). "
        . "Only real product pages you found in the search, not search results, lists or articles. "
        . "Answer only with JSON: {\"pages\":[{\"url\":\"\",\"kind\":\"producer\"}]} where kind is producer or shop.";
    $schema = ['type' => 'object', 'properties' => ['pages' => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => [
        'url' => ['type' => 'string'], 'kind' => ['type' => 'string', 'enum' => ['producer', 'shop']],
    ], 'required' => ['url', 'kind']]]], 'required' => ['pages']];
    try {
        [$data, $res] = gemini_json([['text' => $prompt]], $schema, [['google_search' => new stdClass()]]);
        $seen = grounded_hosts($res ?? []);
        foreach (array_slice((array)($data['pages'] ?? []), 0, 5) as $p) {
            $u = trim((string)($p['url'] ?? ''));
            if (!preg_match('#^https?://#i', $u) || !host_seen($u, $seen)) continue;
            $pages[] = ['url' => $u, 'kind' => ($p['kind'] ?? '') === 'producer' ? 'producer' : 'shop'];
        }
    } catch (Throwable $e) {
        error_log('label_image: ' . $e->getMessage()); // fall back to the shop pages we already know
    }
}
// Producer pages first, then pages from the search, then shop pages from price checks.
usort($pages, fn($a, $b) => ($a['kind'] !== 'producer') <=> ($b['kind'] !== 'producer'));
$all = [];
foreach (array_merge($pages, $known) as $p) if (!in_array($p['url'], array_column($all, 'url'), true)) $all[] = $p;

$best = best_label_image(array_slice($all, 0, 6), $started + 55);
out($best ?: ['image_url' => null]);
