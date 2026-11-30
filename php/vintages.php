<?php
// Catalogue: vintages (a wine in a given year) incl. drinking window.
//   GET  vintages.php?id=1                  → vintage + wine/producer names
//   POST vintages.php {wine_id, vintage, drink_from, drink_until, …} → create, or update if it exists
//        (spirits: vintage = distilled year; bottled_year, age_years, alcohol_pct, cask_no pick the release)
//   PUT  vintages.php?id=1 {drink_from, …}  → update
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/catalog_lib.php';
require_user($pdo);

function load_vintage($pdo, $id) {
    $stmt = $pdo->prepare("
        SELECT v.*, w.name AS wine_name, w.style, w.kind, w.spirit_type, w.bottler, p.name AS producer_name
        FROM cellar_vintages v
        JOIN cellar_wines w ON w.id = v.wine_id
        JOIN cellar_producers p ON p.id = w.producer_id
        WHERE v.id = ?");
    $stmt->execute([$id]);
    return $stmt->fetch() ?: null;
}

switch (method()) {
    case 'GET':
        $v = load_vintage($pdo, (int)($_GET['id'] ?? 0));
        $v ? out($v) : fail(404, 'vintage not found');

    case 'POST':
        $d = body();
        $wine_id = (int)($d['wine_id'] ?? 0);
        if (!$wine_id) fail(400, 'wine_id required');
        $fields = pick($d, VINTAGE_FIELDS);
        $pdo->beginTransaction();
        $id = ensure_vintage($pdo, $wine_id, $d['vintage'] ?? 0, $fields);
        if ($fields) update_row($pdo, 'cellar_vintages', $id, $fields); // existing row: apply the given fields
        refresh_release_key($pdo, $id);
        $pdo->commit();
        out(load_vintage($pdo, $id), 201);

    case 'PUT':
        $id = (int)($_GET['id'] ?? 0);
        if (!$id || !load_vintage($pdo, $id)) fail(404, 'vintage not found');
        $fields = pick(body(), VINTAGE_FIELDS);
        if (array_key_exists('vintage', body())) $fields['vintage'] = is_numeric(body()['vintage']) ? (int)body()['vintage'] : 0;
        // One transaction: a rejected save (409) changes nothing — the open transaction is
        // rolled back when the script ends without commit.
        $pdo->beginTransaction();
        try {
            update_row($pdo, 'cellar_vintages', $id, $fields);
        } catch (PDOException $e) {
            if ($e->getCode() == 23000) fail(409, 'You already have that release/vintage of this wine.');
            throw $e;
        }
        refresh_release_key($pdo, $id);
        $pdo->commit();
        out(load_vintage($pdo, $id));
}
fail(405, 'Method not allowed');
