<?php
// The logged-in user's bottles — one row per physical bottle.
//
//   GET  bottles.php                       → cellar summary, one row per vintage+size with count
//        (incl. grapes: 'Nebbiolo' or 'Merlot|Cabernet Franc', largest share first)
//        ?status=in_cellar (default) | consumed | gifted | sold | lost | removed (= not in cellar) | all
//        ?vintage_id=…  ?location_id=…  ?style=…  ?q=…
//   GET  bottles.php?view=list [same filters] → individual bottles
//   GET  bottles.php?id=1                  → one bottle
//
//   POST bottles.php  add bottles. Identify the vintage with ONE of:
//        {vintage_id} | {wine_id, vintage}  (spirits: + bottled_year, age_years, alcohol_pct, cask, cask_no, edition)
//        plus optional {qty=1, size_ml=750, location_id, position, purchase_date,
//        purchase_price, purchase_currency, vendor, photo_url, notes}
//        → {ids:[…], vintage_id}
//
//   POST bottles.php?action=remove  take bottles out of the cellar (kept as history)
//        {ids:[…]}  or  {vintage_id, qty=1, size_ml=750}  (takes the oldest-added first)
//        plus {status='consumed'|'gifted'|'sold'|'lost', note}
//        → {removed:[ids]}
//
//   POST bottles.php?action=delete  {ids:[…]}  bottles added by mistake: deleted outright, no history.
//        Only bottles still in the cellar; the wine/vintage stays in the catalogue. → {deleted:[ids]}
//
//   POST bottles.php?action=move  {from_vintage_id, to_vintage_id | to_wine_id [+ vintage]}
//        Wrong wine or vintage picked when adding: moves ALL your bottles of that vintage (history too),
//        plus your note and rating, to the right one. Catalogue rows are left alone, so nobody else is
//        affected. to_wine_id: vintage defaults to the same year; spirits keep the release fields.
//        → {vintage_id, moved}
//
//   PUT    bottles.php?id=1 {location_id, position, status, purchase_*, vendor, notes, …}
//   DELETE bottles.php?id=1   hard delete — only for bottles entered by mistake
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/catalog_lib.php';
$user = require_user($pdo);
$uid  = $user['id'];

const STATUSES     = ['in_cellar', 'consumed', 'gifted', 'sold', 'lost'];
const BOTTLE_EDIT  = ['size_ml','location_id','position','status','purchase_date','purchase_price',
                      'purchase_currency','vendor','photo_url','notes','removal_note'];

function check_location($pdo, $loc, $uid) {
    if ($loc === null || $loc === '') return null;
    $s = $pdo->prepare("SELECT id FROM cellar_locations WHERE id = ? AND user_id = ?");
    $s->execute([(int)$loc, $uid]);
    return $s->fetchColumn() ? (int)$loc : fail(400, 'unknown location_id');
}

function own_bottle($pdo, $id, $uid) {
    $s = $pdo->prepare("SELECT * FROM cellar_bottles WHERE id = ? AND user_id = ?");
    $s->execute([$id, $uid]);
    return $s->fetch() ?: fail(404, 'bottle not found');
}

$method = method();
$action = $_GET['action'] ?? '';

