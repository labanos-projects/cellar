<?php
// What a bottle is worth, in DKK. Used by value.php (cellar total + one wine). Not served directly (.htaccess).
//
// For each vintage + bottle size the newest of these wins (shop prices on a tie):
//   1. shop prices  – the latest check in cellar_market_prices (median of that day's shop offers;
//                     auction rows only when no shop had it, as for sold-out whisky)
//   2. estimate     – a row in cellar_valuations: a nearby vintage's retail price, auction results,
//                     or similar wines (method + confidence + one line of basis + source links)
// On top of that each user can set their own value (cellar_my_values, private, from the wine page): for that user it
// always wins, until removed (method 'mine'); the shared value is still returned alongside it as 'shared'.
// When none exists, what you paid stands in (method 'paid', low confidence); else the bottle is unvalued.
// Shop checks older than SHOP_MAX_DAYS only count when nothing newer exists, and then as low confidence.
require_once __DIR__ . '/price_lib.php';

const SHOP_MAX_DAYS = 365;

// cellar_valuations: one estimate per vintage + bottle size, in DKK (shared catalogue data, like market prices),
// kept apart from cellar_market_prices so real shop offers are never mixed with estimates.
// Created here, like friend_lib.php's tables, so db_migrate.php stays untouched by this feature.
function value_migrate($pdo) {
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_valuations (
        vintage_id   INT NOT NULL,
        size_ml      SMALLINT UNSIGNED NOT NULL DEFAULT 750,
        value        DECIMAL(10,2) NOT NULL COMMENT 'DKK per bottle',
        low          DECIMAL(10,2) NULL,
        high         DECIMAL(10,2) NULL,
        method       ENUM('retail','retail_other_vintage','auction','comparable','manual') NOT NULL,
        confidence   ENUM('high','medium','low') NOT NULL DEFAULT 'medium',
        basis        VARCHAR(500) NULL COMMENT 'one line: what the value rests on',
        sources      TEXT NULL COMMENT 'URLs, separated by |',
        valued_on    DATE NOT NULL,
        added_by     INT NULL,
        updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (vintage_id, size_ml),
        CONSTRAINT fk_valuation_vintage FOREIGN KEY (vintage_id) REFERENCES cellar_vintages(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    // 2026-12-03: 'manual' was briefly how a hand-set value was stored here (shared). Hand-set values are now private
    // (cellar_my_values below) and 'manual' is no longer written; the ENUM value is harmless and stays.
    try {
        $t = (string)$pdo->query("SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
                                  AND TABLE_NAME = 'cellar_valuations' AND COLUMN_NAME = 'method'")->fetchColumn();
        if ($t !== '' && strpos($t, "'manual'") === false) {
            $pdo->exec("ALTER TABLE cellar_valuations MODIFY method
                        ENUM('retail','retail_other_vintage','auction','comparable','manual') NOT NULL");
        }
    } catch (Throwable $e) {
        error_log('migration cellar_valuations.method: ' . $e->getMessage());
    }
    // My value: what one user thinks a bottle is worth (DKK per bottle). Private, like cellar_my_ratings.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_my_values (
        user_id     INT NOT NULL,
        vintage_id  INT NOT NULL,
        size_ml     SMALLINT UNSIGNED NOT NULL DEFAULT 750,
        value       DECIMAL(10,2) NOT NULL COMMENT 'DKK per bottle',
        low         DECIMAL(10,2) NULL,
        high        DECIMAL(10,2) NULL,
        note        VARCHAR(300) NULL,
        updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, vintage_id, size_ml),
        KEY idx_my_value_vintage (vintage_id),
        CONSTRAINT fk_my_value_vintage FOREIGN KEY (vintage_id) REFERENCES cellar_vintages(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
}
const VALUE_METHODS = ['retail', 'retail_other_vintage', 'auction', 'comparable'];
const VALUE_CONFIDENCE = ['high', 'medium', 'low'];

// $pairs: [[vintage_id, size_ml], …] → ["vid:size" => value] (only for pairs that have one).
// value = ['value','low','high','method','confidence','basis','sources'[],'as_of']
function vintage_values($pdo, $pairs, $uid = null) {
    $vids = array_values(array_unique(array_map(fn($p) => (int)$p[0], $pairs)));
    if (!$vids) return [];
    $in = implode(',', array_fill(0, count($vids), '?'));

    // Latest check day per vintage+size, and every row of that day.
    $s = $pdo->prepare("SELECT m.vintage_id, m.size_ml, m.source, m.price, m.currency, m.observed_on
                        FROM cellar_market_prices m
                        JOIN (SELECT vintage_id, size_ml, MAX(observed_on) AS d FROM cellar_market_prices
                              WHERE vintage_id IN ($in) GROUP BY vintage_id, size_ml) last
                          ON last.vintage_id = m.vintage_id AND last.size_ml = m.size_ml AND last.d = m.observed_on");
    $s->execute($vids);
    $days = [];
    foreach ($s->fetchAll() as $r) {
        $home = to_home($r['price'], $r['currency']);
        if ($home === null) continue;
        $k = "{$r['vintage_id']}:{$r['size_ml']}";
        $days[$k]['day'] = $r['observed_on'];
        $days[$k][is_auction($r['source']) ? 'auction' : 'shop'][] = $home;
    }

    $s = $pdo->prepare("SELECT * FROM cellar_valuations WHERE vintage_id IN ($in)");
    $s->execute($vids);
    $est = [];
    foreach ($s->fetchAll() as $r) $est["{$r['vintage_id']}:{$r['size_ml']}"] = $r;

    $paid = []; $mine = [];
    if ($uid) {
        $s = $pdo->prepare("SELECT vintage_id, size_ml, value, low, high, note, DATE(updated_at) AS d FROM cellar_my_values
                            WHERE user_id = ? AND vintage_id IN ($in)");
        $s->execute(array_merge([$uid], $vids));
        foreach ($s->fetchAll() as $r) $mine["{$r['vintage_id']}:{$r['size_ml']}"] = $r;
        $s = $pdo->prepare("SELECT vintage_id, size_ml, purchase_price, purchase_currency FROM cellar_bottles
                            WHERE user_id = ? AND purchase_price IS NOT NULL AND vintage_id IN ($in)");
        $s->execute(array_merge([$uid], $vids));
        foreach ($s->fetchAll() as $r) {
            $v = to_home($r['purchase_price'], $r['purchase_currency'] ?: HOME_CURRENCY);
            if ($v !== null) $paid["{$r['vintage_id']}:{$r['size_ml']}"][] = $v;
        }
    }

    $cutoff = date('Y-m-d', strtotime('-' . SHOP_MAX_DAYS . ' days'));
    $out = [];
    foreach ($pairs as [$vid, $size]) {
        $k = ((int)$vid) . ':' . ((int)$size);
        if (isset($out[$k])) continue;
        $shop = null;
        if (!empty($days[$k])) {
            $d = $days[$k];
            $pool = $d['shop'] ?? $d['auction'] ?? [];
            if ($pool) {
                $fresh = $d['day'] >= $cutoff;
                $shop = ['value' => round(median($pool), 2), 'low' => round(min($pool), 2), 'high' => round(max($pool), 2),
                         'method' => isset($d['shop']) ? 'shop' : 'auction',
                         'confidence' => !$fresh ? 'low' : (count($pool) > 1 ? 'high' : 'medium'),
                         'basis' => count($pool) . (isset($d['shop']) ? ' shop' : ' auction result') . (count($pool) === 1 ? '' : 's')
                                    . ' on ' . $d['day'], 'sources' => [], 'as_of' => $d['day'], 'fresh' => $fresh];
            }
        }
        $e = null;
        if (!empty($est[$k])) {
            $r = $est[$k];
            $e = ['value' => (float)$r['value'], 'low' => $r['low'] !== null ? (float)$r['low'] : null,
                  'high' => $r['high'] !== null ? (float)$r['high'] : null, 'method' => $r['method'],
                  'confidence' => $r['confidence'], 'basis' => $r['basis'],
                  'sources' => array_values(array_filter(array_map('trim', explode('|', (string)$r['sources'])))),
                  'as_of' => $r['valued_on']];
        }
        $pick = null;
        if ($shop && $e) $pick = (!$shop['fresh'] || $e['as_of'] > $shop['as_of']) ? $e : $shop;
        else $pick = $shop ?: $e;
        if (!$pick && !empty($paid[$k])) {
            $avg = round(array_sum($paid[$k]) / count($paid[$k]), 2);
            $pick = ['value' => $avg, 'low' => null, 'high' => null, 'method' => 'paid', 'confidence' => 'low',
                     'basis' => 'What you paid (no shop price or estimate yet)', 'sources' => [], 'as_of' => null];
        }
        if ($pick) unset($pick['fresh']);
        if (!empty($mine[$k])) {
            $m = $mine[$k];
            $pick = ['value' => (float)$m['value'], 'low' => $m['low'] !== null ? (float)$m['low'] : null,
                     'high' => $m['high'] !== null ? (float)$m['high'] : null, 'method' => 'mine', 'confidence' => 'medium',
                     'basis' => $m['note'], 'sources' => [], 'as_of' => $m['d'],
                     'shared' => ($pick && $pick['method'] !== 'paid') ? $pick : null];
        }
        if ($pick) $out[$k] = $pick;
    }
    return $out;
}

// The cellar total for one user: per vintage+size rows plus sums (overall and per wine kind).
function cellar_value($pdo, $uid) {
    $s = $pdo->prepare("SELECT b.vintage_id, b.size_ml, COUNT(*) AS bottles, w.kind, v.vintage, w.name, p.name AS producer
                        FROM cellar_bottles b
                        JOIN cellar_vintages v ON v.id = b.vintage_id JOIN cellar_wines w ON w.id = v.wine_id
                        JOIN cellar_producers p ON p.id = w.producer_id
                        WHERE b.user_id = ? AND b.status = 'in_cellar'
                        GROUP BY b.vintage_id, b.size_ml, w.kind, v.vintage, w.name, p.name");
    $s->execute([$uid]);
    $rows = $s->fetchAll();
    $vals = vintage_values($pdo, array_map(fn($r) => [$r['vintage_id'], $r['size_ml']], $rows), $uid);

    $sum = fn() => ['bottles' => 0, 'valued' => 0, 'value' => 0.0, 'low' => 0.0, 'high' => 0.0, 'by_method' => []];
    $totals = ['all' => $sum(), 'wine' => $sum(), 'spirit' => $sum()];
    $list = [];
    foreach ($rows as $r) {
        $n = (int)$r['bottles'];
        $v = $vals["{$r['vintage_id']}:{$r['size_ml']}"] ?? null;
        $list[] = ['vintage_id' => (int)$r['vintage_id'], 'size_ml' => (int)$r['size_ml'], 'bottles' => $n, 'kind' => $r['kind'],
                   'producer' => $r['producer'], 'name' => $r['name'], 'vintage' => (int)$r['vintage'], 'value' => $v];
        foreach (['all', $r['kind']] as $t) {
            $T = &$totals[$t];
            $T['bottles'] += $n;
            if ($v) {
                $T['valued'] += $n;
                $T['value'] += $v['value'] * $n;
                $T['low'] += ($v['low'] ?? $v['value']) * $n;
                $T['high'] += ($v['high'] ?? $v['value']) * $n;
                $m = &$T['by_method'][$v['method']];
                $m = ['bottles' => ($m['bottles'] ?? 0) + $n, 'value' => round(($m['value'] ?? 0) + $v['value'] * $n, 2)];
                unset($m);
            }
            unset($T);
        }
    }
    foreach ($totals as &$T) foreach (['value', 'low', 'high'] as $f) $T[$f] = round($T[$f], 2);
    unset($T);
    usort($list, fn($a, $b) => (($b['value']['value'] ?? 0) * $b['bottles']) <=> (($a['value']['value'] ?? 0) * $a['bottles']));
    return ['currency' => HOME_CURRENCY, 'totals' => $totals, 'rows' => $list];
}
