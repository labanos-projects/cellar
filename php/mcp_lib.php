<?php
// MCP (flag 'mcp'): lets a user's own AI assistant (Claude, ChatGPT, Cursor …) read and update their cellar.
// mcp.php speaks the protocol; this file has the access tokens and the tools. Not served directly (.htaccess).
//
// Access tokens (cellar_api_tokens) are separate from app sessions on purpose: they only open mcp.php,
// never the app's own endpoints, each one has a name ("Claude on my laptop"), shows when it was last used,
// and can be revoked from the app (More → AI assistants) without logging anything else out.
// Only a SHA-256 of the token is stored; the token itself is shown once, when it is made.
//
// Every tool works on the token owner's cellar only, the same way the app's endpoints do
// (catalogue rows — wines, vintages, expert scores — are shared, as in the app).
require_once __DIR__ . '/catalog_lib.php';
require_once __DIR__ . '/value_lib.php';
require_once __DIR__ . '/oauth_lib.php';

const MCP_TOKEN_PREFIX = 'cellar_';
const MCP_MAX_TOKENS = 10;

function mcp_migrate($pdo) {
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_api_tokens (
        id            INT AUTO_INCREMENT PRIMARY KEY,
        user_id       INT NOT NULL,
        name          VARCHAR(80) NOT NULL,
        token_hash    CHAR(64) NOT NULL,
        token_hint    VARCHAR(8) NOT NULL COMMENT 'last 4 characters, so the user can tell tokens apart',
        created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_used_at  DATETIME NULL,
        revoked_at    DATETIME NULL,
        UNIQUE KEY uniq_api_token (token_hash),
        KEY idx_api_token_user (user_id),
        CONSTRAINT fk_api_token_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    // OAuth (oauth_lib.php): access tokens issued to a connected app belong to a grant and expire.
    // Hand-made tokens have neither (grant_id NULL, expires_at NULL).
    try {
        $have = $pdo->query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
                             AND TABLE_NAME = 'cellar_api_tokens'")->fetchAll(PDO::FETCH_COLUMN);
        if (!in_array('grant_id', $have, true)) {
            $pdo->exec("ALTER TABLE cellar_api_tokens ADD COLUMN grant_id INT NULL AFTER user_id,
                        ADD COLUMN expires_at DATETIME NULL AFTER last_used_at, ADD KEY idx_api_token_grant (grant_id)");
        }
    } catch (Throwable $e) {
        error_log('migration cellar_api_tokens.grant_id: ' . $e->getMessage());
    }
    oauth_migrate($pdo);
}

// ── Tokens ───────────────────────────────────────────────────────────────────────────────────────────────────

function mcp_create_token($pdo, $uid, $name) {
    $n = $pdo->prepare("SELECT COUNT(*) FROM cellar_api_tokens WHERE user_id = ? AND revoked_at IS NULL AND grant_id IS NULL");
    $n->execute([$uid]);
    if ((int)$n->fetchColumn() >= MCP_MAX_TOKENS) fail(400, 'You have ' . MCP_MAX_TOKENS . ' tokens already — revoke one first.');
    $token = MCP_TOKEN_PREFIX . bin2hex(random_bytes(24));
    $pdo->prepare("INSERT INTO cellar_api_tokens (user_id, name, token_hash, token_hint) VALUES (?, ?, ?, ?)")
        ->execute([$uid, $name, hash('sha256', $token), substr($token, -4)]);
    return ['id' => (int)$pdo->lastInsertId(), 'token' => $token];
}

function mcp_tokens($pdo, $uid) {
    $s = $pdo->prepare("SELECT id, name, token_hint, created_at, last_used_at FROM cellar_api_tokens
                        WHERE user_id = ? AND revoked_at IS NULL AND grant_id IS NULL ORDER BY created_at DESC");
    $s->execute([$uid]);
    return array_map(fn($t) => ['id' => (int)$t['id']] + $t, $s->fetchAll());
}

// The member behind an access token (same shape as current_user()), or null. Disabled members are out at once.
function mcp_user($pdo) {
    $token = bearer_token();
    if (!$token || strpos($token, MCP_TOKEN_PREFIX) !== 0) return null;
    // Hand-made tokens, or access tokens of a connected app whose grant is still live and that haven't expired.
    $s = $pdo->prepare("SELECT u.id, u.name, u.email, m.is_admin, t.id AS token_id, t.last_used_at, t.grant_id
                        FROM cellar_api_tokens t
                        JOIN users u ON u.id = t.user_id
                        JOIN cellar_members m ON m.user_id = u.id AND m.status = 'active'
                        LEFT JOIN cellar_oauth_grants g ON g.id = t.grant_id
                        WHERE t.token_hash = ? AND t.revoked_at IS NULL
                          AND (t.expires_at IS NULL OR t.expires_at > NOW())
                          AND (t.grant_id IS NULL OR (g.revoked_at IS NULL AND g.user_id = t.user_id))");
    $s->execute([hash('sha256', $token)]);
    $u = $s->fetch();
    if (!$u) return null;
    if (!$u['last_used_at'] || strtotime($u['last_used_at']) < time() - 300) {
        $pdo->prepare("UPDATE cellar_api_tokens SET last_used_at = NOW() WHERE id = ?")->execute([$u['token_id']]);
        if ($u['grant_id']) $pdo->prepare("UPDATE cellar_oauth_grants SET last_used_at = NOW() WHERE id = ?")->execute([$u['grant_id']]);
    }
    return ['id' => (int)$u['id'], 'name' => $u['name'], 'email' => $u['email'], 'is_admin' => (bool)$u['is_admin']];
}

// ── Helpers ───────────────────────────────────────────────────────────────────────────────────────────────────

// Drops nulls and empty strings, so answers stay short (they count against the assistant's context).
function mcp_compact($a) {
    $out = [];
    foreach ($a as $k => $v) {
        if (is_array($v)) { $v = mcp_compact($v); if ($v === [] && !is_int($k)) continue; }
        if ($v === null || $v === '') continue;
        $out[$k] = $v;
    }
    return array_keys($out) === range(0, count($out) - 1) ? array_values($out) : $out;
}

// Same rules as windowStatus() in app/src/wine.js.
function mcp_window($v, $year = null) {
    $year = $year ?: (int)date('Y');
    $from = (int)($v['drink_from'] ?? 0) ?: null; $until = (int)($v['drink_until'] ?? 0) ?: null;
    $pf = (int)($v['peak_from'] ?? 0) ?: null;    $pu = (int)($v['peak_until'] ?? 0) ?: null;
    if (!$from && !$until) return null;
    if ($from && $year < $from) [$k, $t] = ['hold', "Keep until $from"];
    elseif ($until && $year > $until) [$k, $t] = ['past', "Drink up — window closed $until"];
    elseif ($pf && $pu && $year >= $pf && $year <= $pu) [$k, $t] = ['peak', 'At its peak, drink by ' . ($until ?: $pu)];
    elseif ($until && $until - $year <= 1) [$k, $t] = ['soon', "Drink by $until"];
    else [$k, $t] = ['ready', $until ? "Ready, drink by $until" : "Ready since $from"];
    return ['from' => $from, 'until' => $until, 'peak_from' => $pf, 'peak_until' => $pu, 'status' => $k, 'text' => $t];
}

function mcp_int($v, $min, $max, $what) {
    if ($v === null || $v === '') return null;
    if (!is_numeric($v) || (int)$v != $v || $v < $min || $v > $max) fail(400, "$what must be a whole number from $min to $max");
    return (int)$v;
}

function mcp_words($q) {
    return array_values(array_filter(preg_split('/\s+/u', trim((string)$q)), fn($w) => $w !== ''));
}

// "Searchable text" of a cellar row, for word-by-word LIKE filters (the collation ignores case and accents).
const MCP_HAYSTACK = "CONCAT_WS(' ', p.name, w.name, w.country, w.region, w.subregion, w.appellation, w.classification,
    w.bottler, w.spirit_type, w.style, v.cask, v.edition, IF(v.vintage > 0, v.vintage, 'NV'),
    (SELECT GROUP_CONCAT(g.name SEPARATOR ' ') FROM cellar_wine_grapes wg JOIN cellar_grapes g ON g.id = wg.grape_id WHERE wg.wine_id = w.id))";

function mcp_vintage_row($pdo, $vid) {
    $s = $pdo->prepare("SELECT v.*, w.name AS wine_name, w.kind, w.style, w.spirit_type, w.bottler, w.country, w.region,
                               w.subregion, w.appellation, w.classification, w.producer_id, p.name AS producer
                        FROM cellar_vintages v JOIN cellar_wines w ON w.id = v.wine_id
                        JOIN cellar_producers p ON p.id = w.producer_id WHERE v.id = ?");
    $s->execute([(int)$vid]);
    return $s->fetch() ?: fail(404, "No vintage with id $vid — use search_cellar or search_catalogue to find the right vintage_id");
}

function mcp_label($r) {
    $y = (int)$r['vintage'] ? (string)$r['vintage'] : 'NV';
    if (($r['kind'] ?? '') === 'spirit') {
        $y = $r['age_years'] ? ((int)$r['age_years']) . " yo" : ((int)$r['vintage'] ? (string)$r['vintage'] : 'NAS');
    }
    return trim("{$r['producer']} {$r['wine_name']} $y");
}

function mcp_in_cellar($pdo, $uid, $vid) {
    $s = $pdo->prepare("SELECT size_ml, COUNT(*) AS n FROM cellar_bottles WHERE user_id = ? AND vintage_id = ? AND status = 'in_cellar'
                        GROUP BY size_ml ORDER BY size_ml");
    $s->execute([$uid, $vid]);
    $out = [];
    foreach ($s->fetchAll() as $r) $out[(string)$r['size_ml']] = (int)$r['n'];
    return $out;
}

// ── Tools ───────────────────────────────────────────────────────────────────────────────────────────────────

const MCP_STYLES = ['red', 'white', 'rose', 'orange', 'sparkling', 'dessert', 'fortified', 'whisky', 'other'];
const MCP_DRINK = ['hold', 'ready', 'peak', 'soon', 'past', 'unknown', 'drinkable'];

function mcp_tools($pdo, $user) {
    $whisky = feature_on($pdo, $user, 'whisky');
    $value = feature_on($pdo, $user, 'value');
    $ro = ['readOnlyHint' => true, 'destructiveHint' => false, 'openWorldHint' => false];
    $vid = ['type' => 'integer', 'description' => 'vintage_id from search_cellar or search_catalogue'];
    $year = 'Vintage year' . ($whisky ? ' (for whisky: the distilled year)' : '') . '; 0 = non-vintage / unknown';

    $tools = [
        'search_cellar' => [
            'title' => 'Search my cellar',
            'description' => 'Bottles that are in the cellar now, one row per wine/vintage/bottle size with the number of bottles '
                . 'and the drinking window. With no arguments it lists the whole cellar. Every word of `query` must match '
                . '(producer, wine, region, appellation, grape, country, vintage …; case and accents ignored). '
                . 'Use `drink` to find what to open: drinkable = ready, at peak, drink soon or past its window.',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'query' => ['type' => 'string', 'description' => 'e.g. "barolo 2016" or "chablis"'],
                'kind' => ['type' => 'string', 'enum' => $whisky ? ['wine', 'spirit'] : ['wine']],
                'style' => ['type' => 'string', 'enum' => MCP_STYLES],
                'drink' => ['type' => 'string', 'enum' => MCP_DRINK,
                            'description' => 'hold = too young; ready; peak; soon = drink this or next year; past = window closed; unknown = no window'],
                'limit' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 300, 'default' => 150],
            ]],
            'annotations' => $ro,
        ],
        'get_wine' => [
            'title' => 'Wine details',
            'description' => 'Everything about one vintage: the wine, grapes, origin, drinking window, my bottles (with purchase '
                . 'price, date and shop), what happened to bottles already taken out, my private note and rating, expert scores'
                . ($value ? ', estimated value' : '') . ', recent shop prices, and the other vintages of the same wine I own.',
            'inputSchema' => ['type' => 'object', 'properties' => ['vintage_id' => $vid], 'required' => ['vintage_id']],
            'annotations' => $ro,
        ],
        'cellar_overview' => [
            'title' => 'Cellar overview',
            'description' => 'Totals for my cellar: bottles by kind, style, country and drinking-window status'
                . ($value ? ', plus the estimated value in DKK' : '') . '.',
            'inputSchema' => ['type' => 'object', 'properties' => new stdClass()],
            'annotations' => $ro,
        ],
        'drinking_history' => [
            'title' => 'Drinking history',
            'description' => 'Bottles that have left the cellar (drunk, gifted, sold or lost), newest first, with the note written when they were taken out.',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'query' => ['type' => 'string', 'description' => 'optional words that must all match the wine'],
                'status' => ['type' => 'string', 'enum' => ['consumed', 'gifted', 'sold', 'lost']],
                'since' => ['type' => 'string', 'description' => 'YYYY-MM-DD'],
                'limit' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 200, 'default' => 50],
            ]],
            'annotations' => $ro,
        ],
        'search_catalogue' => [
            'title' => 'Search the wine catalogue',
            'description' => 'The shared catalogue of every wine' . ($whisky ? ' and whisky' : '') . ' known to the app, owned or not, '
                . 'with wine_id and the known vintages (vintage_id). Use it before add_bottles or watch_wine so a wine that '
                . 'already exists is reused instead of created twice.',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'query' => ['type' => 'string', 'description' => 'producer and/or wine name; every word must match'],
                'limit' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 50, 'default' => 15],
            ], 'required' => ['query']],
            'annotations' => $ro,
        ],
        'list_watchlist' => [
            'title' => 'My watchlist',
            'description' => 'Wines I follow in shops (owned or not), with my target price and what the last price check noticed.',
            'inputSchema' => ['type' => 'object', 'properties' => new stdClass()],
            'annotations' => $ro,
        ],
        'add_bottles' => [
            'title' => 'Add bottles to my cellar',
            'description' => 'Adds bottles. Identify the wine with ONE of: `vintage_id`; `wine_id` + `vintage`; or, for a wine '
                . 'not in the catalogue yet, `producer` + `wine_name` (+ origin, style, grapes). Search the catalogue first. '
                . 'A wine with the same producer and name is reused, never duplicated. The drinking window and ABV only fill '
                . 'gaps — they never overwrite what is stored. Prices are per bottle.',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'vintage_id' => $vid,
                'wine_id' => ['type' => 'integer'],
                'producer' => ['type' => 'string', 'description' => $whisky ? 'winery / château, or distillery' : 'winery / château'],
                'wine_name' => ['type' => 'string', 'description' => 'cuvée / wine name without producer and year, e.g. "Barolo Monvigliero"'],
                'kind' => ['type' => 'string', 'enum' => $whisky ? ['wine', 'spirit'] : ['wine'], 'default' => 'wine'],
                'style' => ['type' => 'string', 'enum' => MCP_STYLES],
                'country' => ['type' => 'string'], 'region' => ['type' => 'string'],
                'subregion' => ['type' => 'string'], 'appellation' => ['type' => 'string'],
                'grapes' => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'largest share first'],
                'vintage' => ['type' => 'integer', 'description' => $year],
                'qty' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 120, 'default' => 1],
                'size_ml' => ['type' => 'integer', 'description' => '750 = standard bottle, 1500 = magnum, 375 = half' . ($whisky ? ', 700 = usual whisky bottle' : ''), 'default' => 750],
                'purchase_price' => ['type' => 'number', 'description' => 'per bottle'],
                'purchase_currency' => ['type' => 'string', 'default' => 'DKK'],
                'purchase_date' => ['type' => 'string', 'description' => 'YYYY-MM-DD'],
                'vendor' => ['type' => 'string', 'description' => 'shop it was bought from'],
                'drink_from' => ['type' => 'integer'], 'drink_until' => ['type' => 'integer'],
                'alcohol_pct' => ['type' => 'number'],
            ] + ($whisky ? [
                'bottler' => ['type' => 'string', 'description' => 'independent bottler; leave out for the distillery’s own bottling'],
                'spirit_type' => ['type' => 'string', 'description' => 'e.g. Single Malt Scotch Whisky'],
                'age_years' => ['type' => 'integer'], 'bottled_year' => ['type' => 'integer'],
                'cask' => ['type' => 'string'], 'cask_no' => ['type' => 'string'], 'edition' => ['type' => 'string'],
            ] : [])],
            'annotations' => ['readOnlyHint' => false, 'destructiveHint' => false, 'idempotentHint' => false, 'openWorldHint' => false],
        ],
        'remove_bottles' => [
            'title' => 'Take bottles out',
            'description' => 'Takes bottles out of the cellar because they were drunk, gifted, sold or lost (kept as history, '
                . 'oldest-added first). Use delete_bottles instead for bottles that were added by mistake.',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'vintage_id' => $vid,
                'qty' => ['type' => 'integer', 'minimum' => 1, 'default' => 1],
                'size_ml' => ['type' => 'integer', 'description' => 'needed only if I have this vintage in more than one size'],
                'status' => ['type' => 'string', 'enum' => ['consumed', 'gifted', 'sold', 'lost'], 'default' => 'consumed'],
                'note' => ['type' => 'string', 'description' => 'e.g. occasion, who it was shared with, how it tasted'],
            ], 'required' => ['vintage_id']],
            'annotations' => ['readOnlyHint' => false, 'destructiveHint' => true, 'idempotentHint' => false, 'openWorldHint' => false],
        ],
        'delete_bottles' => [
            'title' => 'Delete bottles added by mistake',
            'description' => 'Deletes bottles that should never have been added (no history kept). Only bottles still in the '
                . 'cellar; take bottle_ids from add_bottles or get_wine.',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'bottle_ids' => ['type' => 'array', 'items' => ['type' => 'integer'], 'minItems' => 1, 'maxItems' => 120],
            ], 'required' => ['bottle_ids']],
            'annotations' => ['readOnlyHint' => false, 'destructiveHint' => true, 'idempotentHint' => true, 'openWorldHint' => false],
        ],
        'set_note' => [
            'title' => 'Write my note',
            'description' => 'My private note on a vintage (one per vintage, kept after the bottles are gone). '
                . 'Appends by default; mode=replace overwrites (an empty note with replace deletes it).',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'vintage_id' => $vid,
                'note' => ['type' => 'string'],
                'mode' => ['type' => 'string', 'enum' => ['append', 'replace'], 'default' => 'append'],
            ], 'required' => ['vintage_id', 'note']],
            'annotations' => ['readOnlyHint' => false, 'destructiveHint' => true, 'idempotentHint' => false, 'openWorldHint' => false],
        ],
        'set_rating' => [
            'title' => 'Set my rating',
            'description' => 'My private 100-point rating of a vintage (half points allowed). rating = null removes it.',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'vintage_id' => $vid,
                'rating' => ['type' => ['number', 'null'], 'minimum' => 0, 'maximum' => 100],
            ], 'required' => ['vintage_id', 'rating']],
            'annotations' => ['readOnlyHint' => false, 'destructiveHint' => false, 'idempotentHint' => true, 'openWorldHint' => false],
        ],
        'watch_wine' => [
            'title' => 'Watch a wine',
            'description' => 'Puts a wine on my watchlist to follow its price in shops. vintage_id left out = any vintage. '
                . 'The price check itself runs from the app.',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'wine_id' => ['type' => 'integer'],
                'vintage_id' => $vid,
                'target_price' => ['type' => 'number', 'description' => 'DKK per bottle'],
                'note' => ['type' => 'string'],
            ], 'required' => ['wine_id']],
            'annotations' => ['readOnlyHint' => false, 'destructiveHint' => false, 'idempotentHint' => true, 'openWorldHint' => false],
        ],
    ];
    // securitySchemes: ChatGPT reads it per tool; every tool needs the signed-in user (OAuth scope 'cellar').
    $list = [];
    foreach ($tools as $name => $t) $list[] = ['name' => $name] + $t + ['securitySchemes' => [['type' => 'oauth2', 'scopes' => [OAUTH_SCOPE]]]];
    return $list;
}