// ── Read ────────────────────────────────────────────────────────────────────────────────
if ($method === 'GET') {
    if (isset($_GET['id'])) out(own_bottle($pdo, (int)$_GET['id'], $uid));

    $where = ['b.user_id = ?']; $params = [$uid];
    $status = $_GET['status'] ?? 'in_cellar';
    if ($status === 'removed') {
        $where[] = "b.status <> 'in_cellar'";
    } elseif ($status !== 'all') {
        if (!in_array($status, STATUSES, true)) fail(400, 'invalid status');
        $where[] = 'b.status = ?'; $params[] = $status;
    }
    if (!empty($_GET['vintage_id']))  { $where[] = 'b.vintage_id = ?';  $params[] = (int)$_GET['vintage_id']; }
    if (!empty($_GET['location_id'])) { $where[] = 'b.location_id = ?'; $params[] = (int)$_GET['location_id']; }
    if (!empty($_GET['style']))       { $where[] = 'w.style = ?';       $params[] = $_GET['style']; }
    if (($q = trim($_GET['q'] ?? '')) !== '') {
        $where[] = '(w.name LIKE ? OR p.name LIKE ? OR w.region LIKE ? OR w.subregion LIKE ? OR w.appellation LIKE ? OR w.bottler LIKE ? OR v.cask LIKE ? OR v.edition LIKE ?)';
        array_push($params, "%$q%", "%$q%", "%$q%", "%$q%", "%$q%", "%$q%", "%$q%", "%$q%");
    }
    $from = "FROM cellar_bottles b
             JOIN cellar_vintages v  ON v.id = b.vintage_id
             JOIN cellar_wines w     ON w.id = v.wine_id
             JOIN cellar_producers p ON p.id = w.producer_id
             LEFT JOIN cellar_locations l ON l.id = b.location_id
             WHERE " . implode(' AND ', $where);

    if (($_GET['view'] ?? '') === 'list') {
        $sql = "SELECT b.*, v.vintage, v.wine_id, v.age_years, v.bottled_year, w.name AS wine_name, w.style, w.kind,
                       w.bottler, w.country, w.region, w.subregion, w.appellation,
                       p.name AS producer_name, l.name AS location_name
                $from ORDER BY p.name, w.name, v.vintage, b.id";
    } else {
        $sql = "SELECT v.id AS vintage_id, v.vintage, v.drink_from, v.drink_until,
                       v.peak_from, v.peak_until,
                       v.bottled_year, v.age_years, v.alcohol_pct, v.cask, v.cask_no, v.edition,
                       w.id AS wine_id, w.name AS wine_name, w.style, w.kind, w.spirit_type, w.bottler,
                       w.country, w.region, w.subregion, w.appellation,
                       p.name AS producer_name, b.size_ml,
                       (SELECT GROUP_CONCAT(g.name ORDER BY wg.percent DESC, g.name SEPARATOR '|')
                          FROM cellar_wine_grapes wg JOIN cellar_grapes g ON g.id = wg.grape_id
                         WHERE wg.wine_id = w.id) AS grapes,
                       COUNT(*) AS bottles,
                       ROUND(AVG(b.purchase_price), 2) AS avg_purchase_price,
                       GROUP_CONCAT(DISTINCT b.purchase_currency) AS currencies,
                       GROUP_CONCAT(DISTINCT l.name ORDER BY l.name SEPARATOR ', ') AS locations
                $from
                GROUP BY v.id, b.size_ml
                ORDER BY p.name, w.name, v.vintage";
    }
    $s = $pdo->prepare($sql);
    $s->execute($params);
    out($s->fetchAll());
}

