<?php
// Shared bootstrap for every endpoint: headers, DB, migrations, auth helpers.
//   require_once __DIR__ . '/lib.php';
//   $user = require_user($pdo);

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-App-Version, Mcp-Protocol-Version, Mcp-Session-Id');
header('Access-Control-Expose-Headers: Mcp-Session-Id, WWW-Authenticate');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') { http_response_code(204); exit; }
// Read-only while/after moving to Google Cloud: the sync workflow puts a READ_ONLY file here on one.com. Reading still works,
// logging in/out too; every change is refused, so nothing written here after the final copy is lost.
if (is_file(__DIR__ . '/READ_ONLY') && ($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET' && basename($_SERVER['SCRIPT_NAME'] ?? '') !== 'auth.php') {
    http_response_code(503);
    echo json_encode(['error' => 'Cellar has moved to a new server. Reload the page or update the app.']);
    exit;
}

// Access requests and admin mails go here (see account.php).
const CELLAR_ADMIN_EMAIL = 'labanos@gmail.com';
const SESSION_DAYS = 180;

require_once __DIR__ . '/db_connect.php';
require_once __DIR__ . '/db_migrate.php';
run_migrations($pdo);
require_once __DIR__ . '/feature_lib.php';

// Inside mcp.php the shared helpers must not end the request: there fail() throws an
// ApiError (set $GLOBALS['cellar_throw'] = true) and the tool call reports it as a tool error.
class ApiError extends Exception {}

function fail($code, $msg) {
    if (!empty($GLOBALS['cellar_throw'])) throw new ApiError($msg, $code);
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

// Returns ['id','name','email','is_admin'] or null. Only active cellar members
// count: disabling a member ends their sessions at once.
function current_user($pdo) {
    $token = bearer_token();
    if (!$token) return null;
    $stmt = $pdo->prepare("
        SELECT u.id, u.name, u.email, m.is_admin
        FROM cellar_sessions s
        JOIN users u ON u.id = s.user_id
        JOIN cellar_members m ON m.user_id = u.id AND m.status = 'active'
        WHERE s.token_hash = ? AND s.expires_at > NOW()");
    $stmt->execute([hash('sha256', $token)]);
    return $stmt->fetch() ?: null;
}

function require_user($pdo) {
    $u = current_user($pdo);
    if (!$u) fail(401, 'Authentication required — please log in');
    $u['id'] = (int)$u['id'];
    $u['is_admin'] = (bool)$u['is_admin'];
    return $u;
}

// AI consent: label photos, voice recordings and look-up text go to Google Gemini only after the member
// said yes (me.php action=ai_consent). Endpoints that call Gemini start with require_ai_consent().
// Languages the app has text for (app/src/i18n.js). The member's choice; NULL = follow the device.
const APP_LANGUAGES = ['da', 'en'];
function member_language($pdo, $user_id) {
    try {
        $q = $pdo->prepare("SELECT language FROM cellar_members WHERE user_id = ?");
        $q->execute([$user_id]);
        $l = $q->fetchColumn();
        return in_array($l, APP_LANGUAGES, true) ? $l : null;
    } catch (Throwable $e) { return null; }
}

function ai_consent_on($pdo, $user_id) {
    try {
        $q = $pdo->prepare("SELECT ai_consent_at IS NOT NULL FROM cellar_members WHERE user_id = ?");
        $q->execute([$user_id]);
        return (bool)$q->fetchColumn();
    } catch (Throwable $e) { return false; }
}

function require_ai_consent($pdo, $user) {
    if (ai_consent_on($pdo, (int)$user['id'])) return;
    out(['error' => 'Cellar needs your OK before it sends anything to Google Gemini.', 'reason' => 'ai_consent'], 403);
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

function client_ip() {
    return substr($_SERVER['REMOTE_ADDR'] ?? '', 0, 45);
}

// One-time links (see cellar_tokens). Returns the raw token for the mail.
function make_token($pdo, $purpose, $ref_id, $hours) {
    $token = bin2hex(random_bytes(24));
    $pdo->prepare("INSERT INTO cellar_tokens (token_hash, purpose, ref_id, expires_at)
                   VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL " . (int)$hours . " HOUR))")
        ->execute([hash('sha256', $token), $purpose, $ref_id]);
    return $token;
}

// The token row if it is valid (right purpose, not used, not expired), else null.
function find_token($pdo, $purpose, $token) {
    if (!is_string($token) || !preg_match('/^[a-f0-9]{48}$/', $token)) return null;
    $stmt = $pdo->prepare("SELECT * FROM cellar_tokens
                           WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > NOW()");
    $stmt->execute([hash('sha256', $token), $purpose]);
    return $stmt->fetch() ?: null;
}

function use_token($pdo, $row) {
    $pdo->prepare("UPDATE cellar_tokens SET used_at = NOW() WHERE token_hash = ?")->execute([$row['token_hash']]);
}