// Runs one tool. Returns data (JSON-encoded for the assistant); fail() inside throws ApiError → a tool error.
function mcp_call($pdo, $user, $name, $a) {
    $uid = $user['id'];
    $whisky = feature_on($pdo, $user, 'whisky');
    switch ($name) {
        case 'search_cellar':      return mcp_search_cellar($pdo, $uid, $a, $whisky);
        case 'get_wine':           return mcp_get_wine($pdo, $user, $a);
        case 'cellar_overview':    return mcp_overview($pdo, $user, $whisky);
        case 'drinking_history':   return mcp_history($pdo, $uid, $a);
        case 'search_catalogue':   return mcp_search_catalogue($pdo, $uid, $a, $whisky);
        case 'list_watchlist':     return mcp_watchlist($pdo, $uid);
        case 'add_bottles':        return mcp_add($pdo, $uid, $a, $whisky);
        case 'remove_bottles':     return mcp_remove($pdo, $uid, $a);
        case 'delete_bottles':     return mcp_delete($pdo, $uid, $a);
        case 'set_note':           return mcp_note($pdo, $uid, $a);
        case 'set_rating':         return mcp_rating($pdo, $uid, $a);
        case 'watch_wine':         return mcp_watch($pdo, $uid, $a);
    }
    throw new ApiError("Unknown tool: $name", -32602);
}

