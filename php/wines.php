<?php
// Catalogue: wines (vintage-independent labels) with producer and grapes.
//   GET  wines.php?q=margaux[&style=red][&limit=50]  → search
//   GET  wines.php?id=1                               → wine + producer + grapes + vintages
//                                                        + others (how many other users own bottles of it)
//   POST wines.php {producer_id | producer:{name,country,region}, name, style, …,
//                   grapes:[{name,percent}], vintages:[2015, 2016]}       → created wine
//   PUT  wines.php?id=1 {any wine field, producer…, grapes:[…]}           → updated wine
//        409 {error, id} when producer + name now match another wine (the app offers to move your bottles there)
// The catalogue is shared between users; every call needs a login.
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/catalog_lib.php';
$user = require_user($pdo);

switch (method()) {
    case 'GET':
        if (isset($_GET['id'])) {
            $w = load_wine($pdo, (int)$_GET['id']);
            if (!$w) fail(404, 'wine not found');
            $s = $pdo->prepare("SELECT COUNT(DISTINCT b.user_id) FROM cellar_bottles b
                                JOIN cellar_vintages v ON v.id = b.vintage_id WHERE v.wine_id = ? AND b.user_id <> ?");
            $s->execute([$w['id'], $user['id']]);
            $w['others'] = (int)$s->fetchColumn();
            out($w);
        }
        $where = []; $params = [];
        if (($q = trim($_GET['q'] ?? '')) !== '') {
            $where[] = "(w.name LIKE ? OR p.name LIKE ? OR w.region LIKE ? OR w.appellation LIKE ? OR w.bottler LIKE ?)";
            array_push($params, "%$q%", "%$q%", "%$q%", "%$q%", "%$q%");
        }
        foreach (['style', 'kind', 'country', 'region'] as $f) {
            if (!empty($_GET[$f])) { $where[] = "w.$f = ?"; $params[] = $_GET[$f]; }
        }
        $limit = max(1, min(200, (int)($_GET['limit'] ?? 50)));
        $sql = "SELECT w.id, w.name, w.kind, w.style, w.spirit_type, w.bottler, w.country, w.region, w.appellation,
                       p.id AS producer_id, p.name AS producer_name,
                       (SELECT COUNT(*) FROM cellar_vintages v WHERE v.wine_id = w.id) AS vintage_count,
                       (SELECT COUNT(*) FROM cellar_bottles b JOIN cellar_vintages v ON v.id = b.vintage_id
                         WHERE v.wine_id = w.id AND b.user_id = ? AND b.status = 'in_cellar') AS in_cellar
                FROM cellar_wines w JOIN cellar_producers p ON p.id = w.producer_id"
             . ($where ? ' WHERE ' . implode(' AND ', $where) : '')
             . " ORDER BY in_cellar > 0 DESC, p.name, w.name LIMIT $limit";
        $stmt = $pdo->prepare($sql);
        $stmt->execute(array_merge([$user['id']], $params));
        out($stmt->fetchAll());

    case 'POST':
        $d = body();
        $fields = pick($d, WINE_FIELDS);
        if (empty($fields['name'])) fail(400, 'name required');
        $pdo->beginTransaction();
        $fields['producer_id'] = resolve_producer($pdo, $d);
        $fields['created_by']  = $user['id'];
        $cols = array_keys($fields);
        try {
            $pdo->prepare("INSERT INTO cellar_wines (`" . implode('`,`', $cols) . "`) VALUES (" .
                          implode(',', array_fill(0, count($cols), '?')) . ")")
                ->execute(array_values($fields));
        } catch (PDOException $e) {
            $pdo->rollBack();
            if ($e->getCode() == 23000) {
                $s = $pdo->prepare("SELECT id FROM cellar_wines WHERE producer_id = ? AND name = ?");
                $s->execute([$fields['producer_id'] ?? 0, $fields['name']]);
                out(['error' => 'wine already exists', 'id' => (int)$s->fetchColumn()], 409);
            }
            throw $e;
        }
        $id = (int)$pdo->lastInsertId();
        if (isset($d['grapes']) && is_array($d['grapes'])) set_grapes($pdo, $id, $d['grapes']);
        foreach (($d['vintages'] ?? []) as $y) ensure_vintage($pdo, $id, $y);
        $pdo->commit();
        out(load_wine($pdo, $id), 201);

    case 'PUT':
        $id = (int)($_GET['id'] ?? 0);
        if (!$id || !load_wine($pdo, $id)) fail(404, 'wine not found');
        $d = body();
        $fields = pick($d, WINE_FIELDS);
        if (array_key_exists('name', $fields) && !$fields['name']) fail(400, 'The wine needs a name');
        $pdo->beginTransaction();
        // Renaming the producer (a typo fix): reuse a producer with that exact name if there is one —
        // preferably in the same country — rather than creating a near-duplicate.
        if (empty($d['producer_id']) && !empty($d['producer'])) {
            $p = is_string($d['producer']) ? ['name' => $d['producer']] : $d['producer'];
            $s = $pdo->prepare("SELECT id FROM cellar_producers WHERE name = ? ORDER BY (country <=> ?) DESC, id LIMIT 1");
            $s->execute([trim($p['name'] ?? ''), trim($p['country'] ?? '') ?: null]);
            if ($pid = $s->fetchColumn()) $d['producer_id'] = (int)$pid;
        }
        if (!empty($d['producer_id']) || !empty($d['producer'])) $fields['producer_id'] = resolve_producer($pdo, $d);
        try {
            if ($fields) update_row($pdo, 'cellar_wines', $id, $fields);
        } catch (PDOException $e) {
            if ($e->getCode() != 23000) throw $e;
            $cur = load_wine($pdo, $id);
            $s = $pdo->prepare("SELECT id FROM cellar_wines WHERE producer_id = ? AND name = ? AND id <> ?");
            $s->execute([$fields['producer_id'] ?? $cur['producer_id'], $fields['name'] ?? $cur['name'], $id]);
            $other = (int)$s->fetchColumn();
            $pdo->rollBack();
            out(['error' => 'That wine is already in the app', 'id' => $other], 409);
        }
        if (isset($d['grapes']) && is_array($d['grapes'])) set_grapes($pdo, $id, $d['grapes']);
        $pdo->commit();
        out(load_wine($pdo, $id));
}
fail(405, 'Method not allowed');
