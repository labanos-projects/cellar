<?php
// Catalogue: vintages (a wine in a given year) incl. drinking window.
//   GET  vintages.php?id=1                  → vintage + wine/producer names
//   POST vintages.php {wine_id, vintage, drink_from, drink_until, …} → create, or update if it exists
//        (spirits: vintage = distilled year; bottled_year, age_years, alcohol_pct, cask_no pick the release)
//   PUT  vintages.php?id=1 {drink_from, …}  → update
//   POST vintages.php?action=note {vintage_id, note}  → your own note on it (empty = delete) → {my_note, my_note_at}
//        (behind the `notes` flag; GET includes my_note / my_note_at for the logged-in user)
//   Ratings (behind the `ratings` flag; GET also includes my_rating and expert_ratings[]):
//   GET  vintages.php?action=experts&for=wine|whisky  → experts that rate that kind (incl. 'both')
//   POST vintages.php?action=my_rating {vintage_id, rating}  → your own 0–100 rating (null/'' = remove)
//   POST vintages.php?action=expert_rating {vintage_id, expert_id | expert:{name, applies_to, scale, publication},
//        score, score_text, note}  → add or replace that expert's score (shared with everyone)
//   POST vintages.php?action=expert_rating_delete {id}
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/catalog_lib.php';
$user = require_user($pdo);

// The logged-in user's own note (cellar_notes) — never anyone else's.
function my_note($pdo, $uid, $vid) {
    $s = $pdo->prepare("SELECT note, updated_at FROM cellar_notes WHERE user_id = ? AND vintage_id = ?");
    $s->execute([$uid, $vid]);
    $n = $s->fetch();
    return ['my_note' => $n['note'] ?? null, 'my_note_at' => $n['updated_at'] ?? null];
}