function mcp_cellar_row($r) {
    $spirit = $r['kind'] === 'spirit';
    return mcp_compact([
        'vintage_id' => (int)$r['vintage_id'], 'wine_id' => (int)$r['wine_id'],
        'producer' => $r['producer'], 'wine' => $r['wine_name'],
        'vintage' => (int)$r['vintage'] ? (int)$r['vintage'] : ($spirit ? null : 'NV'),
        'kind' => $spirit ? 'spirit' : null, 'style' => $r['style'],
        'country' => $r['country'], 'region' => $r['region'], 'subregion' => $r['subregion'], 'appellation' => $r['appellation'],
        'grapes' => $r['grapes'] ? explode('|', $r['grapes']) : null,
        'size_ml' => (int)$r['size_ml'], 'bottles' => (int)$r['bottles'],
        'window' => $spirit ? null : mcp_window($r),
        'age_years' => $r['age_years'] !== null ? (int)$r['age_years'] : null, 'bottled_year' => $r['bottled_year'],
        'alcohol_pct' => $r['alcohol_pct'] !== null ? (float)$r['alcohol_pct'] : null, 'bottler' => $r['bottler'],
        'cask' => $r['cask'], 'cask_no' => $r['cask_no'], 'edition' => $r['edition'],
    ]);
}

