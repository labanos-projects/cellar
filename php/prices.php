<?php
// Retail prices for a vintage, looked up with Gemini + Google Search and kept as history
// in cellar_market_prices (one row per shop per day).
//   GET  prices.php?vintage_id=N[&size_ml=750] → {currency:'DKK', checked_on, offers:[{shop, price, currency, price_home, url}], history:[{observed_on, low, median, shops}], paid:{avg, bottles}}
// All summary figures (price_home, history, paid) are in DKK, converted with ECB rates.
//   POST prices.php {vintage_id, size_ml?, force?} → looks up today's prices (cached per day unless force) → same shape as GET
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/gemini_lib.php';
$user = require_user($pdo);
$uid = (int)$user['id'];
$method = method();

$d = $method === 'POST' ? body() : $_GET;
$vid = (int)($d['vintage_id'] ?? 0);
$size = (int)($d['size_ml'] ?? 750) ?: 750;
if (!$vid) fail(400, 'vintage_id required');

$s = $pdo->prepare("SELECT v.id, v.vintage, w.name, w.style, w.kind, w.country, w.region, w.appellation, w.classification,
                           p.name AS producer
                    FROM cellar_vintages v JOIN cellar_wines w ON w.id = v.wine_id JOIN cellar_producers p ON p.id = w.producer_id
                    WHERE v.id = ?");
$s->execute([$vid]);
$v = $s->fetch();
if (!$v) fail(404, 'vintage not found');

function median($xs) { sort($xs); $n = count($xs); return $n ? ($n % 2 ? $xs[intdiv($n, 2)] : ($xs[$n / 2 - 1] + $xs[$n / 2]) / 2) : null; }

// Exchange rates to DKK from the ECB daily reference rates (free, no key), cached for a day in
// uploads/fx.json. If the ECB can't be reached the last cached rates are used; with no rates at
// all only DKK prices get a DKK value.
const HOME_CURRENCY = 'DKK';
function fx_rates() {
    static $rates = null;
    if ($rates !== null) return $rates;
    $file = __DIR__ . '/uploads/fx.json';
    $cache = is_file($file) ? json_decode((string)@file_get_contents($file), true) : null;
    if (is_array($cache) && !empty($cache['rates']) && time() - (int)($cache['fetched'] ?? 0) < 86400) return $rates = $cache['rates'];
    // After a failed fetch, wait an hour before trying the ECB again (keeps the page fast).
    if (is_array($cache) && time() - (int)($cache['failed'] ?? 0) < 3600) return $rates = $cache['rates'] ?? [];
    $xml = @file_get_contents('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', false,
        stream_context_create(['http' => ['timeout' => 8]]));
    if ($xml && preg_match_all("/currency=['\"]([A-Z]{3})['\"]\s+rate=['\"]([0-9.]+)['\"]/", $xml, $m, PREG_SET_ORDER)) {
        $r = ['EUR' => 1.0];
        foreach ($m as $x) $r[$x[1]] = (float)$x[2];
        if (!empty($r['DKK'])) {
            if (!is_dir(dirname($file))) @mkdir(dirname($file), 0755, true);
            @file_put_contents($file, json_encode(['fetched' => time(), 'rates' => $r]));
            return $rates = $r;
        }
    }
    $old = (is_array($cache) && !empty($cache['rates'])) ? $cache['rates'] : [];
    if (!is_dir(dirname($file))) @mkdir(dirname($file), 0755, true);
    @file_put_contents($file, json_encode(['fetched' => (int)($cache['fetched'] ?? 0), 'failed' => time(), 'rates' => $old]));
    return $rates = $old;
}
function to_home($amount, $cur) {
    if ($amount === null) return null;
    if ($cur === HOME_CURRENCY) return round((float)$amount, 2);
    $r = fx_rates();
    if (empty($r[$cur]) || empty($r[HOME_CURRENCY])) return null;
    return round((float)$amount / $r[$cur] * $r[HOME_CURRENCY], 2);
}

function report($pdo, $vid, $size, $uid, $extra = []) {
    $s = $pdo->prepare("SELECT source AS shop, price, currency, url, observed_on FROM cellar_market_prices
                        WHERE vintage_id = ? AND size_ml = ? ORDER BY observed_on DESC, price LIMIT 400");
    $s->execute([$vid, $size]);
    $rows = $s->fetchAll();
    foreach ($rows as &$r) { $r['price'] = (float)$r['price']; $r['price_home'] = to_home($r['price'], $r['currency']); }
    unset($r);
    $checked = $rows[0]['observed_on'] ?? null;
    $offers = array_values(array_filter($rows, fn($r) => $r['observed_on'] === $checked));
    usort($offers, fn($a, $b) => ($a['price_home'] ?? INF) <=> ($b['price_home'] ?? INF));
    // One history point per day, in DKK: lowest and median price across shops.
    $byDay = [];
    foreach ($rows as $r) if ($r['price_home'] !== null) $byDay[$r['observed_on']][] = $r['price_home'];
    $history = [];
    foreach ($byDay as $day => $ps) $history[] = ['observed_on' => $day, 'low' => min($ps), 'median' => round(median($ps), 2), 'shops' => count($ps)];
    // What you paid, per bottle, converted to DKK across all currencies you've used.
    $p = $pdo->prepare("SELECT purchase_price, purchase_currency FROM cellar_bottles
                        WHERE user_id = ? AND vintage_id = ? AND size_ml = ? AND purchase_price IS NOT NULL");
    $p->execute([$uid, $vid, $size]);
    $paidHome = [];
    foreach ($p->fetchAll() as $b) { $v = to_home($b['purchase_price'], $b['purchase_currency'] ?: HOME_CURRENCY); if ($v !== null) $paidHome[] = $v; }
    $paid = $paidHome ? ['avg' => round(array_sum($paidHome) / count($paidHome), 2), 'bottles' => count($paidHome)] : null;
    return ['currency' => HOME_CURRENCY, 'checked_on' => $checked, 'offers' => $offers, 'history' => $history,
            'paid' => $paid, 'size_ml' => $size] + $extra;
}

if ($method === 'GET') out(report($pdo, $vid, $size, $uid));
if ($method !== 'POST') fail(405, 'Method not allowed');
if (!gemini_ready()) fail(503, 'Price lookups aren’t set up yet (missing GEMINI_API_KEY).');

$today = date('Y-m-d');
if (empty($d['force'])) {
    $c = $pdo->prepare("SELECT COUNT(*) FROM cellar_market_prices WHERE vintage_id = ? AND size_ml = ? AND observed_on = ?");
    $c->execute([$vid, $size, $today]);
    if ((int)$c->fetchColumn() > 0) out(report($pdo, $vid, $size, $uid, ['cached' => true]));
}
@set_time_limit(100);

$wine = trim("{$v['producer']} {$v['name']}") . ($v['vintage'] ? " {$v['vintage']}" : ' (non-vintage)');
$where = implode(', ', array_filter([$v['appellation'], $v['region'], $v['country']]));
$sizeText = $size === 750 ? '75 cl' : ($size / 10) . ' cl';
$prompt = "Find current retail prices for this bottle: $wine" . ($where ? " ($where)" : '') . ", bottle size $sizeText.\n"
        . "Search the web for shops selling exactly this wine. Prefer shops in Denmark, then elsewhere in the EU, then the rest of the world. "
        . "Only include offers for this producer and this wine" . ($v['vintage'] ? " in vintage {$v['vintage']}" : '') . " in $sizeText bottles; "
        . "skip other vintages, other cuvées, auction results, magnums unless asked, and prices for cases unless you divide by the number of bottles. "
        . "Give the price for one bottle including VAT as shown by the shop, in the shop's currency, and the page URL. "
        . "Up to 8 offers, cheapest first. If you find nothing reliable, return an empty list. "
        . "Answer only with JSON: {\"offers\":[{\"shop\":\"\",\"country\":\"\",\"price\":0,\"currency\":\"DKK\",\"url\":\"\",\"in_stock\":true}],\"notes\":\"\"}";
$schema = [
    'type' => 'object',
    'properties' => [
        'offers' => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => [
            'shop'     => ['type' => 'string', 'description' => 'Shop name, e.g. "Vinspecialisten"'],
            'country'  => ['type' => 'string', 'description' => 'ISO country code of the shop, e.g. DK'],
            'price'    => ['type' => 'number', 'description' => 'Price for one bottle incl. VAT'],
            'currency' => ['type' => 'string', 'description' => 'ISO 4217 code, e.g. DKK, EUR'],
            'url'      => ['type' => 'string', 'description' => 'Product page URL'],
            'in_stock' => ['type' => 'boolean'],
        ], 'required' => ['shop', 'country', 'price', 'currency', 'url', 'in_stock']]],
        'notes' => ['type' => 'string', 'description' => 'One short sentence on anything uncertain; empty if nothing'],
    ],
    'required' => ['offers', 'notes'],
];
[$data, $res] = gemini_json([['text' => $prompt]], $schema, [['google_search' => new stdClass()]]);
if (!is_array($data)) fail(502, 'Couldn’t read prices from the search — try again.');

// Keep only offers on sites the search actually visited (guards against made-up links).
$seen = [];
foreach ($res['candidates'][0]['groundingMetadata']['groundingChunks'] ?? [] as $ch) {
    foreach ([$ch['web']['title'] ?? '', parse_url($ch['web']['uri'] ?? '', PHP_URL_HOST) ?: ''] as $hst) {
        $hst = strtolower(preg_replace('/^www\./', '', trim($hst)));
        if ($hst !== '' && strpos($hst, 'vertexaisearch') === false) $seen[$hst] = true;
    }
}
$host = fn($u) => strtolower(preg_replace('/^www\./', '', (string)parse_url($u, PHP_URL_HOST)));
$known = function ($u) use ($seen, $host) {
    if (!$seen) return true; // no grounding info returned → can't check, keep it
    $hh = $host($u);
    foreach ($seen as $s => $_) if ($hh === $s || str_ends_with($hh, ".$s") || str_ends_with($s, ".$hh")) return true;
    return false;
};

$ins = $pdo->prepare("INSERT INTO cellar_market_prices (vintage_id, size_ml, source, price, currency, observed_on, url)
                      VALUES (?, ?, ?, ?, ?, ?, ?)
                      ON DUPLICATE KEY UPDATE price = LEAST(price, VALUES(price)), currency = VALUES(currency), url = VALUES(url)");
$valid = []; $dropped = 0;
foreach (array_slice((array)($data['offers'] ?? []), 0, 12) as $o) {
    $price = (float)($o['price'] ?? 0);
    $cur = strtoupper(substr(preg_replace('/[^A-Za-z]/', '', (string)($o['currency'] ?? '')), 0, 3));
    $url = trim((string)($o['url'] ?? ''));
    $shop = trim((string)($o['shop'] ?? '')) ?: $host($url);
    if ($price <= 0 || strlen($cur) !== 3 || $shop === '' || !preg_match('#^https?://#i', $url) || !$known($url)) { $dropped++; continue; }
    $valid[] = [$vid, $size, mb_substr($shop, 0, 50), round($price, 2), $cur, $today, mb_substr($url, 0, 500)];
}
// A forced re-check replaces today's rows, but only when it found something.
if (!empty($d['force']) && $valid) {
    $pdo->prepare("DELETE FROM cellar_market_prices WHERE vintage_id = ? AND size_ml = ? AND observed_on = ?")->execute([$vid, $size, $today]);
}
foreach ($valid as $row) $ins->execute($row);
$kept = count($valid);
out(report($pdo, $vid, $size, $uid, ['found' => $kept, 'dropped' => $dropped, 'notes' => trim((string)($data['notes'] ?? ''))]));
