<?php
// Runs on the GitHub runner: php import.php dump.jsonl
// Loads an export.php dump into the database in DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASS (the Cloud SQL proxy on the runner).
// Creates/updates the schema with the app's own migrations first, then replaces every table's rows in ONE transaction
// (all or nothing). Only columns both sides have are copied. Refuses any database whose name doesn't end in _staging.
$name = getenv('DB_NAME');
if (!preg_match('/_staging$/', $name)) { fwrite(STDERR, "refusing: $name is not a staging database\n"); exit(1); }
$pdo = new PDO('mysql:host=' . getenv('DB_HOST') . ';port=' . (getenv('DB_PORT') ?: 3306) . ";dbname=$name;charset=utf8mb4",
    getenv('DB_USER'), getenv('DB_PASS'), [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);

const CELLAR_ADMIN_EMAIL = 'labanos@gmail.com'; // as in lib.php (db_migrate needs it)
$php = dirname(__DIR__, 2) . '/php';
require "$php/db_migrate.php";
run_migrations($pdo);
require "$php/friend_lib.php";   // runs friends_migrate($pdo)
require "$php/mcp_lib.php";      // + value_lib, oauth_lib
mcp_migrate($pdo);
value_migrate($pdo);

$in = fopen($argv[1], 'r');
$data = []; $cur = null; $ended = false;
while (($line = fgets($in)) !== false) {
    $o = json_decode($line, true, 512, JSON_THROW_ON_ERROR);
    if (isset($o['table'])) { $cur = $o['table']; $data[$cur] = ['columns' => $o['columns'], 'rows' => []]; }
    elseif (isset($o['row'])) $data[$cur]['rows'][] = array_map(fn($v) => is_array($v) ? base64_decode($v['b64']) : $v, $o['row']);
    elseif (!empty($o['end'])) $ended = true;
}
if (!$ended || !isset($data['users'])) { fwrite(STDERR, "dump is incomplete — nothing changed\n"); exit(1); }

$target = $pdo->query("SHOW TABLES")->fetchAll(PDO::FETCH_COLUMN);
$pdo->exec('SET FOREIGN_KEY_CHECKS = 0');
$pdo->beginTransaction();
try {
    // Mirror: tables the source doesn't have (yet) are emptied too.
    foreach ($target as $t) if (($t === 'users' || str_starts_with($t, 'cellar_')) && !isset($data[$t])) $pdo->exec("DELETE FROM `$t`");
    foreach ($data as $t => $d) {
        if (!in_array($t, $target, true)) { echo "::warning::$t is not in the staging schema — skipped (" . count($d['rows']) . " rows)\n"; continue; }
        $have = $pdo->query("SHOW COLUMNS FROM `$t`")->fetchAll(PDO::FETCH_COLUMN);
        $keep = array_keys(array_filter($d['columns'], fn($c) => in_array($c, $have, true)));
        $cols = array_map(fn($i) => $d['columns'][$i], $keep);
        $missing = array_diff($d['columns'], $cols);
        if ($missing) echo "::notice::$t: columns only on one.com, not copied: " . implode(', ', $missing) . "\n";
        $pdo->exec("DELETE FROM `$t`");
        foreach (array_chunk($d['rows'], 300) as $chunk) {
            $ph = '(' . implode(',', array_fill(0, count($cols), '?')) . ')';
            $sql = "INSERT INTO `$t` (`" . implode('`,`', $cols) . '`) VALUES ' . implode(',', array_fill(0, count($chunk), $ph));
            $args = [];
            foreach ($chunk as $r) foreach ($keep as $i) $args[] = $r[$i];
            $pdo->prepare($sql)->execute($args);
        }
        printf("%-32s %6d rows\n", $t, count($d['rows']));
    }
    $pdo->commit();
} catch (Throwable $e) {
    $pdo->rollBack();
    fwrite(STDERR, "import failed, nothing changed: " . $e->getMessage() . "\n");
    exit(1);
}
$pdo->exec('SET FOREIGN_KEY_CHECKS = 1');
echo "done\n";
