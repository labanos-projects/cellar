<?php
// Read-only view of my friends' cellars, together with my own (flag 'friends').
// Its own query on purpose: only the columns below ever leave here, so a new column on
// cellar_bottles can't leak to friends by accident. Notes, places, shops and dates never do.
//
//   GET shared.php → {people:[{id,name,me}], rows:[…]}
//       rows: one per owner × vintage × size, still in the cellar — the same wine/vintage fields as the
//       bottles.php summary, plus owner_id, bottles, and
//         avg_purchase_price (per bottle, as entered) — only when the owner shares prices (or it's me)
//         owner_rating — the owner's own 100-pt rating, only when they share ratings (or it's me)
//   GET shared.php?vintage_id=… → the same, for one vintage (wine page: "also in …")
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/friend_lib.php';
$user = require_user($pdo);
$uid  = $user['id'];
require_feature($pdo, $user, 'friends');
if (method() !== 'GET') fail(405, 'Method not allowed');

$owners = array_merge([$uid], friend_ids($pdo, $uid));
$in = implode(',', array_fill(0, count($owners), '?'));

$s = $pdo->prepare("SELECT id, name FROM users WHERE id IN ($in)");
$s->execute($owners);
$people = [];
foreach ($s->fetchAll() as $p) $people[] = ['id' => (int)$p['id'], 'name' => $p['name'], 'me' => (int)$p['id'] === $uid];
usort($people, fn($a, $b) => ($b['me'] <=> $a['me']) ?: strcasecmp($a['name'], $b['name']));

$where = "b.status = 'in_cellar' AND b.user_id IN ($in)";
$params = $owners;
if (!empty($_GET['vintage_id'])) { $where .= ' AND b.vintage_id = ?'; $params[] = (int)$_GET['vintage_id']; }

$sql = "SELECT b.user_id AS owner_id,
               v.id AS vintage_id, v.vintage, v.drink_from, v.drink_until, v.peak_from, v.peak_until,
               v.bottled_year, v.age_years, v.alcohol_pct, v.cask, v.cask_no, v.edition,
               w.id AS wine_id, w.name AS wine_name, w.style, w.kind, w.spirit_type, w.bottler,
               w.country, w.region, w.subregion, w.appellation,
               p.name AS producer_name, b.size_ml,
               (SELECT GROUP_CONCAT(g.name ORDER BY wg.percent DESC, g.name SEPARATOR '|')
                  FROM cellar_wine_grapes wg JOIN cellar_grapes g ON g.id = wg.grape_id
                 WHERE wg.wine_id = w.id) AS grapes,
               COUNT(*) AS bottles,
               CASE WHEN b.user_id = ? OR m.share_prices = 1 THEN ROUND(AVG(b.purchase_price), 2) END AS avg_purchase_price,
               CASE WHEN b.user_id = ? OR m.share_prices = 1 THEN GROUP_CONCAT(DISTINCT b.purchase_currency) END AS currencies,
               CASE WHEN b.user_id = ? OR m.share_ratings = 1 THEN MAX(r.rating) END AS owner_rating,
               (SELECT MAX(er.score / e.scale * 100) FROM cellar_expert_ratings er JOIN cellar_experts e ON e.id = er.expert_id
                 WHERE er.vintage_id = v.id) AS best_expert_pct
        FROM cellar_bottles b
        JOIN cellar_members m   ON m.user_id = b.user_id
        JOIN cellar_vintages v  ON v.id = b.vintage_id
        JOIN cellar_wines w     ON w.id = v.wine_id
        JOIN cellar_producers p ON p.id = w.producer_id
        LEFT JOIN cellar_my_ratings r ON r.user_id = b.user_id AND r.vintage_id = v.id
        WHERE $where
        GROUP BY b.user_id, v.id, b.size_ml
        ORDER BY p.name, w.name, v.vintage";
$s = $pdo->prepare($sql);
$s->execute(array_merge([$uid, $uid, $uid], $params));
$rows = $s->fetchAll();
foreach ($rows as &$r) { $r['owner_id'] = (int)$r['owner_id']; $r['bottles'] = (int)$r['bottles']; }
out(['people' => $people, 'rows' => $rows]);
