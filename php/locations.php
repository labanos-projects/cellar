<?php
// The logged-in user's storage locations (fridge, cellar rack, off-site storage).
//   GET    locations.php                 → [{id,name,description,sort_order,bottle_count}]
//   POST   locations.php {name, description, sort_order}
//   PUT    locations.php?id=1 {…}
//   DELETE locations.php?id=1            → bottles there get location_id = NULL
require_once __DIR__ . '/lib.php';
$user = require_user($pdo);
$uid  = $user['id'];
$FIELDS = ['name', 'description', 'sort_order'];

function own_location($pdo, $id, $uid) {
    $s = $pdo->prepare("SELECT * FROM cellar_locations WHERE id = ? AND user_id = ?");
    $s->execute([$id, $uid]);
    return $s->fetch() ?: fail(404, 'location not found');
}

switch (method()) {
    case 'GET':
        $s = $pdo->prepare("
            SELECT l.id, l.name, l.description, l.sort_order,
                   COUNT(b.id) AS bottle_count
            FROM cellar_locations l
            LEFT JOIN cellar_bottles b ON b.location_id = l.id AND b.status = 'in_cellar'
            WHERE l.user_id = ?
            GROUP BY l.id ORDER BY l.sort_order, l.name");
        $s->execute([$uid]);
        out($s->fetchAll());

    case 'POST':
        $f = pick(body(), $FIELDS);
        if (empty($f['name'])) fail(400, 'name required');
        try {
            $pdo->prepare("INSERT INTO cellar_locations (user_id, name, description, sort_order) VALUES (?,?,?,?)")
                ->execute([$uid, $f['name'], $f['description'] ?? null, (int)($f['sort_order'] ?? 0)]);
        } catch (PDOException $e) {
            if ($e->getCode() == 23000) fail(409, 'you already have a location with that name');
            throw $e;
        }
        out(own_location($pdo, (int)$pdo->lastInsertId(), $uid), 201);

    case 'PUT':
        $id = (int)($_GET['id'] ?? 0);
        own_location($pdo, $id, $uid);
        update_row($pdo, 'cellar_locations', $id, pick(body(), $FIELDS), 'AND user_id = ?', [$uid]);
        out(own_location($pdo, $id, $uid));

    case 'DELETE':
        $id = (int)($_GET['id'] ?? 0);
        own_location($pdo, $id, $uid);
        $pdo->prepare("DELETE FROM cellar_locations WHERE id = ? AND user_id = ?")->execute([$id, $uid]);
        out(['ok' => true]);
}
fail(405, 'Method not allowed');
