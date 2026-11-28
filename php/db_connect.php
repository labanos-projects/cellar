<?php
// Shared DB connection — require_once from each endpoint.
// TEMPLATE: keep the placeholders below. The deploy workflow replaces them with
// the org-level ONE_COM_DB_HOST / _NAME / _USER / _PASS secrets on the runner
// just before upload. Never commit real values.
define('DB_HOST', '%%DB_HOST%%');
define('DB_NAME', '%%DB_NAME%%');
define('DB_USER', '%%DB_USER%%');
define('DB_PASS', '%%DB_PASS%%');

try {
    $pdo = new PDO(
        'mysql:host='.DB_HOST.';dbname='.DB_NAME.';charset=utf8mb4',
        DB_USER, DB_PASS,
        [
            PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]
    );
} catch (Exception $e) {
    // Only the numeric MySQL code is exposed (1045 = bad user/password,
    // 2002/2005 = bad host, 1049 = unknown database) — never the message.
    http_response_code(500);
    echo json_encode(['error' => 'DB connection failed', 'code' => (int)$e->getCode()]);
    exit;
}
