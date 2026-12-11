<?php
// Watchlist: wines you follow in shops, owned or not, one vintage or any vintage.
//   GET    watchlist.php                       → [entry]
//   POST   watchlist.php {wine_id, vintage_id?, target_price?, note?}  → entry (201; 409 + id if already watched)
//   PUT    watchlist.php?id=N {target_price?, note?}                   → entry
//   DELETE watchlist.php?id=N                                          → {ok}
//   POST   watchlist.php?action=check {id, force?} → looks up shop prices for that entry (once a day
//          unless force), works out what changed since earlier checks → entry
// entry = {id, wine_id, vintage_id (null = any vintage), vintage, producer_name, wine_name, style, …,
//          target_price, note, last_checked_at, owned, checked_on, best:{price_home, shop, url, vintage, vintage_id},
//          usual, shops, flags:[{key: target|drop|stock|vintage, text}]}
// Prices are per bottle in DKK. The app runs checks one entry at a time, so no request runs long.
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/catalog_lib.php';
require_once __DIR__ . '/price_lib.php';
$user = require_user($pdo);
$uid = $user['id'];

const DROP_SHARE = 0.10; // "noticeably cheaper": at least 10% under the usual price

function kr($n) { return number_format((float)$n, 0, ',', '.') . ' kr.'; }

