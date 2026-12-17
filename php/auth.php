<?php
// Login against the shared `users` table; sessions in cellar_sessions.
// Only active cellar_members may log in. Their password is cellar_members.password_hash
// when set (accounts made by sign-up, or after a reset), else users.password_hash.
//   GET    auth.php                  → {id,name,email,is_admin,features} for the bearer token, or 401
//   POST   auth.php {email,password} → {id,name,email,is_admin,features,token}
//          features = keys of the feature flags that are on for this user (feature_lib.php)
//          language = 'da' | 'en' chosen under More → Language, null = follow the device (me.php)
//          ai_consent = said yes to sending photos/voice/look-ups to Google Gemini (me.php)
//          403 {error, reason:'unconfirmed'|'pending'} for a sign-up that isn't through yet
//   DELETE auth.php (or POST ?_method=DELETE) → logout this session
require_once __DIR__ . '/lib.php';

switch (method()) {
    case 'GET':
        $me = require_user($pdo);
        $me['features'] = features_for($pdo, $me);
        $me['ai_consent'] = ai_consent_on($pdo, (int)$me['id']);
        $me['language'] = member_language($pdo, (int)$me['id']);
        out($me);

    case 'POST':
        $email = strtolower(trim(body()['email'] ?? ''));
        $pass  = body()['password'] ?? '';
        if (!$email || !$pass) fail(400, 'email and password required');
        $stmt = $pdo->prepare("SELECT u.id, u.name, u.email, m.is_admin, COALESCE(m.password_hash, u.password_hash) AS hash
                               FROM users u JOIN cellar_members m ON m.user_id = u.id AND m.status = 'active'
                               WHERE u.email = ?");
        $stmt->execute([$email]);
        $u = $stmt->fetch();
        if (!$u || !password_verify($pass, $u['hash'])) {
            // Right password for a request that isn't through yet → say so, instead of "wrong password".
            $q = $pdo->prepare("SELECT status, password_hash FROM cellar_signups
                                WHERE email = ? AND status IN ('unconfirmed','pending') ORDER BY id DESC");
            $q->execute([$email]);
            foreach ($q->fetchAll() as $su) {
                if (!password_verify($pass, $su['password_hash'])) continue;
                out(['error' => $su['status'] === 'pending'
                        ? 'Your request is waiting for approval — you’ll get a mail when you’re in.'
                        : 'Please confirm your email first — check your inbox for the link.',
                     'reason' => $su['status']], 403);
            }
            sleep(1); // slow down guessing
            fail(401, 'Invalid email or password');
        }
        $token = create_session($pdo, (int)$u['id']);
        $me = ['id' => (int)$u['id'], 'name' => $u['name'], 'email' => $u['email'], 'is_admin' => (bool)$u['is_admin']];
        $me['features'] = features_for($pdo, $me);
        $me['ai_consent'] = ai_consent_on($pdo, (int)$me['id']);
        $me['language'] = member_language($pdo, (int)$me['id']);
        out($me + ['token' => $token]);

    case 'DELETE':
        if ($t = bearer_token()) {
            $pdo->prepare("DELETE FROM cellar_sessions WHERE token_hash = ?")->execute([hash('sha256', $t)]);
        }
        out(['ok' => true]);
}
fail(405, 'Method not allowed');
