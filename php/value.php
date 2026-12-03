<?php
// Cellar value (flag 'value'). All amounts in DKK per bottle; how a value is picked: value_lib.php.
//   GET  value.php                              → {currency, totals:{all, wine, spirit}, rows:[…]} for my cellar
//        totals.* = {bottles, valued, value, low, high, by_method:{mine|shop|retail|retail_other_vintage|auction|comparable|paid: {bottles, value}}}
//        rows     = one per vintage + size in my cellar, biggest value first, value = null when unvalued
//   GET  value.php?vintage_id=N[&size_ml=750]  → {value: {value, low, high, method, confidence, basis, sources[], as_of[, shared]} | null,
//                                                  estimate: the stored shared estimate row (or null), mine: my own value row (or null)}
//        value.method 'mine' = my own value, which wins for me; value.shared = what it would be without it.
//   POST value.php {mine: 1, vintage_id, size_ml?, value, low?, high?, note?}  → sets MY value (private) → same as GET one
//   POST value.php {mine: 1, vintage_id, size_ml?, delete: 1}                  → removes my value
//   Admins only (researched estimates are shared catalogue data, like market prices):
//   POST value.php {vintage_id, size_ml?, value, low?, high?, method, confidence?, basis?, sources?[]}  → saves the estimate
//   POST value.php {vintage_id, size_ml?, delete: 1}                           → removes the estimate
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/value_lib.php';
$user = require_user($pdo);
require_feature($pdo, $user, 'value');
value_migrate($pdo);
$uid = (int)$user['id'];
$method = method();

function one_value($pdo, $vid, $size, $uid) {
    $v = vintage_values($pdo, [[$vid, $size]], $uid)["$vid:$size"] ?? null;
    $s = $pdo->prepare("SELECT value, low, high, method, confidence, basis, sources, valued_on FROM cellar_valuations WHERE vintage_id = ? AND size_ml = ?");
    $s->execute([$vid, $size]);
    $e = $s->fetch() ?: null;
    $s = $pdo->prepare("SELECT value, low, high, note, DATE(updated_at) AS set_on FROM cellar_my_values WHERE user_id = ? AND vintage_id = ? AND size_ml = ?");
    $s->execute([$uid, $vid, $size]);
    return ['currency' => HOME_CURRENCY, 'value' => $v, 'estimate' => $e, 'mine' => $s->fetch() ?: null];
}

if ($method === 'GET') {
    $vid = (int)($_GET['vintage_id'] ?? 0);
    if (!$vid) out(cellar_value($pdo, $uid));
    out(one_value($pdo, $vid, (int)($_GET['size_ml'] ?? 750) ?: 750, $uid));
}
if ($method !== 'POST') fail(405, 'Method not allowed');

$d = body();
$vid = (int)($d['vintage_id'] ?? 0);
$size = (int)($d['size_ml'] ?? 750) ?: 750;
if (!$vid) fail(400, 'vintage_id required');
$c = $pdo->prepare("SELECT COUNT(*) FROM cellar_vintages WHERE id = ?");
$c->execute([$vid]);
if (!(int)$c->fetchColumn()) fail(404, 'vintage not found');

$num = function ($x) { if ($x === null || $x === '') return null; $n = (float)str_replace(',', '.', (string)$x); return $n > 0 ? round($n, 2) : null; };

// My own value: private to me, wins over everything else in my cellar.
if (!empty($d['mine'])) {
    if (!empty($d['delete'])) {
        $pdo->prepare("DELETE FROM cellar_my_values WHERE user_id = ? AND vintage_id = ? AND size_ml = ?")->execute([$uid, $vid, $size]);
        out(one_value($pdo, $vid, $size, $uid));
    }
    $value = $num($d['value'] ?? null); $low = $num($d['low'] ?? null); $high = $num($d['high'] ?? null);
    if ($value === null || $value > 1000000) fail(400, 'value must be a positive amount in DKK');
    if (($low !== null && $low > $value) || ($high !== null && $high < $value)) fail(400, 'low ≤ value ≤ high');
    $note = trim((string)($d['note'] ?? ''));
    $pdo->prepare("INSERT INTO cellar_my_values (user_id, vintage_id, size_ml, value, low, high, note) VALUES (?, ?, ?, ?, ?, ?, ?)
                   ON DUPLICATE KEY UPDATE value = VALUES(value), low = VALUES(low), high = VALUES(high), note = VALUES(note)")
        ->execute([$uid, $vid, $size, $value, $low, $high, $note !== '' ? mb_substr($note, 0, 300) : null]);
    out(one_value($pdo, $vid, $size, $uid));
}

if (empty($user['is_admin'])) fail(403, 'Only admins can change the shared estimates');
if (!empty($d['delete'])) {
    $pdo->prepare("DELETE FROM cellar_valuations WHERE vintage_id = ? AND size_ml = ?")->execute([$vid, $size]);
    out(one_value($pdo, $vid, $size, $uid));
}

$value = $num($d['value'] ?? null);
$low = $num($d['low'] ?? null);
$high = $num($d['high'] ?? null);
$m = (string)($d['method'] ?? '');
$conf = (string)($d['confidence'] ?? 'medium');
if ($value === null || $value > 1000000) fail(400, 'value must be a positive amount in DKK');
if (!in_array($m, VALUE_METHODS, true)) fail(400, 'method must be one of ' . implode(', ', VALUE_METHODS));
if (!in_array($conf, VALUE_CONFIDENCE, true)) fail(400, 'confidence must be high, medium or low');
if (($low !== null && $low > $value) || ($high !== null && $high < $value)) fail(400, 'low ≤ value ≤ high');
$basis = trim((string)($d['basis'] ?? ''));
$sources = array_values(array_filter(array_map('trim', (array)($d['sources'] ?? [])), fn($u) => preg_match('#^https?://#i', $u)));

$pdo->prepare("INSERT INTO cellar_valuations (vintage_id, size_ml, value, low, high, method, confidence, basis, sources, valued_on, added_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURDATE(), ?)
               ON DUPLICATE KEY UPDATE value = VALUES(value), low = VALUES(low), high = VALUES(high), method = VALUES(method),
                 confidence = VALUES(confidence), basis = VALUES(basis), sources = VALUES(sources), valued_on = VALUES(valued_on),
                 added_by = VALUES(added_by)")
    ->execute([$vid, $size, $value, $low, $high, $m, $conf, mb_substr($basis, 0, 500) ?: null,
               $sources ? mb_substr(implode(' | ', $sources), 0, 4000) : null, $uid]);
out(one_value($pdo, $vid, $size, $uid));