function mcp_search_cellar($pdo, $uid, $a, $whisky) {
    $where = ["b.user_id = ?", "b.status = 'in_cellar'"]; $params = [$uid];
    if (!$whisky) $where[] = "w.kind = 'wine'";
    if (!empty($a['kind']))  { $where[] = 'w.kind = ?';  $params[] = $a['kind']; }
    if (!empty($a['style'])) { $where[] = 'w.style = ?'; $params[] = $a['style']; }
    foreach (mcp_words($a['query'] ?? '') as $w) { $where[] = MCP_HAYSTACK . ' LIKE ?'; $params[] = "%$w%"; }
    $s = $pdo->prepare("SELECT v.id AS vintage_id, v.vintage, v.drink_from, v.drink_until, v.peak_from, v.peak_until,
                               v.bottled_year, v.age_years, v.alcohol_pct, v.cask, v.cask_no, v.edition,
                               w.id AS wine_id, w.name AS wine_name, w.kind, w.style, w.bottler,
                               w.country, w.region, w.subregion, w.appellation, p.name AS producer, b.size_ml,
                               (SELECT GROUP_CONCAT(g.name ORDER BY wg.percent DESC, g.name SEPARATOR '|')
                                  FROM cellar_wine_grapes wg JOIN cellar_grapes g ON g.id = wg.grape_id WHERE wg.wine_id = w.id) AS grapes,
                               COUNT(*) AS bottles
                        FROM cellar_bottles b JOIN cellar_vintages v ON v.id = b.vintage_id
                        JOIN cellar_wines w ON w.id = v.wine_id JOIN cellar_producers p ON p.id = w.producer_id
                        WHERE " . implode(' AND ', $where) . "
                        GROUP BY v.id, b.size_ml ORDER BY p.name, w.name, v.vintage");
    $s->execute($params);
    $rows = $s->fetchAll();

    if (!empty($a['drink'])) {
        $want = $a['drink'] === 'drinkable' ? ['ready', 'peak', 'soon', 'past'] : [$a['drink']];
        $rows = array_values(array_filter($rows, function ($r) use ($want) {
            if ($r['kind'] === 'spirit') return in_array('ready', $want, true); // whisky is always ready
            return in_array(mcp_window($r)['status'] ?? 'unknown', $want, true);
        }));
        // Most urgent first: past, soon, peak, ready.
        $order = ['past' => 0, 'soon' => 1, 'peak' => 2, 'ready' => 3, 'hold' => 4, 'unknown' => 5];
        usort($rows, fn($x, $y) => ($order[mcp_window($x)['status'] ?? 'unknown']) <=> ($order[mcp_window($y)['status'] ?? 'unknown'])
                                   ?: ((int)($x['drink_until'] ?: 9999) <=> (int)($y['drink_until'] ?: 9999)));
    }
    $limit = mcp_int($a['limit'] ?? null, 1, 300, 'limit') ?? 150;
    $total = array_sum(array_map(fn($r) => (int)$r['bottles'], $rows));
    return ['year' => (int)date('Y'), 'bottles' => $total, 'rows' => count($rows),
            'shown' => min($limit, count($rows)),
            'wines' => array_map('mcp_cellar_row', array_slice($rows, 0, $limit))];
}

function mcp_get_wine($pdo, $user, $a) {
    $uid = $user['id'];
    $vid = (int)($a['vintage_id'] ?? 0);
    $v = mcp_vintage_row($pdo, $vid);
    $spirit = $v['kind'] === 'spirit';

    $g = $pdo->prepare("SELECT g.name, wg.percent FROM cellar_wine_grapes wg JOIN cellar_grapes g ON g.id = wg.grape_id
                        WHERE wg.wine_id = ? ORDER BY wg.percent DESC, g.name");
    $g->execute([$v['wine_id']]);
    $grapes = array_map(fn($r) => $r['percent'] ? "{$r['name']} {$r['percent']}%" : $r['name'], $g->fetchAll());

    $s = $pdo->prepare("SELECT id, size_ml, status, purchase_price, purchase_currency, purchase_date, vendor, notes,
                               DATE(added_at) AS added_on, DATE(removed_at) AS removed_on, removal_note
                        FROM cellar_bottles WHERE user_id = ? AND vintage_id = ? ORDER BY status <> 'in_cellar', added_at, id");
    $s->execute([$uid, $vid]);
    // Bottles bought together look the same: one line per group, with a count and the bottle ids.
    $in = []; $out = [];
    foreach ($s->fetchAll() as $b) {
        if ($b['status'] === 'in_cellar') {
            $row = mcp_compact(['size_ml' => (int)$b['size_ml'],
                'price' => $b['purchase_price'] !== null ? (float)$b['purchase_price'] : null,
                'currency' => $b['purchase_price'] !== null ? $b['purchase_currency'] : null,
                'bought' => $b['purchase_date'], 'shop' => $b['vendor'], 'added' => $b['added_on'], 'notes' => $b['notes']]);
            $k = json_encode($row);
            $in[$k] = $in[$k] ?? ['bottles' => 0, 'bottle_ids' => []] + $row;
            $in[$k]['bottles']++; $in[$k]['bottle_ids'][] = (int)$b['id'];
        } else {
            $row = mcp_compact(['status' => $b['status'], 'on' => $b['removed_on'], 'note' => $b['removal_note'], 'size_ml' => (int)$b['size_ml']]);
            $k = json_encode($row);
            $out[$k] = $out[$k] ?? ['bottles' => 0] + $row;
            $out[$k]['bottles']++;
        }
    }
    $in = array_values($in); $out = array_values($out);

    $n = $pdo->prepare("SELECT note FROM cellar_notes WHERE user_id = ? AND vintage_id = ?");
    $n->execute([$uid, $vid]);
    $r = $pdo->prepare("SELECT rating FROM cellar_my_ratings WHERE user_id = ? AND vintage_id = ?");
    $r->execute([$uid, $vid]);
    $e = $pdo->prepare("SELECT e.name, e.scale, e.publication, r.score, r.score_text, r.note FROM cellar_expert_ratings r
                        JOIN cellar_experts e ON e.id = r.expert_id WHERE r.vintage_id = ? ORDER BY r.score / e.scale DESC");
    $e->execute([$vid]);
    $experts = array_map(fn($x) => mcp_compact(['expert' => $x['name'], 'score' => $x['score_text'] ?: (float)$x['score'],
                                                'scale' => (int)$x['scale'], 'publication' => $x['publication'], 'note' => $x['note']]), $e->fetchAll());

    // Latest shop check (one row per shop), newest day only.
    $p = $pdo->prepare("SELECT source AS shop, price, currency, size_ml, url, observed_on FROM cellar_market_prices
                        WHERE vintage_id = ? AND observed_on = (SELECT MAX(observed_on) FROM cellar_market_prices WHERE vintage_id = ?)
                        ORDER BY price LIMIT 8");
    $p->execute([$vid, $vid]);
    $shops = array_map(fn($x) => mcp_compact(['shop' => $x['shop'], 'price' => (float)$x['price'], 'currency' => $x['currency'],
                                              'size_ml' => (int)$x['size_ml'], 'url' => $x['url'], 'checked' => $x['observed_on']]), $p->fetchAll());

    $value = null;
    if (feature_on($pdo, $user, 'value')) {
        $sizes = array_unique(array_merge(array_column($in, 'size_ml'), [$spirit ? 700 : 750]));
        $vals = vintage_values($pdo, array_map(fn($sz) => [$vid, $sz], $sizes), $uid);
        $value = [];
        foreach ($vals as $k => $x) {
            [, $sz] = explode(':', $k);
            $value[] = mcp_compact(['size_ml' => (int)$sz, 'dkk_per_bottle' => $x['value'], 'low' => $x['low'], 'high' => $x['high'],
                                    'method' => $x['method'], 'confidence' => $x['confidence'], 'basis' => $x['basis']]);
        }
    }

    $o = $pdo->prepare("SELECT v.id, v.vintage, v.age_years, COUNT(b.id) AS bottles FROM cellar_vintages v
                        JOIN cellar_bottles b ON b.vintage_id = v.id AND b.user_id = ? AND b.status = 'in_cellar'
                        WHERE v.wine_id = ? AND v.id <> ? GROUP BY v.id ORDER BY v.vintage");
    $o->execute([$uid, $v['wine_id'], $vid]);
    $others = array_map(fn($x) => mcp_compact(['vintage_id' => (int)$x['id'], 'vintage' => (int)$x['vintage'] ?: ($spirit ? null : 'NV'),
                                               'age_years' => $x['age_years'], 'bottles' => (int)$x['bottles']]), $o->fetchAll());

    return mcp_compact([
        'vintage_id' => $vid, 'wine_id' => (int)$v['wine_id'], 'label' => mcp_label($v),
        'producer' => $v['producer'], 'wine' => $v['wine_name'],
        'vintage' => (int)$v['vintage'] ?: ($spirit ? null : 'NV'), 'kind' => $v['kind'], 'style' => $v['style'],
        'country' => $v['country'], 'region' => $v['region'], 'subregion' => $v['subregion'],
        'appellation' => $v['appellation'], 'classification' => $v['classification'], 'grapes' => $grapes,
        'alcohol_pct' => $v['alcohol_pct'] !== null ? (float)$v['alcohol_pct'] : null,
        'window' => $spirit ? null : mcp_window($v), 'window_source' => $v['window_source'],
        'whisky' => $spirit ? mcp_compact(['spirit_type' => $v['spirit_type'], 'bottler' => $v['bottler'], 'age_years' => $v['age_years'],
                     'bottled_year' => $v['bottled_year'], 'cask' => $v['cask'], 'cask_no' => $v['cask_no'], 'edition' => $v['edition']]) : null,
        'in_cellar' => $in, 'taken_out' => $out,
        'my_note' => $n->fetchColumn() ?: null,
        'my_rating' => ($x = $r->fetchColumn()) !== false ? (float)$x : null,
        'expert_scores' => $experts, 'value' => $value, 'shop_prices' => $shops,
        'other_vintages_in_cellar' => $others,
    ]);
}

function mcp_overview($pdo, $user, $whisky) {
    $s = $pdo->prepare("SELECT w.kind, w.style, w.country, v.drink_from, v.drink_until, v.peak_from, v.peak_until, COUNT(*) AS n
                        FROM cellar_bottles b JOIN cellar_vintages v ON v.id = b.vintage_id JOIN cellar_wines w ON w.id = v.wine_id
                        WHERE b.user_id = ? AND b.status = 'in_cellar'" . ($whisky ? '' : " AND w.kind = 'wine'") . "
                        GROUP BY w.kind, w.style, w.country, v.id");
    $s->execute([$user['id']]);
    $t = ['bottles' => 0, 'by_kind' => [], 'by_style' => [], 'by_country' => [], 'wine_by_window' => []];
    foreach ($s->fetchAll() as $r) {
        $n = (int)$r['n'];
        $t['bottles'] += $n;
        foreach (['by_kind' => $r['kind'], 'by_style' => $r['style'], 'by_country' => $r['country'] ?: 'not set'] as $k => $key) {
            $t[$k][$key] = ($t[$k][$key] ?? 0) + $n;
        }
        if ($r['kind'] === 'wine') {
            $st = mcp_window($r)['status'] ?? 'unknown';
            $t['wine_by_window'][$st] = ($t['wine_by_window'][$st] ?? 0) + $n;
        }
    }
    foreach (['by_kind', 'by_style', 'by_country', 'wine_by_window'] as $k) arsort($t[$k]);
    if (feature_on($pdo, $user, 'value')) {
        $v = cellar_value($pdo, $user['id']);
        $t['value_dkk'] = array_map(fn($x) => ['value' => $x['value'], 'low' => $x['low'], 'high' => $x['high'],
                                              'bottles_valued' => $x['valued'], 'bottles' => $x['bottles']],
                                    $whisky ? $v['totals'] : ['wine' => $v['totals']['wine']]);
        $t['most_valuable'] = array_map(fn($r) => mcp_compact(['vintage_id' => $r['vintage_id'],
            'label' => mcp_label(['producer' => $r['producer'], 'wine_name' => $r['name'], 'vintage' => $r['vintage'], 'kind' => 'wine', 'age_years' => null]) . ($r['kind'] === 'spirit' ? ' (whisky)' : ''),
            'bottles' => $r['bottles'], 'dkk_per_bottle' => $r['value']['value'] ?? null]), array_slice($v['rows'], 0, 5));
    }
    $t['year'] = (int)date('Y');
    return $t;
}

function mcp_history($pdo, $uid, $a) {
    $where = ["b.user_id = ?", "b.status <> 'in_cellar'"]; $params = [$uid];
    if (!empty($a['status'])) { $where[] = 'b.status = ?'; $params[] = $a['status']; }
    if (!empty($a['since'])) {
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $a['since'])) fail(400, 'since must be YYYY-MM-DD');
        $where[] = 'b.removed_at >= ?'; $params[] = $a['since'];
    }
    foreach (mcp_words($a['query'] ?? '') as $w) { $where[] = MCP_HAYSTACK . ' LIKE ?'; $params[] = "%$w%"; }
    $limit = mcp_int($a['limit'] ?? null, 1, 200, 'limit') ?? 50;
    $s = $pdo->prepare("SELECT DATE(b.removed_at) AS on_day, b.status, b.removal_note, b.size_ml, COUNT(*) AS bottles,
                               v.id AS vintage_id, v.vintage, v.age_years, w.name AS wine_name, w.kind, p.name AS producer
                        FROM cellar_bottles b JOIN cellar_vintages v ON v.id = b.vintage_id
                        JOIN cellar_wines w ON w.id = v.wine_id JOIN cellar_producers p ON p.id = w.producer_id
                        WHERE " . implode(' AND ', $where) . "
                        GROUP BY on_day, b.status, b.removal_note, b.size_ml, v.id
                        ORDER BY on_day DESC, p.name LIMIT $limit");
    $s->execute($params);
    return array_map(fn($r) => mcp_compact(['on' => $r['on_day'], 'status' => $r['status'], 'vintage_id' => (int)$r['vintage_id'],
        'label' => mcp_label($r), 'bottles' => (int)$r['bottles'], 'size_ml' => (int)$r['size_ml'], 'note' => $r['removal_note']]), $s->fetchAll());
}

function mcp_search_catalogue($pdo, $uid, $a, $whisky) {
    $words = mcp_words($a['query'] ?? '');
    if (!$words) fail(400, 'query required');
    $where = []; $params = [$uid];
    if (!$whisky) $where[] = "w.kind = 'wine'";
    foreach ($words as $w) {
        $where[] = "CONCAT_WS(' ', p.name, w.name, w.country, w.region, w.subregion, w.appellation, w.bottler) LIKE ?";
        $params[] = "%$w%";
    }
    $limit = mcp_int($a['limit'] ?? null, 1, 50, 'limit') ?? 15;
    $s = $pdo->prepare("SELECT w.id, w.name, w.kind, w.style, w.bottler, w.country, w.region, w.appellation, p.name AS producer,
                               (SELECT COUNT(*) FROM cellar_bottles b JOIN cellar_vintages v ON v.id = b.vintage_id
                                 WHERE v.wine_id = w.id AND b.user_id = ? AND b.status = 'in_cellar') AS in_cellar
                        FROM cellar_wines w JOIN cellar_producers p ON p.id = w.producer_id
                        WHERE " . implode(' AND ', $where) . " ORDER BY in_cellar > 0 DESC, p.name, w.name LIMIT $limit");
    $s->execute($params);
    $wines = $s->fetchAll();
    $vs = $pdo->prepare("SELECT v.id, v.vintage, v.age_years, v.bottled_year, v.cask_no,
                                (SELECT COUNT(*) FROM cellar_bottles b WHERE b.vintage_id = v.id AND b.user_id = ? AND b.status = 'in_cellar') AS mine
                         FROM cellar_vintages v WHERE v.wine_id = ? ORDER BY v.vintage DESC LIMIT 30");
    return array_map(function ($w) use ($vs, $uid) {
        $vs->execute([$uid, $w['id']]);
        $spirit = $w['kind'] === 'spirit';
        return mcp_compact(['wine_id' => (int)$w['id'], 'producer' => $w['producer'], 'wine' => $w['name'],
            'kind' => $spirit ? 'spirit' : null, 'style' => $w['style'], 'bottler' => $w['bottler'],
            'country' => $w['country'], 'region' => $w['region'], 'appellation' => $w['appellation'],
            'my_bottles' => (int)$w['in_cellar'],
            'vintages' => array_map(fn($v) => mcp_compact(['vintage_id' => (int)$v['id'],
                'vintage' => (int)$v['vintage'] ?: ($spirit ? null : 'NV'), 'age_years' => $v['age_years'],
                'bottled_year' => $v['bottled_year'], 'cask_no' => $v['cask_no'], 'my_bottles' => (int)$v['mine'] ?: null]), $vs->fetchAll())]);
    }, $wines);
}

function mcp_watchlist($pdo, $uid) {
    $s = $pdo->prepare("SELECT wl.id, wl.wine_id, wl.vintage_id, wl.target_price, wl.note, wl.flags, wl.last_checked_at,
                               w.name AS wine_name, w.kind, p.name AS producer, v.vintage, v.age_years
                        FROM cellar_watchlist wl JOIN cellar_wines w ON w.id = wl.wine_id
                        JOIN cellar_producers p ON p.id = w.producer_id LEFT JOIN cellar_vintages v ON v.id = wl.vintage_id
                        WHERE wl.user_id = ? ORDER BY p.name, w.name");
    $s->execute([$uid]);
    return array_map(fn($e) => mcp_compact([
        'wine_id' => (int)$e['wine_id'], 'vintage_id' => $e['vintage_id'] ? (int)$e['vintage_id'] : null,
        'label' => $e['vintage_id'] ? mcp_label($e) : trim("{$e['producer']} {$e['wine_name']}") . ' (any vintage)',
        'target_dkk' => $e['target_price'] !== null ? (float)$e['target_price'] : null, 'note' => $e['note'],
        'last_checked' => $e['last_checked_at'],
        'flags' => array_column(json_decode((string)$e['flags'], true) ?: [], 'text'),
    ]), $s->fetchAll());
}

// Find the wine by producer + name (any spelling of case/accents, preferring the same country), else create it.
function mcp_find_or_create_wine($pdo, $uid, $a, $whisky) {
    $producer = trim((string)($a['producer'] ?? ''));
    $name = trim((string)($a['wine_name'] ?? ''));
    if ($producer === '' || $name === '') fail(400, 'Give vintage_id, or wine_id + vintage, or producer + wine_name');
    $kind = ($a['kind'] ?? 'wine') === 'spirit' ? 'spirit' : 'wine';
    if ($kind === 'spirit' && !$whisky) fail(400, 'Whisky isn’t switched on for this account yet');
    $country = trim((string)($a['country'] ?? '')) ?: null;
    $s = $pdo->prepare("SELECT w.id FROM cellar_wines w JOIN cellar_producers p ON p.id = w.producer_id
                        WHERE p.name = ? AND w.name = ? ORDER BY (p.country <=> ?) DESC, w.id LIMIT 1");
    $s->execute([$producer, $name, $country]);
    if ($id = $s->fetchColumn()) return [(int)$id, false];

    // Same producer under another country spelling → reuse it rather than make a near-duplicate.
    $s = $pdo->prepare("SELECT id FROM cellar_producers WHERE name = ? ORDER BY (country <=> ?) DESC, id LIMIT 1");
    $s->execute([$producer, $country]);
    $pid = (int)$s->fetchColumn() ?: resolve_producer($pdo, ['producer' => ['name' => $producer, 'country' => $country, 'region' => $a['region'] ?? null]]);

    $style = $a['style'] ?? ($kind === 'spirit' ? 'whisky' : null);
    if ($style === null) fail(400, 'style is needed for a new wine (red, white, rose, sparkling …)');
    if (!in_array($style, MCP_STYLES, true)) fail(400, 'unknown style');
    $f = pick($a, ['country', 'region', 'subregion', 'appellation'] + ($kind === 'spirit' ? [4 => 'bottler', 5 => 'spirit_type'] : []));
    $f = ['producer_id' => $pid, 'name' => mb_substr($name, 0, 200), 'kind' => $kind, 'style' => $style, 'created_by' => $uid] + $f;
    $cols = array_keys($f);
    $pdo->prepare("INSERT INTO cellar_wines (`" . implode('`,`', $cols) . "`) VALUES (" . implode(',', array_fill(0, count($cols), '?')) . ")")
        ->execute(array_values($f));
    $wid = (int)$pdo->lastInsertId();
    if (!empty($a['grapes']) && is_array($a['grapes'])) set_grapes($pdo, $wid, array_slice($a['grapes'], 0, 12));
    return [$wid, true];
}

function mcp_add($pdo, $uid, $a, $whisky) {
    $qty = mcp_int($a['qty'] ?? 1, 1, 120, 'qty');
    $size = mcp_int($a['size_ml'] ?? null, 50, 30000, 'size_ml');
    if (isset($a['purchase_date']) && $a['purchase_date'] !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $a['purchase_date'])) fail(400, 'purchase_date must be YYYY-MM-DD');
    if (isset($a['purchase_price']) && $a['purchase_price'] !== null && (!is_numeric($a['purchase_price']) || $a['purchase_price'] < 0)) fail(400, 'purchase_price must be a number');
    $created = false;
    $pdo->beginTransaction();
    try {
        if (!empty($a['vintage_id'])) {
            $vid = (int)mcp_vintage_row($pdo, $a['vintage_id'])['id'];
        } else {
            if (!empty($a['wine_id'])) {
                $wid = (int)$a['wine_id'];
                if (!wine_kind($pdo, $wid)) fail(404, "No wine with id $wid");
            } else {
                [$wid, $created] = mcp_find_or_create_wine($pdo, $uid, $a, $whisky);
            }
            if (wine_kind($pdo, $wid) === 'spirit' && !$whisky) fail(400, 'Whisky isn’t switched on for this account yet');
            $rel = wine_kind($pdo, $wid) === 'spirit' ? pick($a, RELEASE_FIELDS) : [];
            $vid = ensure_vintage($pdo, $wid, $a['vintage'] ?? 0, $rel);
        }
        $v = mcp_vintage_row($pdo, $vid);
        if ($v['kind'] === 'spirit' && !$whisky) fail(400, 'Whisky isn’t switched on for this account yet');

        // Fill gaps only (like a scan): never overwrite a window or ABV that is already there.
        $gaps = [];
        foreach (['drink_from', 'drink_until', 'alcohol_pct'] as $k) {
            if ($v[$k] === null && isset($a[$k]) && is_numeric($a[$k])) $gaps[$k] = $a[$k];
        }
        if ((isset($gaps['drink_from']) || isset($gaps['drink_until'])) && $v['window_source'] === null) $gaps['window_source'] = 'AI assistant';
        if ($v['kind'] === 'spirit') unset($gaps['drink_from'], $gaps['drink_until'], $gaps['window_source']);
        if ($gaps) update_row($pdo, 'cellar_vintages', $vid, $gaps);

        $size = $size ?? ($v['kind'] === 'spirit' ? 700 : 750);
        $row = [$uid, $vid, $size,
                isset($a['purchase_price']) && $a['purchase_price'] !== '' ? round((float)$a['purchase_price'], 2) : null,
                strtoupper(substr(trim((string)($a['purchase_currency'] ?? '')) ?: 'DKK', 0, 3)),
                ($a['purchase_date'] ?? '') ?: null,
                mb_substr(trim((string)($a['vendor'] ?? '')), 0, 150) ?: null];
        $ins = $pdo->prepare("INSERT INTO cellar_bottles (user_id, vintage_id, size_ml, purchase_price, purchase_currency, purchase_date, vendor)
                              VALUES (?, ?, ?, ?, ?, ?, ?)");
        $ids = [];
        for ($i = 0; $i < $qty; $i++) { $ins->execute($row); $ids[] = (int)$pdo->lastInsertId(); }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    return ['added' => $qty, 'label' => mcp_label($v), 'vintage_id' => $vid, 'wine_id' => (int)$v['wine_id'],
            'new_wine_in_catalogue' => $created, 'size_ml' => $size, 'bottle_ids' => $ids,
            'now_in_cellar' => mcp_in_cellar($pdo, $uid, $vid), 'filled_in' => array_keys($gaps)];
}

function mcp_remove($pdo, $uid, $a) {
    $vid = (int)($a['vintage_id'] ?? 0);
    $v = mcp_vintage_row($pdo, $vid);
    $have = mcp_in_cellar($pdo, $uid, $vid);
    if (!$have) fail(409, mcp_label($v) . ' isn’t in your cellar');
    $size = mcp_int($a['size_ml'] ?? null, 50, 30000, 'size_ml');
    if ($size === null) {
        if (count($have) > 1) fail(400, 'You have this in more than one size (' . implode(', ', array_map(fn($s) => "$s ml", array_keys($have))) . ') — give size_ml');
        $size = (int)array_key_first($have);
    }
    $qty = mcp_int($a['qty'] ?? 1, 1, 120, 'qty');
    if (($have[(string)$size] ?? 0) < $qty) fail(409, 'Only ' . ($have[(string)$size] ?? 0) . " bottle(s) of " . mcp_label($v) . " in $size ml in your cellar");
    $status = $a['status'] ?? 'consumed';
    if (!in_array($status, ['consumed', 'gifted', 'sold', 'lost'], true)) fail(400, 'status must be consumed, gifted, sold or lost');
    $note = mb_substr(trim((string)($a['note'] ?? '')), 0, 1000) ?: null;
    $s = $pdo->prepare("SELECT id FROM cellar_bottles WHERE user_id = ? AND vintage_id = ? AND size_ml = ? AND status = 'in_cellar'
                        ORDER BY added_at, id LIMIT $qty");
    $s->execute([$uid, $vid, $size]);
    $ids = array_map('intval', $s->fetchAll(PDO::FETCH_COLUMN));
    $in = implode(',', array_fill(0, count($ids), '?'));
    $pdo->prepare("UPDATE cellar_bottles SET status = ?, removed_at = NOW(), removal_note = ? WHERE user_id = ? AND id IN ($in)")
        ->execute(array_merge([$status, $note, $uid], $ids));
    return ['removed' => count($ids), 'status' => $status, 'label' => mcp_label($v), 'vintage_id' => $vid,
            'left_in_cellar' => mcp_in_cellar($pdo, $uid, $vid) ?: 0];
}

function mcp_delete($pdo, $uid, $a) {
    $ids = array_values(array_unique(array_map('intval', is_array($a['bottle_ids'] ?? null) ? $a['bottle_ids'] : [])));
    if (!$ids) fail(400, 'bottle_ids required');
    if (count($ids) > 120) fail(400, 'too many bottles at once');
    $in = implode(',', array_fill(0, count($ids), '?'));
    $pdo->beginTransaction();
    $s = $pdo->prepare("SELECT id FROM cellar_bottles WHERE user_id = ? AND status = 'in_cellar' AND id IN ($in) FOR UPDATE");
    $s->execute(array_merge([$uid], $ids));
    if (count($s->fetchAll()) !== count($ids)) { $pdo->rollBack(); fail(404, 'Some of those bottles aren’t in your cellar (only bottles still in the cellar can be deleted)'); }
    $pdo->prepare("DELETE FROM cellar_bottles WHERE user_id = ? AND id IN ($in)")->execute(array_merge([$uid], $ids));
    $pdo->commit();
    return ['deleted' => $ids];
}

function mcp_note($pdo, $uid, $a) {
    $vid = (int)($a['vintage_id'] ?? 0);
    $v = mcp_vintage_row($pdo, $vid);
    $note = trim(str_replace("\r\n", "\n", (string)($a['note'] ?? '')));
    $s = $pdo->prepare("SELECT note FROM cellar_notes WHERE user_id = ? AND vintage_id = ?");
    $s->execute([$uid, $vid]);
    $old = $s->fetchColumn();
    if (($a['mode'] ?? 'append') !== 'replace' && $old !== false && $note !== '') $note = $old . "\n\n" . $note;
    if (($a['mode'] ?? 'append') !== 'replace' && $note === '') fail(400, 'note is empty');
    if (mb_strlen($note) > 4000) fail(400, 'The note would be over 4000 characters');
    if ($note === '') {
        $pdo->prepare("DELETE FROM cellar_notes WHERE user_id = ? AND vintage_id = ?")->execute([$uid, $vid]);
    } else {
        $pdo->prepare("INSERT INTO cellar_notes (user_id, vintage_id, note) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE note = VALUES(note)")
            ->execute([$uid, $vid, $note]);
    }
    return ['label' => mcp_label($v), 'my_note' => $note === '' ? null : $note];
}

function mcp_rating($pdo, $uid, $a) {
    $vid = (int)($a['vintage_id'] ?? 0);
    $v = mcp_vintage_row($pdo, $vid);
    $r = $a['rating'] ?? null;
    if ($r === null || $r === '') {
        $pdo->prepare("DELETE FROM cellar_my_ratings WHERE user_id = ? AND vintage_id = ?")->execute([$uid, $vid]);
        return ['label' => mcp_label($v), 'my_rating' => null];
    }
    $n = is_numeric($r) ? (float)$r : (is_numeric(str_replace(',', '.', (string)$r)) ? (float)str_replace(',', '.', (string)$r) : null);
    if ($n === null || $n < 0 || $n > 100) fail(400, 'rating must be a number from 0 to 100');
    $n = round($n * 2) / 2;
    $pdo->prepare("INSERT INTO cellar_my_ratings (user_id, vintage_id, rating) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE rating = VALUES(rating)")
        ->execute([$uid, $vid, $n]);
    return ['label' => mcp_label($v), 'my_rating' => $n];
}

function mcp_watch($pdo, $uid, $a) {
    $wid = (int)($a['wine_id'] ?? 0);
    if (!$wid || !wine_kind($pdo, $wid)) fail(404, 'No wine with that wine_id — use search_catalogue');
    $vid = !empty($a['vintage_id']) ? (int)$a['vintage_id'] : null;
    if ($vid && (int)mcp_vintage_row($pdo, $vid)['wine_id'] !== $wid) fail(400, 'that vintage belongs to another wine');
    $target = null;
    if (isset($a['target_price']) && $a['target_price'] !== null && $a['target_price'] !== '') {
        if (!is_numeric($a['target_price']) || $a['target_price'] <= 0) fail(400, 'target_price must be a positive number (DKK)');
        $target = round((float)$a['target_price'], 2);
    }
    $note = mb_substr(trim((string)($a['note'] ?? '')), 0, 500) ?: null;
    $dup = $pdo->prepare("SELECT id FROM cellar_watchlist WHERE user_id = ? AND wine_id = ? AND vintage_id <=> ?");
    $dup->execute([$uid, $wid, $vid]);
    if ($id = $dup->fetchColumn()) {
        $f = [];
        if ($target !== null) $f['target_price'] = $target;
        if ($note !== null) $f['note'] = $note;
        if ($f) update_row($pdo, 'cellar_watchlist', (int)$id, $f, 'AND user_id = ?', [$uid]);
        return ['already_watched' => true, 'updated' => array_keys($f)];
    }
    $pdo->prepare("INSERT INTO cellar_watchlist (user_id, wine_id, vintage_id, target_price, note) VALUES (?, ?, ?, ?, ?)")
        ->execute([$uid, $wid, $vid, $target, $note]);
    return ['watching' => true, 'wine_id' => $wid, 'vintage_id' => $vid, 'target_dkk' => $target];
}
