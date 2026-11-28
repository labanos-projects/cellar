<?php
// Login against the shared `users` table; sessions in cellar_sessions.
//   GET    auth.php                  → {id,name,email} for the bearer token, or 401
//   POST   auth.php {email,password} → {id,name,email,token}
//   DELETE auth.php (or POST ?_method=DELETE) → logout this session
require_once __DIR__ . '/lib.php';

switch (method()) {
    case 'GET':
        out(require_user($pdo));

    case 'POST':
        $email = strtolower(trim(body()['email'] ?? ''));
        $pass  = body()['password'] ?? '';
        if (!$email || !$pass) fail(400, 'email and password required');
        $stmt = $pdo->prepare("SELECT id, name, email, password_hash FROM users WHERE email = ?");
        $stmt->execute([$email]);
        $u = $stmt->fetch();
        if (!$u || !password_verify($pass, $u['password_hash'])) {
            sleep(1); // slow down guessing
            fail(401, 'Invalid email or password');
        }
        $token = create_session($pdo, (int)$u['id']);
        out(['id' => (int)$u['id'], 'name' => $u['name'], 'email' => $u['email'], 'token' => $token]);

    case 'DELETE':
        if ($t = bearer_token()) {
            $pdo->prepare("DELETE FROM cellar_sessions WHERE token_hash = ?")->execute([hash('sha256', $t)]);
        }
        out(['ok' => true]);
}
fail(405, 'Method not allowed');
