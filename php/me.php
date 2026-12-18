<?php
// The logged-in member's own account: AI consent and deleting the account (Apple 5.1.1(v)).
//
//   GET  me.php → {ai_consent, shared_login, only_admin, counts:{bottles, notes, ratings, watchlist, friends, apps}}
//        shared_login = the login is also used by other labanos.dk apps (investtracker), so deleting
//        removes the Cellar data only and the users row stays.
//   POST {action:'ai_consent', consent: true|false} → {ai_consent}
//   POST {action:'language', language: 'da'|'en'|null} → {language}   (null = follow the phone/browser)
//   POST {action:'delete', password} → {ok}
//        Deletes everything that is this member's own: bottles (and history), notes, ratings, own values,
//        watchlist, places, tastings, friendships and invites, sessions, access tokens, connected AI apps,
//        sign-up requests and mailed links, log rows. Shared catalogue rows (wines, experts, expert scores,
//        estimates) stay but lose the name (created_by / added_by → NULL). A cellar-only users row is deleted
//        too; a shared login keeps its users row. The last active admin can't delete the account.
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/mail_lib.php';
require_once __DIR__ . '/friend_lib.php';   // friends_migrate()
require_once __DIR__ . '/mcp_lib.php';      // mcp_migrate() → also the OAuth tables
require_once __DIR__ . '/value_lib.php';    // value_migrate()
mcp_migrate($pdo);
value_migrate($pdo);

const CELLAR_ONLY_HASH = '!cellar-only';   // same as NO_LOGIN_HASH in account.php

$user = require_user($pdo);
$uid = $user['id'];

function count_of($pdo, $sql, $params) {
    try { $q = $pdo->prepare($sql); $q->execute($params); return (int)$q->fetchColumn(); }
    catch (Throwable $e) { return 0; }
}

function shared_login($pdo, $uid) {
    $q = $pdo->prepare("SELECT password_hash FROM users WHERE id = ?");
    $q->execute([$uid]);
    return $q->fetchColumn() !== CELLAR_ONLY_HASH;
}

function only_admin($pdo, $user) {
    if (!$user['is_admin']) return false;
    return count_of($pdo, "SELECT COUNT(*) FROM cellar_members WHERE is_admin = 1 AND status = 'active' AND user_id <> ?", [$user['id']]) === 0;
}

if (method() === 'GET') {
    out([
        'ai_consent'   => ai_consent_on($pdo, $uid),
        'shared_login' => shared_login($pdo, $uid),
        'only_admin'   => only_admin($pdo, $user),
        'counts' => [
            'bottles'   => count_of($pdo, "SELECT COUNT(*) FROM cellar_bottles WHERE user_id = ?", [$uid]),
            'notes'     => count_of($pdo, "SELECT COUNT(*) FROM cellar_notes WHERE user_id = ?", [$uid]),
            'ratings'   => count_of($pdo, "SELECT COUNT(*) FROM cellar_my_ratings WHERE user_id = ?", [$uid]),
            'watchlist' => count_of($pdo, "SELECT COUNT(*) FROM cellar_watchlist WHERE user_id = ?", [$uid]),
            'friends'   => count_of($pdo, "SELECT COUNT(*) FROM cellar_friends WHERE user_a = ? OR user_b = ?", [$uid, $uid]),
            'apps'      => count_of($pdo, "SELECT COUNT(*) FROM cellar_oauth_grants WHERE user_id = ? AND revoked_at IS NULL", [$uid])
                         + count_of($pdo, "SELECT COUNT(*) FROM cellar_api_tokens WHERE user_id = ? AND grant_id IS NULL AND revoked_at IS NULL", [$uid]),
        ],
    ]);
}
if (method() !== 'POST') fail(405, 'Method not allowed');

