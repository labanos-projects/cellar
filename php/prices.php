<?php
// Retail prices for a vintage, looked up with Gemini + Google Search and kept as history
// in cellar_market_prices (one row per shop per day).
//   GET  prices.php?vintage_id=N[&size_ml=750] → {currency:'DKK', checked_on, offers:[{shop, price, currency, price_home, url}], history:[{observed_on, low, median, shops}], paid:{avg, bottles}}
// All summary figures (price_home, history, paid) are in DKK, converted with ECB rates.
//   POST prices.php {vintage_id, size_ml?, force?} → looks up today's prices (cached per day unless force) → same shape as GET
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/price_lib.php';
$user = require_user($pdo);
$uid = (int)$user['id'];
$method = method();

$d = $method === 'POST' ? body() : $_GET;
$vid = (int)($d['vintage_id'] ?? 0);
$size = (int)($d['size_ml'] ?? 750) ?: 750;
if (!$vid) fail(400, 'vintage_id required');

$s = $pdo->prepare("SELECT v.id, v.vintage, v.bottled_year, v.age_years, v.alcohol_pct, v.cask, v.cask_no, v.edition,
                           w.name, w.style, w.kind, w.spirit_type, w.bottler, w.country, w.region, w.appellation, w.classification,
                           p.name AS producer
                    FROM cellar_vintages v JOIN cellar_wines w ON w.id = v.wine_id JOIN cellar_producers p ON p.id = w.producer_id
                    WHERE v.id = ?");
$s->execute([$vid]);
$v = $s->fetch();
if (!$v) fail(404, 'vintage not found');

if ($method === 'GET') out(price_report($pdo, $vid, $size, $uid));
if ($method !== 'POST') fail(405, 'Method not allowed');
if (!gemini_ready()) fail(503, 'Price lookups aren’t set up yet (missing GEMINI_API_KEY).');

$today = date('Y-m-d');
if (empty($d['force'])) {
    $c = $pdo->prepare("SELECT COUNT(*) FROM cellar_market_prices WHERE vintage_id = ? AND size_ml = ? AND observed_on = ?");
    $c->execute([$vid, $size, $today]);
    if ((int)$c->fetchColumn() > 0) out(price_report($pdo, $vid, $size, $uid, ['cached' => true]));
}
@set_time_limit(100);
require_ai_consent($pdo, $user);   // only the live look-up goes to Gemini; stored prices don't

$found = find_offers(is_spirit($v) ? $v : ['producer' => $v['producer'], 'name' => $v['name'], 'appellation' => $v['appellation'],
                     'region' => $v['region'], 'country' => $v['country']], (int)$v['vintage'], $size);
if ($found === null) fail(502, 'Couldn’t read prices from the search — try again.');
store_offers($pdo, $vid, $size, $found['offers'], !empty($d['force']));
out(price_report($pdo, $vid, $size, $uid, ['found' => count($found['offers']), 'dropped' => $found['dropped'], 'notes' => $found['notes']]));
