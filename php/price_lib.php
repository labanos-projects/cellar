<?php
// Shared retail-price helpers for prices.php (one vintage) and watchlist.php (watched wines).
// Not served directly (.htaccess).
//   fx_rates() / to_home()       ECB reference rates → DKK
//   price_report()               offers + history + what you paid, for one vintage
//   find_offers()                Gemini + Google Search → checked shop offers
//   store_offers()               one row per shop per vintage per day in cellar_market_prices
require_once __DIR__ . '/gemini_lib.php';

const HOME_CURRENCY = 'DKK';

// Auction rows are stored as "<site> (auction)" in cellar_market_prices.source.
function is_auction($source) { return (bool)preg_match('/\(auction\)\s*$/i', (string)$source); }

function median($xs) { sort($xs); $n = count($xs); return $n ? ($n % 2 ? $xs[intdiv($n, 2)] : ($xs[$n / 2 - 1] + $xs[$n / 2]) / 2) : null; }

// Exchange rates to DKK from the ECB daily reference rates (free, no key), cached for a day in
// uploads/fx.json. If the ECB can't be reached the last cached rates are used; with no rates at
// all only DKK prices get a DKK value.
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

function price_report($pdo, $vid, $size, $uid, $extra = []) {
    $s = $pdo->prepare("SELECT source AS shop, price, currency, url, observed_on FROM cellar_market_prices
                        WHERE vintage_id = ? AND size_ml = ? ORDER BY observed_on DESC, price LIMIT 400");
    $s->execute([$vid, $size]);
    $rows = $s->fetchAll();
    // Auction results (whisky that no shop sells any more) are kept apart from shop prices.
    foreach ($rows as &$r) { $r['price'] = (float)$r['price']; $r['price_home'] = to_home($r['price'], $r['currency']); $r['auction'] = is_auction($r['shop']); }
    unset($r);
    $checked = $rows[0]['observed_on'] ?? null;
    $offers = array_values(array_filter($rows, fn($r) => $r['observed_on'] === $checked));
    usort($offers, fn($a, $b) => ($a['price_home'] ?? INF) <=> ($b['price_home'] ?? INF));
    // One history point per day, in DKK: lowest and median price across shops (auctions left out).
    $byDay = [];
    foreach ($rows as $r) if ($r['price_home'] !== null && !$r['auction']) $byDay[$r['observed_on']][] = $r['price_home'];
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

// Ask Gemini (+ Google Search) for shop offers.
//   $w        ['producer','name','appellation','region','country']
//   $vintage  a year, 0 for NV, or null for "any vintage" (each offer then says which vintage it is)
// Returns ['offers' => [['shop','price','currency','url','vintage']], 'dropped' => n, 'notes' => '']
// or null when the answer couldn't be read. Offers on sites the search didn't visit are dropped.
function find_offers($w, $vintage, $size) {
    if (is_spirit($w) && $vintage !== null) return find_spirit_offers($w, $size);
    $any = $vintage === null;
    $label = trim("{$w['producer']} {$w['name']}");
    $wine = $any ? "$label (any vintage)" : $label . ($vintage ? " $vintage" : ' (non-vintage)');
    $where = implode(', ', array_filter([$w['appellation'] ?? null, $w['region'] ?? null, $w['country'] ?? null]));
    $sizeText = $size === 750 ? '75 cl' : ($size / 10) . ' cl';
    $year = (int)date('Y');
    $prompt = "Find current retail prices for this bottle: $wine" . ($where ? " ($where)" : '') . ", bottle size $sizeText.\n"
            . "Search the web for shops selling exactly this wine. Prefer shops in Denmark, then elsewhere in the EU, then the rest of the world. "
            . ($any
                ? "Any vintage counts: include the vintages shops sell now, and say which vintage each offer is (0 for non-vintage). "
                  . "Only include offers for this producer and this wine in $sizeText bottles; "
                : "Only include offers for this producer and this wine" . ($vintage ? " in vintage $vintage" : '') . " in $sizeText bottles; skip other vintages, ")
            . "skip other cuvées, auction results, magnums unless asked, and prices for cases unless you divide by the number of bottles. "
            . "Give the price for one bottle including VAT as shown by the shop, in the shop's currency, and the page URL. "
            . "Up to " . ($any ? 10 : 8) . " offers, cheapest first. If you find nothing reliable, return an empty list. "
            . "Answer only with JSON: {\"offers\":[{\"shop\":\"\",\"country\":\"\",\"price\":0,\"currency\":\"DKK\",\"url\":\"\",\"in_stock\":true"
            . ($any ? ",\"vintage\":2020" : '') . "}],\"notes\":\"\"}";
    $item = [
        'shop'     => ['type' => 'string', 'description' => 'Shop name, e.g. "Vinspecialisten"'],
        'country'  => ['type' => 'string', 'description' => 'ISO country code of the shop, e.g. DK'],
        'price'    => ['type' => 'number', 'description' => 'Price for one bottle incl. VAT'],
        'currency' => ['type' => 'string', 'description' => 'ISO 4217 code, e.g. DKK, EUR'],
        'url'      => ['type' => 'string', 'description' => 'Product page URL'],
        'in_stock' => ['type' => 'boolean'],
    ];
    $req = ['shop', 'country', 'price', 'currency', 'url', 'in_stock'];
    if ($any) { $item['vintage'] = ['type' => 'integer', 'description' => 'Vintage year of this offer, 0 for non-vintage']; $req[] = 'vintage'; }
    $schema = [
        'type' => 'object',
        'properties' => [
            'offers' => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => $item, 'required' => $req]],
            'notes'  => ['type' => 'string', 'description' => 'One short sentence on anything uncertain; empty if nothing'],
        ],
        'required' => ['offers', 'notes'],
    ];
    return checked_offers($prompt, $schema, $any, $vintage);
}

