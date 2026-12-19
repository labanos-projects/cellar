<?php
// Shared DB connection — require_once from each endpoint.
// TEMPLATE: keep the placeholders below. one.com: the deploy workflow replaces them with the org-level
// ONE_COM_DB_HOST / _NAME / _USER / _PASS secrets just before upload. Cloud Run: docker/entrypoint.sh fills them
// from the container's DB_* environment at start. Never commit real values.
define('DB_HOST', '%%DB_HOST%%');
define('DB_NAME', '%%DB_NAME%%');
define('DB_USER', '%%DB_USER%%');
define('DB_PASS', '%%DB_PASS%%');

try {
    $pdo = new PDO(
        // A path (Cloud Run: /cloudsql/<connection name>) means a Unix socket, otherwise a host name.
        (DB_HOST !== '' && DB_HOST[0] === '/' ? 'mysql:unix_socket='.DB_HOST : 'mysql:host='.DB_HOST).';dbname='.DB_NAME.';charset=utf8mb4',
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
