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
$user = require_user($pdo);
if (method() !== 'POST') fail(405, 'Method not allowed');
require_ai_consent($pdo, $user);
@set_time_limit(120);
$started = microtime(true);

$d = body();
$vid = (int)($d['vintage_id'] ?? 0);
$known = [];
if ($vid) {
    $s = $pdo->prepare("SELECT v.vintage, v.bottled_year, v.age_years, v.alcohol_pct, v.cask, v.cask_no, v.edition,
                               w.name, w.kind, w.style, w.spirit_type, w.bottler, w.appellation, w.region, w.country, p.name AS producer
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

// Ask Gemini + Google Search for product pages. Returns [pages the model named, pages the search visited].
// Model-named URLs are sometimes slightly wrong (404), so the search's own visited pages (redirect
// links in the grounding metadata) are kept as a fallback: they are real pages by definition.
function ask_pages($w, $round) {
    $wine = trim("{$w['producer']} {$w['name']}") . ((int)$w['vintage'] ? " {$w['vintage']}" : '');
    $where = implode(', ', array_filter([$w['appellation'] ?? '', $w['region'] ?? '', $w['country'] ?? '']));
    $prompt = is_spirit($w) ? ($round === 1
        ? "Find web pages that show a photo of this whisky bottle:\n" . spirit_details($w) . "\n" . spirit_where($w)
          . "First the official product page of " . (!empty($w['bottler']) ? "the bottler ({$w['bottler']})" : "the distillery") . " for this bottling, "
          . "then up to 3 whisky shop or auction lot pages for exactly this bottling (same name, age and strength; a different bottled "
          . "year is fine for the picture; prefer Danish, EU and UK shops). Only real product pages you found in the search, not search "
          . "results, lists, reviews or articles. "
          . "Answer only with JSON: {\"pages\":[{\"url\":\"\",\"kind\":\"producer\"}]} where kind is producer (distillery or bottler) or shop."
        : "Which online whisky shops or whisky auction sites have a product page for \"" . spirit_name($w) . "\""
          . ((float)($w['alcohol_pct'] ?? 0) ? ' at ' . (float)$w['alcohol_pct'] . '% ABV' : '') . "? "
          . "Give the exact page URL in up to 5 shops (Danish, Swedish, German, Dutch, UK or US are all fine), plus the distillery's or "
          . "bottler's own page if it has one. Copy the URLs exactly as found in the search. "
          . "Answer only with JSON: {\"pages\":[{\"url\":\"\",\"kind\":\"shop\"}]} where kind is producer or shop.")
      : ($round === 1
        ? "Find web pages that show a photo of this bottle: $wine" . ($where ? " ($where)" : '') . ".\n"
          . "First the producer's own product page for this wine (on the producer's official website), then up to 3 wine shop "
          . "product pages for exactly this wine (any vintage is fine for the picture; prefer Danish and EU shops). "
          . "Only real product pages you found in the search, not search results, lists or articles. "
          . "Answer only with JSON: {\"pages\":[{\"url\":\"\",\"kind\":\"producer\"}]} where kind is producer or shop."
        : "Which online wine shops sell \"" . trim("{$w['producer']} {$w['name']}") . "\"" . ($where ? " ($where)" : '') . "? Any vintage. "
          . "Give the exact product page URL in up to 5 shops (Danish, Swedish, German, Italian, UK or US shops are all fine), "
          . "plus the producer's own page for the wine if it has one. Copy the URLs exactly as found in the search. "
          . "Answer only with JSON: {\"pages\":[{\"url\":\"\",\"kind\":\"shop\"}]} where kind is producer or shop.");
    $schema = ['type' => 'object', 'properties' => ['pages' => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => [
        'url' => ['type' => 'string'], 'kind' => ['type' => 'string', 'enum' => ['producer', 'shop']],
    ], 'required' => ['url', 'kind']]]], 'required' => ['pages']];
    try {
        [$data, $res] = gemini_json([['text' => $prompt]], $schema, [['google_search' => new stdClass()]], true);
    } catch (Throwable $e) {
        error_log('label_image: ' . $e->getMessage());
        return [[], []];
    }
    $seen = grounded_hosts($res ?? []);
    $named = [];
    foreach (array_slice((array)($data['pages'] ?? []), 0, 6) as $p) {
        $u = trim((string)($p['url'] ?? ''));
        if (!preg_match('#^https?://#i', $u) || !host_seen($u, $seen)) continue;
        $named[] = ['url' => $u, 'kind' => page_kind($u, ($w['bottler'] ?? '') ?: $w['producer'], ($p['kind'] ?? '') === 'producer' ? 'producer' : 'shop')];
    }
    $visited = [];
    foreach ($res['candidates'][0]['groundingMetadata']['groundingChunks'] ?? [] as $ch) {
        $u = (string)($ch['web']['uri'] ?? '');
        $title = strtolower(preg_replace('/^www\./', '', trim((string)($ch['web']['title'] ?? ''))));
        if (!preg_match('#^https?://#i', $u)) continue;
        $visited[] = ['url' => $u, 'kind' => page_kind('https://' . $title . '/', ($w['bottler'] ?? '') ?: $w['producer'], 'shop'), 'host' => $title];
    }
    return [$named, array_slice($visited, 0, 6)];
}

// A page on the producer's own site counts as a producer page, whatever the model called it.
function page_kind($url, $producer, $fallback) {
    $flat = fn($s) => preg_replace('/[^a-z0-9]/', '', strtolower(iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $s) ?: $s));
    $name = $flat(preg_replace('/\b(azienda agricola|az\.? agr\.?|cantina|cantine|tenuta|ch[aâ]teau|domaine|bodegas?|weingut|cascina|fattoria|distillery|distilleri|destilleri)\b/iu', '', $producer));
    $host = $flat(preg_replace('/\.[a-z]+$/', '', host_of($url)));
    return strlen($name) >= 4 && $host !== '' && strpos($host, $name) !== false ? 'producer' : $fallback;
}

// Producer pages first; then the rest in order; no URL twice; visited pages only for hosts not already tried.
function order_pages(...$lists) {
    $all = []; $hosts = [];
    foreach ($lists as $list) foreach ($list as $p) {
        if (in_array($p['url'], array_column($all, 'url'), true)) continue;
        if (isset($p['host']) && isset($hosts[$p['host']])) continue;
        $all[] = $p;
        $hosts[$p['host'] ?? host_of($p['url'])] = true;
    }
    usort($all, fn($a, $b) => ($a['kind'] !== 'producer') <=> ($b['kind'] !== 'producer'));
    return $all;
}

$best = null;
$tried = [];
if (gemini_ready()) {
    // Round 1: the model's pages + shop pages we already know, then the pages the search visited.
    [$named, $visited] = ask_pages($w, 1);
    $best = best_label_image(array_slice(order_pages($named, $known), 0, 5), $started + 35);
    $tried = array_column(array_merge($named, $known), 'url');
    if (!$best && microtime(true) < $started + 40) {
        $best = best_label_image(array_slice(order_pages($visited), 0, 4), $started + 50);
    }
    // Round 2: ask again, worded as a shop search (a second search often finds what the first missed).
    if (!$best && microtime(true) < $started + 50) {
        [$named2, $visited2] = ask_pages($w, 2);
        $fresh = array_values(array_filter(order_pages($named2, $visited2), fn($p) => !in_array($p['url'], $tried, true)));
        $best = best_label_image(array_slice($fresh, 0, 6), $started + 95);
    }
} else {
    $best = best_label_image(array_slice($known, 0, 4), $started + 40);
}
out($best ?: ['image_url' => null]);
