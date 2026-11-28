<?php
// Shared bootstrap for every endpoint: headers, DB, migrations, auth helpers.
//   require_once __DIR__ . '/lib.php';
//   $user = require_user($pdo);

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') { http_response_code(204); exit; }

require_once __DIR__ . '/db_connect.php';
require_once __DIR__ . '/db_migrate.php';
run_migrations($pdo);

const SESSION_DAYS = 180;

function fail($code, $msg) {
    http_response_code($code);
    echo json_encode(['error' => $msg]);
    exit;
}

function out($data, $code = 200) {
    http_response_code($code);
    echo json_encode($data);
    exit;
}

function body() {
    static $b = null;
    if ($b === null) $b = json_decode(file_get_contents('php://input'), true) ?: [];
    return $b;
}

// Real method, honouring POST ?_method=PUT|DELETE for hosts that block them.
function method() {
    $m = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($m === 'POST' && isset($_GET['_method'])) {
        $o = strtoupper($_GET['_method']);
        if (in_array($o, ['PUT', 'DELETE'], true)) $m = $o;
    }
    return $m;
}

// Apache CGI/FastCGI on one.com often strips HTTP_AUTHORIZATION.
function get_auth_header() {
    if (!empty($_SERVER['HTTP_AUTHORIZATION']))          return $_SERVER['HTTP_AUTHORIZATION'];
    if (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) return $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
    if (function_exists('getallheaders')) {
        foreach (getallheaders() as $k => $v) {
            if (strtolower($k) === 'authorization') return $v;
        }
    }
    return '';
}

function bearer_token() {
    return preg_match('/^Bearer\s+(\S+)$/', get_auth_header(), $m) ? $m[1] : null;
}

// Returns ['id','name','email'] or null.
function current_user($pdo) {
    $token = bearer_token();
    if (!$token) return null;
    $stmt = $pdo->prepare("
        SELECT u.id, u.name, u.email
        FROM cellar_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > NOW()");
    $stmt->execute([hash('sha256', $token)]);
    return $stmt->fetch() ?: null;
}

function require_user($pdo) {
    $u = current_user($pdo);
    if (!$u) fail(401, 'Authentication required — please log in');
    $u['id'] = (int)$u['id'];
    return $u;
}

function create_session($pdo, $user_id) {
    $token = bin2hex(random_bytes(32));
    $pdo->prepare("INSERT INTO cellar_sessions (token_hash, user_id, expires_at)
                   VALUES (?, ?, DATE_ADD(NOW(), INTERVAL " . SESSION_DAYS . " DAY))")
        ->execute([hash('sha256', $token), $user_id]);
    $pdo->exec("DELETE FROM cellar_sessions WHERE expires_at < NOW()");
    return $token;
}

// Picks allowed keys from $data, trimming strings and turning '' into NULL.
function pick($data, $keys) {
    $out = [];
    foreach ($keys as $k) {
        if (!array_key_exists($k, $data)) continue;
        $v = $data[$k];
        if (is_string($v)) { $v = trim($v); if ($v === '') $v = null; }
        if (is_array($v)) $v = json_encode($v);
        $out[$k] = $v;
    }
    return $out;
}

function update_row($pdo, $table, $id, $fields, $where_extra = '', $where_params = []) {
    if (!$fields) fail(400, 'nothing to update');
    $sets = implode(', ', array_map(fn($k) => "`$k` = ?", array_keys($fields)));
    $stmt = $pdo->prepare("UPDATE `$table` SET $sets WHERE id = ? $where_extra");
    $stmt->execute(array_merge(array_values($fields), [$id], $where_params));
    return $stmt->rowCount();
}
