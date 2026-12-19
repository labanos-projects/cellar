<?php
// Runs ON one.com (piped over SSH into `php`, in the live cellar dir): writes Cellar's data as JSON lines to stdout.
// Read-only. Exports every cellar_* table and the users rows Cellar refers to (no api_token — that's investtracker's).
// Used by .github/workflows/sync-staging.yml; import.php reads the output.
require 'db_connect.php';
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

function out_line($v) { echo json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION), "\n"; }
function cell($v) { return ($v === null || mb_check_encoding((string) $v, 'UTF-8')) ? $v : ['b64' => base64_encode($v)]; }

$tables = $pdo->query("SHOW TABLES LIKE 'cellar\\_%'")->fetchAll(PDO::FETCH_COLUMN);
$user_ids = [];
foreach ($tables as $t) {
    $cols = $pdo->query("SHOW COLUMNS FROM `$t`")->fetchAll(PDO::FETCH_COLUMN);
    out_line(['table' => $t, 'columns' => $cols]);
    $refs = array_values(array_filter($cols, fn($c) => $c === 'user_id' || $c === 'user_a' || $c === 'user_b'
        || preg_match('/_by$/', $c) || preg_match('/_user_id$/', $c)));
    $st = $pdo->query("SELECT * FROM `$t`");
    while ($r = $st->fetch(PDO::FETCH_ASSOC)) {
        foreach ($refs as $c) if ($r[$c] !== null) $user_ids[(int) $r[$c]] = true;
        out_line(['row' => array_map('cell', array_values($r))]);
    }
}
$ucols = array_values(array_diff($pdo->query("SHOW COLUMNS FROM users")->fetchAll(PDO::FETCH_COLUMN), ['api_token']));
out_line(['table' => 'users', 'columns' => $ucols]);
if ($user_ids) {
    $ids = implode(',', array_map('intval', array_keys($user_ids)));
    $st = $pdo->query('SELECT `' . implode('`,`', $ucols) . "` FROM users WHERE id IN ($ids)");
    while ($r = $st->fetch(PDO::FETCH_ASSOC)) out_line(['row' => array_map('cell', array_values($r))]);
}
out_line(['end' => true]);