// Ratings on a vintage: the user's own, and every expert score (shared), best first.
function ratings_of($pdo, $uid, $vid) {
    $s = $pdo->prepare("SELECT rating FROM cellar_my_ratings WHERE user_id = ? AND vintage_id = ?");
    $s->execute([$uid, $vid]);
    $mine = $s->fetchColumn();
    $s = $pdo->prepare("SELECT r.id, r.expert_id, e.name AS expert, e.scale, e.publication, r.score, r.score_text, r.note,
                               r.updated_at, (r.added_by = ?) AS mine
                        FROM cellar_expert_ratings r JOIN cellar_experts e ON e.id = r.expert_id
                        WHERE r.vintage_id = ? ORDER BY r.score / e.scale DESC, e.name");
    $s->execute([$uid, $vid]);
    $experts = array_map(function ($r) {
        foreach (['id', 'expert_id', 'scale'] as $k) $r[$k] = (int)$r[$k];
        $r['score'] = (float)$r['score']; $r['mine'] = (bool)$r['mine'];
        return $r;
    }, $s->fetchAll());
    return ['my_rating' => $mine === false ? null : (float)$mine, 'expert_ratings' => $experts];
}

// A score as a number on the given scale (accepts "91", "17,5"); fails with a readable message.
function score_value($v, $max, $what) {
    $n = is_numeric($v) ? (float)$v : (is_string($v) && is_numeric(str_replace(',', '.', trim($v))) ? (float)str_replace(',', '.', trim($v)) : null);
    if ($n === null || $n < 0 || $n > $max) fail(400, "$what must be a number from 0 to $max");
    return round($n * 2) / 2; // whole or half points
}

$action = $_GET['action'] ?? '';
if (in_array($action, ['experts', 'my_rating', 'expert_rating', 'expert_rating_delete'], true)) {
    require_feature($pdo, $user, 'ratings');
    if ($action === 'experts') {
        $for = in_array($_GET['for'] ?? '', ['wine', 'whisky'], true) ? $_GET['for'] : null;
        $s = $pdo->prepare("SELECT id, name, applies_to, scale, publication FROM cellar_experts
                            WHERE ? IS NULL OR applies_to IN (?, 'both') ORDER BY name");
        $s->execute([$for, $for]);
        out(array_map(fn($e) => ['id' => (int)$e['id'], 'scale' => (int)$e['scale']] + $e, $s->fetchAll()));
    }
    if (method() !== 'POST') fail(405, 'Method not allowed');
    $d = body();
    if ($action === 'expert_rating_delete') {
        $s = $pdo->prepare("SELECT vintage_id FROM cellar_expert_ratings WHERE id = ?");
        $s->execute([(int)($d['id'] ?? 0)]);
        $vid = (int)$s->fetchColumn() ?: fail(404, 'rating not found');
        $pdo->prepare("DELETE FROM cellar_expert_ratings WHERE id = ?")->execute([(int)$d['id']]);
        out(ratings_of($pdo, $user['id'], $vid));
    }
    $vid = (int)($d['vintage_id'] ?? 0);
    if (!$vid || !load_vintage($pdo, $vid)) fail(404, 'vintage not found');
    if ($action === 'my_rating') {
        if (($d['rating'] ?? null) === null || trim((string)$d['rating']) === '') {
            $pdo->prepare("DELETE FROM cellar_my_ratings WHERE user_id = ? AND vintage_id = ?")->execute([$user['id'], $vid]);
        } else {
            $pdo->prepare("INSERT INTO cellar_my_ratings (user_id, vintage_id, rating) VALUES (?, ?, ?)
                           ON DUPLICATE KEY UPDATE rating = VALUES(rating)")
                ->execute([$user['id'], $vid, score_value($d['rating'], 100, 'Your rating')]);
        }
        out(ratings_of($pdo, $user['id'], $vid));
    }
    // expert_rating: an existing expert, or a new one created on the spot (same name = the existing one).
    $pdo->beginTransaction();
    if (!empty($d['expert_id'])) {
        $s = $pdo->prepare("SELECT id, scale FROM cellar_experts WHERE id = ?");
        $s->execute([(int)$d['expert_id']]);
        $ex = $s->fetch() ?: fail(404, 'expert not found');
    } else {
        $e = is_array($d['expert'] ?? null) ? $d['expert'] : [];
        $name = trim(preg_replace('/\s+/u', ' ', (string)($e['name'] ?? '')));
        if ($name === '' || mb_strlen($name) > 120) fail(400, 'Give the expert a name');
        $s = $pdo->prepare("SELECT id, scale FROM cellar_experts WHERE name = ?");
        $s->execute([$name]);
        $ex = $s->fetch();
        if (!$ex) {
            $scale = (int)($e['scale'] ?? 100) === 20 ? 20 : 100;
            $for = in_array($e['applies_to'] ?? '', ['wine', 'whisky', 'both'], true) ? $e['applies_to'] : 'both';
            $pub = trim((string)($e['publication'] ?? '')) ?: null;
            $pdo->prepare("INSERT INTO cellar_experts (name, applies_to, scale, publication, created_by) VALUES (?, ?, ?, ?, ?)")
                ->execute([$name, $for, $scale, $pub ? mb_substr($pub, 0, 150) : null, $user['id']]);
            $ex = ['id' => (int)$pdo->lastInsertId(), 'scale' => $scale];
        }
    }
    $score = score_value($d['score'] ?? null, (int)$ex['scale'], 'The score');
    $text = mb_substr(trim((string)($d['score_text'] ?? '')), 0, 30) ?: null;
    $note = mb_substr(trim((string)($d['note'] ?? '')), 0, 500) ?: null;
    $pdo->prepare("INSERT INTO cellar_expert_ratings (vintage_id, expert_id, score, score_text, note, added_by) VALUES (?, ?, ?, ?, ?, ?)
                   ON DUPLICATE KEY UPDATE score = VALUES(score), score_text = VALUES(score_text), note = VALUES(note), added_by = VALUES(added_by)")
        ->execute([$vid, (int)$ex['id'], $score, $text, $note, $user['id']]);
    $pdo->commit();
    out(ratings_of($pdo, $user['id'], $vid));
}

if (($_GET['action'] ?? '') === 'note') {
    if (method() !== 'POST') fail(405, 'Method not allowed');
    require_feature($pdo, $user, 'notes');
    $d = body();
    $vid = (int)($d['vintage_id'] ?? 0);
    if (!$vid || !load_vintage($pdo, $vid)) fail(404, 'vintage not found');
    $note = trim(str_replace("\r\n", "\n", (string)($d['note'] ?? '')));
    if (mb_strlen($note) > 4000) fail(400, 'Keep the note under 4000 characters');
    if ($note === '') {
        $pdo->prepare("DELETE FROM cellar_notes WHERE user_id = ? AND vintage_id = ?")->execute([$user['id'], $vid]);
    } else {
        $pdo->prepare("INSERT INTO cellar_notes (user_id, vintage_id, note) VALUES (?, ?, ?)
                       ON DUPLICATE KEY UPDATE note = VALUES(note)")->execute([$user['id'], $vid, $note]);
    }
    out(my_note($pdo, $user['id'], $vid));
}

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
        if (!$v) fail(404, 'vintage not found');
        $v += my_note($pdo, $user['id'], (int)$v['id']);
        if (feature_on($pdo, $user, 'ratings')) $v += ratings_of($pdo, $user['id'], (int)$v['id']);
        out($v);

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