function load_entries($pdo, $uid, $id = null) {
    $s = $pdo->prepare("SELECT wl.*, w.name AS wine_name, w.style, w.country, w.region, w.appellation,
                               p.name AS producer_name, v.vintage, v.label_image_url
                        FROM cellar_watchlist wl
                        JOIN cellar_wines w ON w.id = wl.wine_id
                        JOIN cellar_producers p ON p.id = w.producer_id
                        LEFT JOIN cellar_vintages v ON v.id = wl.vintage_id
                        WHERE wl.user_id = ?" . ($id ? ' AND wl.id = ?' : '') . "
                        ORDER BY p.name, w.name, v.vintage");
    $s->execute($id ? [$uid, $id] : [$uid]);
    return array_map(fn($e) => decorate($pdo, $uid, $e), $s->fetchAll());
}

// Every stored shop price for the entry's scope (one vintage, or all vintages of the wine), newest first.
// Auction results don't count: the watchlist is about buying in shops.
function scope_prices($pdo, $e) {
    $one = $e['vintage_id'] !== null;
    $s = $pdo->prepare("SELECT mp.vintage_id, v.vintage, mp.source AS shop, mp.price, mp.currency, mp.url, mp.observed_on
                        FROM cellar_market_prices mp JOIN cellar_vintages v ON v.id = mp.vintage_id
                        WHERE mp.size_ml = ? AND mp.source NOT LIKE '%(auction)' AND " . ($one ? 'v.id = ?' : 'v.wine_id = ?') . "
                        ORDER BY mp.observed_on DESC, mp.price LIMIT 800");
    $s->execute([(int)$e['size_ml'], $one ? (int)$e['vintage_id'] : (int)$e['wine_id']]);
    $rows = $s->fetchAll();
    foreach ($rows as &$r) { $r['price_home'] = to_home((float)$r['price'], $r['currency']); $r['vintage'] = (int)$r['vintage']; }
    unset($r);
    return array_values(array_filter($rows, fn($r) => $r['price_home'] !== null));
}

// Latest day's best offer, and the usual price = median of the daily lows on earlier days.
function summarize($rows) {
    $latest = $rows[0]['observed_on'] ?? null;
    $now = array_values(array_filter($rows, fn($r) => $r['observed_on'] === $latest));
    usort($now, fn($a, $b) => $a['price_home'] <=> $b['price_home']);
    $lows = [];
    foreach ($rows as $r) if ($r['observed_on'] !== $latest) $lows[$r['observed_on']] = min($lows[$r['observed_on']] ?? INF, $r['price_home']);
    $b = $now[0] ?? null;
    return [
        'checked_on' => $latest,
        'best' => $b ? ['price_home' => $b['price_home'], 'shop' => $b['shop'], 'url' => $b['url'],
                        'vintage' => $b['vintage'], 'vintage_id' => (int)$b['vintage_id']] : null,
        'usual' => $lows ? round(median(array_values($lows)), 2) : null,
        'shops' => count($now),
        'offers' => array_map(fn($r) => ['shop' => $r['shop'], 'url' => $r['url'], 'price_home' => $r['price_home'],
                                         'vintage' => $r['vintage'], 'vintage_id' => (int)$r['vintage_id']], array_slice($now, 0, 8)),
    ];
}

function decorate($pdo, $uid, $e) {
    foreach (['id', 'wine_id', 'size_ml'] as $k) $e[$k] = (int)$e[$k];
    $e['vintage_id'] = $e['vintage_id'] === null ? null : (int)$e['vintage_id'];
    $e['vintage'] = $e['vintage'] === null ? null : (int)$e['vintage'];
    $e['target_price'] = $e['target_price'] === null ? null : (float)$e['target_price'];
    $o = $pdo->prepare("SELECT COUNT(*) FROM cellar_bottles b JOIN cellar_vintages v ON v.id = b.vintage_id
                        WHERE b.user_id = ? AND b.status = 'in_cellar' AND " . ($e['vintage_id'] ? 'v.id = ?' : 'v.wine_id = ?'));
    $o->execute([$uid, $e['vintage_id'] ?: $e['wine_id']]);
    $e['owned'] = (int)$o->fetchColumn();
    $e += summarize(scope_prices($pdo, $e));
    // Stored flags come from the last check; the target one follows the target as you edit it.
    $flags = json_decode((string)$e['flags'], true) ?: [];
    if ($e['target_price'] && $e['best'] && $e['best']['price_home'] <= $e['target_price']) {
        array_unshift($flags, ['key' => 'target', 'text' => 'At or under your target of ' . kr($e['target_price'])]);
    }
    $e['flags'] = $flags;
    unset($e['last_offer_count']);
    return $e;
}

function one($pdo, $uid, $id) {
    $r = load_entries($pdo, $uid, $id);
    if (!$r) fail(404, 'not on your watchlist');
    return $r[0];
}

function target_value($d) {
    if (!array_key_exists('target_price', $d) || $d['target_price'] === '' || $d['target_price'] === null) return null;
    $t = (float)$d['target_price'];
    if ($t <= 0) fail(400, 'target price must be more than 0');
    return round($t, 2);
}

// ── Check one entry: look up shop prices, then work out what changed ───────
function check_entry($pdo, $uid, $id, $force) {
    $s = $pdo->prepare("SELECT wl.*, v.vintage, w.name, w.appellation, w.region, w.country, p.name AS producer
                        FROM cellar_watchlist wl JOIN cellar_wines w ON w.id = wl.wine_id
                        JOIN cellar_producers p ON p.id = w.producer_id
                        LEFT JOIN cellar_vintages v ON v.id = wl.vintage_id
                        WHERE wl.id = ? AND wl.user_id = ?");
    $s->execute([$id, $uid]);
    $e = $s->fetch();
    if (!$e) fail(404, 'not on your watchlist');
    $today = date('Y-m-d');
    if (!$force && $e['last_checked_at'] && substr($e['last_checked_at'], 0, 10) === $today) return one($pdo, $uid, $id) + ['cached' => true];
    if (!gemini_ready()) fail(503, 'Price lookups aren’t set up yet (missing GEMINI_API_KEY).');
    @set_time_limit(100);

    $size = (int)$e['size_ml'];
    $any = $e['vintage_id'] === null;
    $before = scope_prices($pdo, $e);
    $earlier = array_values(array_filter($before, fn($r) => $r['observed_on'] < $today));
    $todayAlready = count($before) > count($earlier);

    $found = ['offers' => [], 'notes' => ''];
    // A one-vintage entry that was already looked up today (e.g. on the wine page) reuses that check.
    if ($force || $any || !$todayAlready) {
        require_ai_consent($pdo, $user);
        $w = ['producer' => $e['producer'], 'name' => $e['name'], 'appellation' => $e['appellation'],
              'region' => $e['region'], 'country' => $e['country']];
        $found = find_offers($w, $any ? null : (int)$e['vintage'], $size);
        if ($found === null) fail(502, 'Couldn’t read prices from the search — try again.');
        $byVintage = [];
        foreach ($found['offers'] as $o) $byVintage[$any ? $o['vintage'] : (int)$e['vintage']][] = $o;
        foreach ($byVintage as $year => $offers) {
            $vid = $any ? ensure_vintage($pdo, (int)$e['wine_id'], $year) : (int)$e['vintage_id'];
            store_offers($pdo, $vid, $size, $offers, $force);
        }
    }

    $now = array_values(array_filter(scope_prices($pdo, $e), fn($r) => $r['observed_on'] === $today));
    usort($now, fn($a, $b) => $a['price_home'] <=> $b['price_home']);
    $flags = [];

    // Price drop: today's best vs. the median of earlier daily lows.
    $lows = [];
    foreach ($earlier as $r) $lows[$r['observed_on']] = min($lows[$r['observed_on']] ?? INF, $r['price_home']);
    $usual = $lows ? median(array_values($lows)) : null;
    if ($now && $usual && $now[0]['price_home'] <= $usual * (1 - DROP_SHARE)) {
        $pct = (int)round((1 - $now[0]['price_home'] / $usual) * 100);
        $flags[] = ['key' => 'drop', 'text' => "$pct% under the usual " . kr($usual)];
    }

    // Back in shops / a shop that hasn't had it before.
    if ($now && $e['last_offer_count'] !== null && (int)$e['last_offer_count'] === 0) {
        $flags[] = ['key' => 'stock', 'text' => 'Back in shops'];
    } elseif ($now && $earlier) {
        $known = array_flip(array_map(fn($r) => mb_strtolower($r['shop']), $earlier));
        $new = array_values(array_unique(array_map(fn($r) => $r['shop'],
            array_filter($now, fn($r) => !isset($known[mb_strtolower($r['shop'])])))));
        if ($new) $flags[] = ['key' => 'stock', 'text' => (count($new) === 1 ? 'New shop: ' : 'New shops: ') . implode(', ', array_slice($new, 0, 3))];
    }

    // Any-vintage entries: a vintage newer than any seen in shops before. The first check sets the baseline.
    $latestSeen = $e['latest_vintage_seen'] === null ? null : (int)$e['latest_vintage_seen'];
    if ($any) {
        $newest = 0; // from what the search found, also offers in currencies without an ECB rate
        foreach ($found['offers'] as $o) $newest = max($newest, (int)$o['vintage']);
        if ($newest && $latestSeen !== null && $newest > $latestSeen) $flags[] = ['key' => 'vintage', 'text' => "New vintage in shops: $newest"];
        if ($newest) $latestSeen = max($latestSeen ?? 0, $newest);
    }

    $pdo->prepare("UPDATE cellar_watchlist SET last_checked_at = NOW(), last_offer_count = ?, latest_vintage_seen = ?, flags = ?
                   WHERE id = ? AND user_id = ?")
        ->execute([count($now), $latestSeen, json_encode($flags), $id, $uid]);
    return one($pdo, $uid, $id) + ['found' => count($now), 'notes' => $found['notes']];
}

$method = method();
$id = (int)($_GET['id'] ?? 0);

if ($method === 'GET') out(load_entries($pdo, $uid));

if ($method === 'POST' && ($_GET['action'] ?? '') === 'check') {
    $d = body();
    out(check_entry($pdo, $uid, (int)($d['id'] ?? 0), !empty($d['force'])));
}

if ($method === 'POST') {
    $d = body();
    $wid = (int)($d['wine_id'] ?? 0);
    $vid = !empty($d['vintage_id']) ? (int)$d['vintage_id'] : null;
    if (!$wid) fail(400, 'wine_id required');
    if (!load_wine($pdo, $wid)) fail(404, 'wine not found');
    if ($vid) {
        $c = $pdo->prepare("SELECT 1 FROM cellar_vintages WHERE id = ? AND wine_id = ?");
        $c->execute([$vid, $wid]);
        if (!$c->fetchColumn()) fail(400, 'that vintage belongs to another wine');
    }
    $dup = $pdo->prepare("SELECT id FROM cellar_watchlist WHERE user_id = ? AND wine_id = ? AND vintage_id <=> ?");
    $dup->execute([$uid, $wid, $vid]);
    if ($have = $dup->fetchColumn()) out(['error' => 'already on your watchlist', 'id' => (int)$have], 409);
    $note = trim((string)($d['note'] ?? ''));
    $pdo->prepare("INSERT INTO cellar_watchlist (user_id, wine_id, vintage_id, target_price, note) VALUES (?, ?, ?, ?, ?)")
        ->execute([$uid, $wid, $vid, target_value($d), $note === '' ? null : mb_substr($note, 0, 500)]);
    out(one($pdo, $uid, (int)$pdo->lastInsertId()), 201);
}

if ($method === 'PUT') {
    one($pdo, $uid, $id); // 404 unless it's yours
    $d = body();
    $f = [];
    if (array_key_exists('target_price', $d)) $f['target_price'] = target_value($d);
    if (array_key_exists('note', $d)) { $n = trim((string)$d['note']); $f['note'] = $n === '' ? null : mb_substr($n, 0, 500); }
    update_row($pdo, 'cellar_watchlist', $id, $f, 'AND user_id = ?', [$uid]);
    out(one($pdo, $uid, $id));
}

if ($method === 'DELETE') {
    $pdo->prepare("DELETE FROM cellar_watchlist WHERE id = ? AND user_id = ?")->execute([$id, $uid]);
    out(['ok' => true]);
}
fail(405, 'Method not allowed');