$b = body();
switch ($b['action'] ?? '') {

case 'ai_consent':
    $on = !empty($b['consent']);
    $pdo->prepare("UPDATE cellar_members SET ai_consent_at = " . ($on ? 'NOW()' : 'NULL') . " WHERE user_id = ?")->execute([$uid]);
    out(['ai_consent' => $on]);

case 'language':
    $lang = $b['language'] ?? null;
    if ($lang !== null && !in_array($lang, APP_LANGUAGES, true)) fail(400, 'Unknown language');
    $pdo->prepare("UPDATE cellar_members SET language = ? WHERE user_id = ?")->execute([$lang, $uid]);
    out(['language' => $lang]);

case 'delete':
    $pass = $b['password'] ?? '';
    if (!is_string($pass) || $pass === '') fail(400, 'Type your password to confirm.');
    $q = $pdo->prepare("SELECT COALESCE(m.password_hash, u.password_hash) FROM users u JOIN cellar_members m ON m.user_id = u.id WHERE u.id = ?");
    $q->execute([$uid]);
    if (!password_verify($pass, (string)$q->fetchColumn())) { sleep(1); fail(403, 'That password isn’t right.'); }
    if (only_admin($pdo, $user)) fail(409, 'You’re the only admin. Make someone else an admin first, so the app still has one.');

    $email = $user['email'];
    $name = $user['name'];
    $shared = shared_login($pdo, $uid);

    // Each step is [sql, params]. Order: rows that point at others first, the member row last.
    $steps = [
        // shared catalogue: keep, drop the name
        ["UPDATE cellar_wines SET created_by = NULL WHERE created_by = ?", [$uid]],
        ["UPDATE cellar_experts SET created_by = NULL WHERE created_by = ?", [$uid]],
        ["UPDATE cellar_expert_ratings SET added_by = NULL WHERE added_by = ?", [$uid]],
        ["UPDATE cellar_valuations SET added_by = NULL WHERE added_by = ?", [$uid]],
        // own data
        ["DELETE FROM cellar_tastings WHERE user_id = ?", [$uid]],
        ["DELETE FROM cellar_bottles WHERE user_id = ?", [$uid]],
        ["DELETE FROM cellar_locations WHERE user_id = ?", [$uid]],
        ["DELETE FROM cellar_notes WHERE user_id = ?", [$uid]],
        ["DELETE FROM cellar_my_ratings WHERE user_id = ?", [$uid]],
        ["DELETE FROM cellar_my_values WHERE user_id = ?", [$uid]],
        ["DELETE FROM cellar_watchlist WHERE user_id = ?", [$uid]],
        // friends: friendships both ways, invites sent and invites addressed to this email
        ["DELETE FROM cellar_friends WHERE user_a = ? OR user_b = ?", [$uid, $uid]],
        ["DELETE FROM cellar_friend_invites WHERE inviter_id = ? OR email = ?", [$uid, $email]],
        ["UPDATE cellar_friend_invites SET used_by = NULL WHERE used_by = ?", [$uid]],
        // AI assistants: codes, tokens, connections
        ["DELETE FROM cellar_oauth_codes WHERE user_id = ?", [$uid]],
        ["DELETE FROM cellar_api_tokens WHERE user_id = ?", [$uid]],
        ["DELETE FROM cellar_oauth_grants WHERE user_id = ?", [$uid]],
        ["DELETE FROM cellar_oauth_log WHERE user_id = ?", [$uid]],
        // sign-up requests (they hold a password hash) and their mailed links, reset links
        ["DELETE t FROM cellar_tokens t JOIN cellar_signups s ON s.id = t.ref_id AND t.purpose IN ('confirm','approve') WHERE s.email = ? OR s.user_id = ?", [$email, $uid]],
        ["DELETE FROM cellar_signups WHERE email = ? OR user_id = ?", [$email, $uid]],
        ["DELETE FROM cellar_tokens WHERE purpose = 'reset' AND ref_id = ?", [$uid]],
        ["DELETE FROM cellar_scan_log WHERE user_id = ?", [$uid]],
        ["DELETE FROM cellar_feedback WHERE user_id = ?", [$uid]],
        ["DELETE FROM cellar_feature_users WHERE user_id = ?", [$uid]],
        ["DELETE FROM cellar_sessions WHERE user_id = ?", [$uid]],
        ["DELETE FROM cellar_members WHERE user_id = ?", [$uid]],
    ];
    $pdo->beginTransaction();
    try {
        foreach ($steps as [$sql, $params]) $pdo->prepare($sql)->execute($params);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        error_log('account delete failed for user ' . $uid . ': ' . $e->getMessage());
        fail(500, 'Something went wrong and nothing was deleted. Please try again.');
    }

    // A cellar-only login has no other use: remove it. If another app's table still points at it,
    // make it anonymous instead. A shared login (investtracker) stays as it is.
    if (!$shared) {
        try {
            $pdo->prepare("DELETE FROM users WHERE id = ? AND password_hash = ?")->execute([$uid, CELLAR_ONLY_HASH]);
        } catch (Throwable $e) {
            error_log("account delete: users row $uid kept, anonymising: " . $e->getMessage());
            try {
                $pdo->prepare("UPDATE users SET email = ?, name = 'Deleted user' WHERE id = ? AND password_hash = ?")
                    ->execute(["deleted-$uid@invalid", $uid, CELLAR_ONLY_HASH]);
            } catch (Throwable $e2) { error_log("account delete: anonymising $uid failed: " . $e2->getMessage()); }
        }
    }

    if (mail_ready()) {
        try {
            send_mail($email, 'Your Cellar account has been deleted',
                "Hi $name,\n\nYour Cellar account and everything in it (bottles, history, notes, ratings, watchlist, "
                . "friends and connected AI assistants) have been deleted, as you asked.\n\n"
                . ($shared ? "Your login for the other labanos.dk apps is unchanged.\n\n" : '')
                . "If this wasn't you, reply to this mail.\n\nCellar");
            send_mail(CELLAR_ADMIN_EMAIL, "Cellar: $name deleted their account", "$name <$email> deleted their Cellar account.");
        } catch (Throwable $e) { error_log('account delete mail: ' . $e->getMessage()); }
    }
    out(['ok' => true]);
}
fail(400, 'Unknown action');
