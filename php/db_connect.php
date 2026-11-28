<?php
// Shared DB connection — require_once from each endpoint.
// TEMPLATE: keep the placeholders below. On deploy, deploy/render_db_connect.sh
// replaces the three placeholder lines ON THE SERVER with the matching define()
// lines from di's live db_connect.php. Host is fixed: PHP runs on the same
// one.com machine as MySQL.
define('DB_HOST', 'localhost');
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
