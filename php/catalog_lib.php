<?php
// Catalogue helpers shared by wines.php, vintages.php and bottles.php.

const WINE_FIELDS = ['name','kind','style','spirit_type','bottler','country','region','subregion','appellation',
                     'classification','lwin7','external_ids','notes'];
// What tells one whisky release from another (besides the distilled year in `vintage`).
const RELEASE_FIELDS = ['bottled_year','age_years','alcohol_pct','cask','cask_no','edition'];
const VINTAGE_FIELDS = ['alcohol_pct','drink_from','drink_until','peak_from','peak_until',
                        'window_source','lwin11','label_image_url','label_image_credit','notes',
                        'bottled_year','age_years','cask','cask_no','edition'];

// Spirits only: bottled year | age | ABV | cask no. — e.g. "2019|11|56.9|". Numbers are written
// without trailing zeros (46.0 → 46) so the same release always gives the same key.
function release_key($f) {
    $num = function ($v) {
        if ($v === null || $v === '' || !is_numeric($v)) return '';
        return rtrim(rtrim(number_format((float)$v, 1, '.', ''), '0'), '.');
    };
    $key = implode('|', [$num($f['bottled_year'] ?? null), $num($f['age_years'] ?? null),
                         $num($f['alcohol_pct'] ?? null), mb_strtolower(trim((string)($f['cask_no'] ?? '')))]);
    return $key === '|||' ? '' : mb_substr($key, 0, 120);
}

function wine_kind($pdo, $wine_id) {
    $s = $pdo->prepare("SELECT kind FROM cellar_wines WHERE id = ?");
    $s->execute([$wine_id]);
    return $s->fetchColumn() ?: null;
}

// Find a producer by id, or find-or-create by {name, country, region}.
function resolve_producer($pdo, $data) {
    if (!empty($data['producer_id'])) {
        $stmt = $pdo->prepare("SELECT id FROM cellar_producers WHERE id = ?");
        $stmt->execute([(int)$data['producer_id']]);
        $id = $stmt->fetchColumn();
        if (!$id) fail(404, 'producer not found');
        return (int)$id;
    }
    $p = $data['producer'] ?? null;
    if (is_string($p)) $p = ['name' => $p];
    $name = trim($p['name'] ?? '');
    if ($name === '') fail(400, 'producer_id or producer.name required');
    $country = trim($p['country'] ?? '') ?: null;
    $stmt = $pdo->prepare("SELECT id FROM cellar_producers WHERE name = ? AND country <=> ?");
    $stmt->execute([$name, $country]);
    if ($id = $stmt->fetchColumn()) return (int)$id;
    $pdo->prepare("INSERT INTO cellar_producers (name, country, region, website) VALUES (?,?,?,?)")
        ->execute([$name, $country, trim($p['region'] ?? '') ?: null, trim($p['website'] ?? '') ?: null]);
    return (int)$pdo->lastInsertId();
}

// Replace a wine's grape list. $grapes: [{name, percent?, color?}] or ["Merlot", …]
function set_grapes($pdo, $wine_id, $grapes) {
    $pdo->prepare("DELETE FROM cellar_wine_grapes WHERE wine_id = ?")->execute([$wine_id]);
    $find = $pdo->prepare("SELECT id FROM cellar_grapes WHERE name = ?");
    $ins  = $pdo->prepare("INSERT INTO cellar_grapes (name, color) VALUES (?, ?)");
    $link = $pdo->prepare("INSERT IGNORE INTO cellar_wine_grapes (wine_id, grape_id, percent) VALUES (?,?,?)");
    foreach ($grapes as $g) {
        if (is_string($g)) $g = ['name' => $g];
        $name = trim($g['name'] ?? '');
        if ($name === '') continue;
        $find->execute([$name]);
        $gid = $find->fetchColumn();
        if (!$gid) {
            $color = in_array($g['color'] ?? '', ['red','white'], true) ? $g['color'] : 'other';
            $ins->execute([$name, $color]);
            $gid = $pdo->lastInsertId();
        }
        $pct = isset($g['percent']) && $g['percent'] !== '' ? (int)$g['percent'] : null;
        $link->execute([$wine_id, (int)$gid, $pct]);
    }
}

// Find-or-create the vintage row for (wine_id, year). year 0/null/'NV' = non-vintage.
// For spirits the row is a release: year = distilled year, and the release fields in $fields
// (bottled year, age, ABV, cask no.) pick out which release — see release_key().
function ensure_vintage($pdo, $wine_id, $year, $fields = []) {
    $year = (is_numeric($year) ? (int)$year : 0);
    $kind = wine_kind($pdo, $wine_id);
    if (!$kind) fail(404, 'wine not found');
    $rk = $kind === 'spirit' ? release_key($fields) : '';
    $stmt = $pdo->prepare("SELECT id FROM cellar_vintages WHERE wine_id = ? AND vintage = ? AND release_key = ?");
    $stmt->execute([$wine_id, $year, $rk]);
    if ($id = $stmt->fetchColumn()) return (int)$id;
    $cols = array_merge(['wine_id', 'vintage', 'release_key'], array_keys($fields));
    $pdo->prepare("INSERT INTO cellar_vintages (`" . implode('`,`', $cols) . "`) VALUES (" .
                  implode(',', array_fill(0, count($cols), '?')) . ")")
        ->execute(array_merge([$wine_id, $year, $rk], array_values($fields)));
    return (int)$pdo->lastInsertId();
}

// After editing a spirit release: keep its release_key in step. 409 if that clashes with another release.
function refresh_release_key($pdo, $vintage_id) {
    $s = $pdo->prepare("SELECT v.*, w.kind FROM cellar_vintages v JOIN cellar_wines w ON w.id = v.wine_id WHERE v.id = ?");
    $s->execute([$vintage_id]);
    $v = $s->fetch();
    if (!$v || $v['kind'] !== 'spirit') return;
    $rk = release_key($v);
    if ($rk === $v['release_key']) return;
    try {
        $pdo->prepare("UPDATE cellar_vintages SET release_key = ? WHERE id = ?")->execute([$rk, $vintage_id]);
    } catch (PDOException $e) {
        if ($e->getCode() == 23000) fail(409, 'You already have a release with the same distilled year, bottled year, age, strength and cask no.');
        throw $e;
    }
}

function load_wine($pdo, $id) {
    $stmt = $pdo->prepare("
        SELECT w.*, p.name AS producer_name, p.country AS producer_country, p.region AS producer_region
        FROM cellar_wines w JOIN cellar_producers p ON p.id = w.producer_id
        WHERE w.id = ?");
    $stmt->execute([$id]);
    $w = $stmt->fetch();
    if (!$w) return null;
    if ($w['external_ids']) $w['external_ids'] = json_decode($w['external_ids'], true);

    $g = $pdo->prepare("SELECT g.id, g.name, g.color, wg.percent FROM cellar_wine_grapes wg
                        JOIN cellar_grapes g ON g.id = wg.grape_id
                        WHERE wg.wine_id = ? ORDER BY wg.percent DESC, g.name");
    $g->execute([$id]);
    $w['grapes'] = $g->fetchAll();

    $v = $pdo->prepare("SELECT * FROM cellar_vintages WHERE wine_id = ? ORDER BY vintage DESC, bottled_year DESC, age_years DESC");
    $v->execute([$id]);
    $w['vintages'] = $v->fetchAll();
    return $w;
}