// ── Remove from cellar (status change, history kept) ───────────────────────
if ($method === 'POST' && $action === 'remove') {
    $d = body();
    $status = $d['status'] ?? 'consumed';
    if ($status === 'in_cellar' || !in_array($status, STATUSES, true)) fail(400, 'status must be consumed, gifted, sold or lost');

    if (!empty($d['ids']) && is_array($d['ids'])) {
        $ids = array_values(array_unique(array_map('intval', $d['ids'])));
        $in  = implode(',', array_fill(0, count($ids), '?'));
        $s = $pdo->prepare("SELECT id FROM cellar_bottles WHERE user_id = ? AND status = 'in_cellar' AND id IN ($in)");
        $s->execute(array_merge([$uid], $ids));
        $found = array_map('intval', $s->fetchAll(PDO::FETCH_COLUMN));
        if (count($found) !== count($ids)) fail(404, 'some bottles are not in your cellar');
    } elseif (!empty($d['vintage_id'])) {
        $qty = max(1, (int)($d['qty'] ?? 1));
        $s = $pdo->prepare("SELECT id FROM cellar_bottles
                            WHERE user_id = ? AND vintage_id = ? AND size_ml = ? AND status = 'in_cellar'
                            ORDER BY added_at, id LIMIT $qty");
        $s->execute([$uid, (int)$d['vintage_id'], (int)($d['size_ml'] ?? 750)]);
        $found = array_map('intval', $s->fetchAll(PDO::FETCH_COLUMN));
        if (count($found) < $qty) fail(409, 'only ' . count($found) . ' matching bottle(s) in your cellar');
    } else {
        fail(400, 'ids or vintage_id required');
    }

    $in = implode(',', array_fill(0, count($found), '?'));
    $pdo->prepare("UPDATE cellar_bottles SET status = ?, removed_at = NOW(), removal_note = ?
                   WHERE user_id = ? AND id IN ($in)")
        ->execute(array_merge([$status, trim($d['note'] ?? '') ?: null, $uid], $found));
    out(['removed' => $found]);
}

// ── Delete bottles added by mistake (no history) ───────────────────────────
if ($method === 'POST' && $action === 'delete') {
    $d = body();
    if (empty($d['ids']) || !is_array($d['ids'])) fail(400, 'ids required');
    $ids = array_values(array_unique(array_map('intval', $d['ids'])));
    if (count($ids) > 120) fail(400, 'too many bottles at once');
    $in  = implode(',', array_fill(0, count($ids), '?'));
    $pdo->beginTransaction();
    $s = $pdo->prepare("SELECT id FROM cellar_bottles WHERE user_id = ? AND status = 'in_cellar' AND id IN ($in) FOR UPDATE");
    $s->execute(array_merge([$uid], $ids));
    if (count($s->fetchAll()) !== count($ids)) { $pdo->rollBack(); fail(404, 'some bottles are not in your cellar'); }
    $pdo->prepare("DELETE FROM cellar_bottles WHERE user_id = ? AND id IN ($in)")->execute(array_merge([$uid], $ids));
    $pdo->commit();
    out(['deleted' => $ids]);
}

// ── Move to another wine/vintage (picked the wrong one) ────────────────────
if ($method === 'POST' && $action === 'move') {
    $d = body();
    $s = $pdo->prepare("SELECT v.*, w.kind FROM cellar_vintages v JOIN cellar_wines w ON w.id = v.wine_id WHERE v.id = ?");
    $s->execute([(int)($d['from_vintage_id'] ?? 0)]);
    $src = $s->fetch() ?: fail(404, 'vintage not found');
    $from = (int)$src['id'];
    $pdo->beginTransaction();
    if (!empty($d['to_vintage_id'])) {
        $s = $pdo->prepare("SELECT id FROM cellar_vintages WHERE id = ?");
        $s->execute([(int)$d['to_vintage_id']]);
        $to = (int)$s->fetchColumn() ?: fail(404, 'target vintage not found');
    } elseif (!empty($d['to_wine_id'])) {
        $wid = (int)$d['to_wine_id'];
        $rel = wine_kind($pdo, $wid) === 'spirit' ? pick($src, RELEASE_FIELDS) : [];
        $to = ensure_vintage($pdo, $wid, array_key_exists('vintage', $d) ? $d['vintage'] : $src['vintage'], $rel);
    } else {
        fail(400, 'to_vintage_id or to_wine_id required');
    }
    if ($to === $from) { $pdo->rollBack(); fail(400, 'That’s the same wine and vintage — nothing to move.'); }

    $u = $pdo->prepare("UPDATE cellar_bottles SET vintage_id = ? WHERE user_id = ? AND vintage_id = ?");
    $u->execute([$to, $uid, $from]);
    $moved = $u->rowCount();

    // My note: carried over; if the target already has one, the moved note is added below it.
    $n = $pdo->prepare("SELECT note FROM cellar_notes WHERE user_id = ? AND vintage_id = ?");
    $n->execute([$uid, $from]);
    $note = $n->fetchColumn();
    if ($note !== false) {
        $n->execute([$uid, $to]);
        $there = $n->fetchColumn();
        $merged = $there === false ? $note : mb_substr($there . "\n\n" . $note, 0, 4000);
        $pdo->prepare("INSERT INTO cellar_notes (user_id, vintage_id, note) VALUES (?, ?, ?)
                       ON DUPLICATE KEY UPDATE note = VALUES(note)")->execute([$uid, $to, $merged]);
        $pdo->prepare("DELETE FROM cellar_notes WHERE user_id = ? AND vintage_id = ?")->execute([$uid, $from]);
    }
    // My rating: carried over unless the target is already rated.
    $pdo->prepare("INSERT IGNORE INTO cellar_my_ratings (user_id, vintage_id, rating)
                   SELECT user_id, ?, rating FROM cellar_my_ratings WHERE user_id = ? AND vintage_id = ?")
        ->execute([$to, $uid, $from]);
    $pdo->prepare("DELETE FROM cellar_my_ratings WHERE user_id = ? AND vintage_id = ?")->execute([$uid, $from]);

    $pdo->commit();
    out(['vintage_id' => $to, 'moved' => $moved]);
}

// ── Add bottles ─────────────────────────────────────────────────────────────────────────────────────────────
if ($method === 'POST') {
    $d = body();
    $pdo->beginTransaction();
    if (!empty($d['vintage_id'])) {
        $s = $pdo->prepare("SELECT id FROM cellar_vintages WHERE id = ?");
        $s->execute([(int)$d['vintage_id']]);
        $vintage_id = (int)$s->fetchColumn() ?: fail(404, 'vintage not found');
    } elseif (!empty($d['wine_id'])) {
        // Spirits: the release fields pick (or create) the release; stored on a new one.
        $vintage_id = ensure_vintage($pdo, (int)$d['wine_id'], $d['vintage'] ?? 0, pick($d, RELEASE_FIELDS));
    } else {
        fail(400, 'vintage_id or wine_id (+ vintage) required');
    }

    $qty = (int)($d['qty'] ?? 1);
    if ($qty < 1 || $qty > 120) fail(400, 'qty must be between 1 and 120');
    $f = pick($d, ['position','purchase_date','purchase_price','purchase_currency','vendor','photo_url','notes']);
    $row = [
        'user_id'           => $uid,
        'vintage_id'        => $vintage_id,
        'size_ml'           => (int)($d['size_ml'] ?? 750),
        'location_id'       => check_location($pdo, $d['location_id'] ?? null, $uid),
        'position'          => $f['position'] ?? null,
        'purchase_date'     => $f['purchase_date'] ?? null,
        'purchase_price'    => $f['purchase_price'] ?? null,
        'purchase_currency' => strtoupper($f['purchase_currency'] ?? 'DKK'),
        'vendor'            => $f['vendor'] ?? null,
        'photo_url'         => $f['photo_url'] ?? null,
        'notes'             => $f['notes'] ?? null,
    ];
    $cols = array_keys($row);
    $ins = $pdo->prepare("INSERT INTO cellar_bottles (`" . implode('`,`', $cols) . "`) VALUES (" .
                         implode(',', array_fill(0, count($cols), '?')) . ")");
    $ids = [];
    for ($i = 0; $i < $qty; $i++) { $ins->execute(array_values($row)); $ids[] = (int)$pdo->lastInsertId(); }
    $pdo->commit();
    out(['ids' => $ids, 'vintage_id' => $vintage_id], 201);
}

// ── Edit one bottle ───────────────────────────────────────────────────────────────────────────────────────────
if ($method === 'PUT') {
    $id = (int)($_GET['id'] ?? 0);
    $b  = own_bottle($pdo, $id, $uid);
    $f  = pick(body(), BOTTLE_EDIT);
    if (array_key_exists('location_id', $f)) $f['location_id'] = check_location($pdo, $f['location_id'], $uid);
    if (isset($f['status'])) {
        if (!in_array($f['status'], STATUSES, true)) fail(400, 'invalid status');
        if ($f['status'] === 'in_cellar')       { $f['removed_at'] = null; $f['removal_note'] = null; }
        elseif ($b['status'] === 'in_cellar')   { $f['removed_at'] = date('Y-m-d H:i:s'); }
    }
    update_row($pdo, 'cellar_bottles', $id, $f, 'AND user_id = ?', [$uid]);
    out(own_bottle($pdo, $id, $uid));
}

if ($method === 'DELETE') {
    $id = (int)($_GET['id'] ?? 0);
    own_bottle($pdo, $id, $uid);
    $pdo->prepare("DELETE FROM cellar_bottles WHERE id = ? AND user_id = ?")->execute([$id, $uid]);
    out(['ok' => true]);
}

fail(405, 'Method not allowed');