// Whisky: one exact bottling. Many are single casks or club/society bottlings that sold out long ago,
// so recent auction results are allowed when no shop has it — named "… (auction)" so they stand out.
function find_spirit_offers($w, $size) {
    $sizeText = ($size >= 1000 ? ($size / 1000) . ' l' : ($size / 10) . ' cl');
    $prompt = "Find current prices for this whisky bottling, bottle size $sizeText:\n" . spirit_details($w) . "\n\n"
            . spirit_where($w)
            . "Whisky releases differ by age, strength, bottled year, cask and bottler. Only include offers for exactly this bottling: "
            . "same distillery and bottler, same name or series, same age, and the same strength (within 0.3% ABV) when it is known; "
            . "where the shop shows a bottled year or cask number it must match too. A different age, strength or cask is a different "
            . "whisky \u{2014} skip it. Search whisky shops: Danish shops first, then the rest of the EU and the UK, then elsewhere. "
            . "If no shop sells it any more (common for single casks, society, club and distillery-only bottlings), give recent hammer "
            . "prices for exactly this bottling from whisky auction sites instead (e.g. Whisky Auctioneer, Scotch Whisky Auctions, "
            . "Whisky.Auction, Catawiki): give what a buyer actually paid \u{2014} the hammer price plus that site's buyer's premium "
            . "(and its VAT on the premium if shown) \u{2014} put \" (auction)\" after the site name in shop and set in_stock to false. "
            . "Skip whiskybase community values, other sizes (unless asked) and prices for several bottles unless you divide them. "
            . "Give the price for one $sizeText bottle including VAT/fees as shown, in the site's currency, and the URL of the shop's "
            . "product page or the auction lot page \u{2014} never the URL of an image file. "
            . "Up to 8 offers, cheapest first. If you can't find this exact bottling, return an empty list rather than a similar one. "
            . "Answer only with JSON: {\"offers\":[{\"shop\":\"\",\"country\":\"\",\"price\":0,\"currency\":\"DKK\",\"url\":\"\",\"in_stock\":true}],\"notes\":\"\"}";
    $item = [
        'shop'     => ['type' => 'string', 'description' => 'Shop name; auction sites end with " (auction)"'],
        'country'  => ['type' => 'string', 'description' => 'ISO country code of the shop, e.g. DK'],
        'price'    => ['type' => 'number', 'description' => 'Price for one bottle incl. VAT'],
        'currency' => ['type' => 'string', 'description' => 'ISO 4217 code, e.g. DKK, EUR, GBP'],
        'url'      => ['type' => 'string', 'description' => 'Product or lot page URL'],
        'in_stock' => ['type' => 'boolean'],
    ];
    $schema = [
        'type' => 'object',
        'properties' => [
            'offers' => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => $item, 'required' => array_keys($item)]],
            'notes'  => ['type' => 'string', 'description' => 'One short sentence on anything uncertain; empty if nothing'],
        ],
        'required' => ['offers', 'notes'],
    ];
    return checked_offers($prompt, $schema, false, (int)($w['vintage'] ?? 0));
}

// Run the lookup and keep only sane offers on sites the search actually visited.
function checked_offers($prompt, $schema, $any, $vintage) {
    $year = (int)date('Y');
    [$data, $res] = gemini_json([['text' => $prompt]], $schema, [['google_search' => new stdClass()]]);
    if (!is_array($data)) return null;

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

    $offers = []; $dropped = 0;
    foreach (array_slice((array)($data['offers'] ?? []), 0, 12) as $o) {
        $price = (float)($o['price'] ?? 0);
        $cur = strtoupper(substr(preg_replace('/[^A-Za-z]/', '', (string)($o['currency'] ?? '')), 0, 3));
        $url = trim((string)($o['url'] ?? ''));
        $shop = trim((string)($o['shop'] ?? '')) ?: $host($url);
        $vin = $any ? (int)($o['vintage'] ?? -1) : (int)$vintage;
        $vinOk = $vin === 0 || ($vin >= 1900 && $vin <= $year + 1);
        $isImage = preg_match('/\.(jpe?g|png|webp|gif|avif)$/i', (string)parse_url($url, PHP_URL_PATH));
        if ($price <= 0 || strlen($cur) !== 3 || $shop === '' || !preg_match('#^https?://#i', $url) || $isImage || !$known($url) || !$vinOk) { $dropped++; continue; }
        $offers[] = ['shop' => mb_substr($shop, 0, 50), 'price' => round($price, 2), 'currency' => $cur,
                     'url' => mb_substr($url, 0, 500), 'vintage' => $vin];
    }
    return ['offers' => $offers, 'dropped' => $dropped, 'notes' => trim((string)($data['notes'] ?? ''))];
}

// Save offers for one vintage as today's rows. $replace: drop today's earlier rows first
// (a forced re-check), but only when something was found.
function store_offers($pdo, $vid, $size, $offers, $replace = false) {
    $today = date('Y-m-d');
    if ($replace && $offers) {
        $pdo->prepare("DELETE FROM cellar_market_prices WHERE vintage_id = ? AND size_ml = ? AND observed_on = ?")->execute([$vid, $size, $today]);
    }
    $ins = $pdo->prepare("INSERT INTO cellar_market_prices (vintage_id, size_ml, source, price, currency, observed_on, url)
                          VALUES (?, ?, ?, ?, ?, ?, ?)
                          ON DUPLICATE KEY UPDATE price = LEAST(price, VALUES(price)), currency = VALUES(currency), url = VALUES(url)");
    foreach ($offers as $o) $ins->execute([$vid, $size, $o['shop'], $o['price'], $o['currency'], $today, $o['url']]);
}
