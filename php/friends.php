<?php
// Friends: mutual, read-only sharing of cellars (flag 'friends'). What a friend sees is in shared.php.
//
//   GET  friends.php → {friends:[{id,name,since,bottles}], incoming:[{id,from_name,created_at}],
//                       outgoing:[{id,email,created_at,expires_at}], settings:{share_prices,share_ratings}}
//        incoming = mailed invites to my email that I haven't answered (so they show in the app too)
//   POST {action:'invite', email}  → {ok}  Same answer whatever the email is (never reveals who has an
//        account). A member gets "X wants to share cellars" with an accept link; anyone else gets
//        "X invited you to Cellar" with a Request access link + the accept link for when they're in.
//   POST {action:'link'}           → {url, expires_at}  single-use invite link to paste anywhere
//   GET  ?action=invite&t=TOKEN    → {from_name, status: 'open'|'friends'|'self'}  (accept page)
//   POST {action:'accept', token} | {action:'accept', id}   (id = an incoming invite) → {ok, friend}
//   POST {action:'decline', token} | {action:'decline', id} → {ok}
//   POST {action:'cancel', id}     → {ok}   withdraw an invite I sent
//   POST {action:'remove', user_id} → {ok}  end a friendship (both stop seeing each other at once)
//   PUT  {share_prices, share_ratings} → settings   what friends may see besides the bottles
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/mail_lib.php';
require_once __DIR__ . '/friend_lib.php';
$user = require_user($pdo);
$uid  = $user['id'];
require_feature($pdo, $user, 'friends');

const INVITE_DAYS = 30;
const INVITES_PER_DAY = 20;

$b = body();
$action = $_GET['action'] ?? ($b['action'] ?? '');
$gone = fn() => fail(410, 'This invite has expired or has already been used.');

function new_invite($pdo, $uid, $email) {
    $token = bin2hex(random_bytes(24));
    $pdo->prepare("INSERT INTO cellar_friend_invites (token_hash, inviter_id, email, expires_at)
                   VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL " . INVITE_DAYS . " DAY))")
        ->execute([hash('sha256', $token), $uid, $email]);
    return $token;
}

// An open invite (not used, declined or expired) from an active member, by token or — for
// mailed invites — by id when it was sent to my email.
function open_invite($pdo, $user, $token, $id) {
    $sql = "SELECT i.*, u.name AS from_name FROM cellar_friend_invites i
            JOIN users u ON u.id = i.inviter_id
            JOIN cellar_members m ON m.user_id = i.inviter_id AND m.status = 'active'
            WHERE i.used_at IS NULL AND i.declined_at IS NULL AND i.expires_at > NOW() AND ";
    if (is_string($token) && preg_match('/^[a-f0-9]{48}$/', $token)) {
        $s = $pdo->prepare($sql . "i.token_hash = ?");
        $s->execute([hash('sha256', $token)]);
    } elseif ($id) {
        $s = $pdo->prepare($sql . "i.id = ? AND i.email = ?");
        $s->execute([(int)$id, strtolower($user['email'])]);
    } else {
        return null;
    }
    return $s->fetch() ?: null;
}

function settings($pdo, $uid) {
    $s = $pdo->prepare("SELECT share_prices, share_ratings FROM cellar_members WHERE user_id = ?");
    $s->execute([$uid]);
    $r = $s->fetch() ?: ['share_prices' => 0, 'share_ratings' => 0];
    return ['share_prices' => (bool)$r['share_prices'], 'share_ratings' => (bool)$r['share_ratings']];
}

$m = method();

if ($m === 'GET' && $action === 'invite') {
    $inv = open_invite($pdo, $user, $_GET['t'] ?? '', null);
    if (!$inv) $gone();
    $from = (int)$inv['inviter_id'];
    $status = $from === $uid ? 'self' : (are_friends($pdo, $uid, $from) ? 'friends' : 'open');
    out(['from_name' => $inv['from_name'], 'status' => $status]);
}

if ($m === 'GET') {
    $ids = friend_ids($pdo, $uid);
    $friends = [];
    if ($ids) {
        $in = implode(',', array_fill(0, count($ids), '?'));
        $s = $pdo->prepare("SELECT u.id, u.name, f.created_at AS since,
                                   (SELECT COUNT(*) FROM cellar_bottles b WHERE b.user_id = u.id AND b.status = 'in_cellar') AS bottles
                            FROM users u
                            JOIN cellar_friends f ON (f.user_a = u.id AND f.user_b = ?) OR (f.user_b = u.id AND f.user_a = ?)
                            WHERE u.id IN ($in) ORDER BY u.name");
        $s->execute(array_merge([$uid, $uid], $ids));
        $friends = array_map(fn($r) => ['id' => (int)$r['id'], 'name' => $r['name'], 'since' => $r['since'],
                                        'bottles' => (int)$r['bottles']], $s->fetchAll());
    }
    // Mailed to me, not answered, from someone who isn't a friend yet (newest per inviter).
    $s = $pdo->prepare("SELECT MAX(i.id) AS id, u.name AS from_name, MAX(i.created_at) AS created_at
                        FROM cellar_friend_invites i
                        JOIN users u ON u.id = i.inviter_id
                        JOIN cellar_members m ON m.user_id = i.inviter_id AND m.status = 'active'
                        WHERE i.email = ? AND i.inviter_id <> ? AND i.used_at IS NULL AND i.declined_at IS NULL
                          AND i.expires_at > NOW()
                          AND NOT EXISTS (SELECT 1 FROM cellar_friends f
                                          WHERE f.user_a = LEAST(i.inviter_id, ?) AND f.user_b = GREATEST(i.inviter_id, ?))
                        GROUP BY i.inviter_id, u.name ORDER BY created_at DESC");
    $s->execute([strtolower($user['email']), $uid, $uid, $uid]);
    $incoming = array_map(fn($r) => ['id' => (int)$r['id'], 'from_name' => $r['from_name'], 'created_at' => $r['created_at']], $s->fetchAll());
    // Mailed invites I sent that nobody has answered yet (links aren't listed — they're just links).
    $s = $pdo->prepare("SELECT id, email, created_at, expires_at FROM cellar_friend_invites
                        WHERE inviter_id = ? AND email IS NOT NULL AND used_at IS NULL AND declined_at IS NULL
                          AND expires_at > NOW() ORDER BY created_at DESC");
    $s->execute([$uid]);
    $outgoing = array_map(fn($r) => ['id' => (int)$r['id'], 'email' => $r['email'], 'created_at' => $r['created_at'],
                                     'expires_at' => $r['expires_at']], $s->fetchAll());
    out(['friends' => $friends, 'incoming' => $incoming, 'outgoing' => $outgoing, 'settings' => settings($pdo, $uid)]);
}

if ($m === 'PUT') {
    $set = [];
    foreach (['share_prices', 'share_ratings'] as $k) if (array_key_exists($k, $b)) $set[$k] = $b[$k] ? 1 : 0;
    if (!$set) fail(400, 'nothing to update');
    $sql = implode(', ', array_map(fn($k) => "`$k` = ?", array_keys($set)));
    $pdo->prepare("UPDATE cellar_members SET $sql WHERE user_id = ?")->execute(array_merge(array_values($set), [$uid]));
    out(settings($pdo, $uid));
}

if ($m !== 'POST') fail(405, 'Method not allowed');

switch ($action) {

case 'invite':
    if (!mail_ready()) fail(503, 'Mail isn’t set up on the server — use an invite link instead.');
    $email = strtolower(trim((string)($b['email'] ?? '')));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 200) fail(400, 'Please enter a valid email address.');
    if ($email === strtolower($user['email'])) fail(400, 'That’s your own email.');
    $q = $pdo->prepare("SELECT COUNT(*) FROM cellar_friend_invites WHERE inviter_id = ? AND created_at > NOW() - INTERVAL 1 DAY");
    $q->execute([$uid]);
    if ((int)$q->fetchColumn() >= INVITES_PER_DAY) fail(429, 'That’s a lot of invites for one day — please try again tomorrow.');

    // Already invited in the last day and not answered: don't mail again.
    $q = $pdo->prepare("SELECT 1 FROM cellar_friend_invites WHERE inviter_id = ? AND email = ? AND used_at IS NULL
                        AND declined_at IS NULL AND created_at > NOW() - INTERVAL 1 DAY");
    $q->execute([$uid, $email]);
    if ($q->fetchColumn()) out(['ok' => true]);

    $q = $pdo->prepare("SELECT u.id, u.name FROM users u JOIN cellar_members m ON m.user_id = u.id AND m.status = 'active'
                        WHERE u.email = ?");
    $q->execute([$email]);
    $member = $q->fetch();
    if ($member && are_friends($pdo, $uid, (int)$member['id'])) out(['ok' => true]);

    $token = new_invite($pdo, $uid, $email);
    $me = $user['name'];
    try {
        if ($member) {
            send_mail($email, "$me wants to share cellars with you",
                "Hi {$member['name']},\n\n$me wants to connect with you in Cellar, so you can see each other's "
                . "bottles — handy for picking wine for an evening together. Neither of you can change the other's cellar.\n\n"
                . "Accept or decline here:\n" . app_link('friend', $token) . "\n\n"
                . "You'll also find the request under More → Friends. The link works for " . INVITE_DAYS . " days.\n");
        } else {
            send_mail($email, "$me invited you to Cellar",
                "Hi,\n\n$me uses Cellar, a small app for keeping track of a wine and whisky cellar, and would like to "
                . "share cellars with you.\n\n1. Ask for access here (it's a small private test, so Peter lets people in by hand):\n"
                . app_link('signup') . "\n\n2. Once you're in, open this link to connect with $me:\n" . app_link('friend', $token) . "\n\n"
                . "(It will also be waiting for you under More → Friends.) The invite works for " . INVITE_DAYS . " days.\n\n"
                . "If you don't know $me, just ignore this mail.\n", $user['email']);
        }
    } catch (Throwable $e) {
        error_log('friend invite mail: ' . $e->getMessage());
        $pdo->prepare("DELETE FROM cellar_friend_invites WHERE token_hash = ?")->execute([hash('sha256', $token)]);
        fail(502, 'We couldn’t send the mail. Please try again later, or use an invite link.');
    }
    out(['ok' => true]);

case 'link':
    $q = $pdo->prepare("SELECT COUNT(*) FROM cellar_friend_invites WHERE inviter_id = ? AND created_at > NOW() - INTERVAL 1 DAY");
    $q->execute([$uid]);
    if ((int)$q->fetchColumn() >= INVITES_PER_DAY) fail(429, 'That’s a lot of invites for one day — please try again tomorrow.');
    $token = new_invite($pdo, $uid, null);
    $s = $pdo->prepare("SELECT expires_at FROM cellar_friend_invites WHERE token_hash = ?");
    $s->execute([hash('sha256', $token)]);
    out(['url' => app_link('friend', $token), 'expires_at' => $s->fetchColumn()]);

case 'accept':
case 'decline':
    $inv = open_invite($pdo, $user, $b['token'] ?? null, $b['id'] ?? null);
    if (!$inv) $gone();
    $from = (int)$inv['inviter_id'];
    if ($from === $uid) fail(400, 'That’s your own invite — send it to a friend.');
    if ($action === 'decline') {
        $pdo->prepare("UPDATE cellar_friend_invites SET declined_at = NOW(), used_by = ? WHERE id = ?")->execute([$uid, $inv['id']]);
        out(['ok' => true]);
    }
    add_friendship($pdo, $uid, $from);
    $pdo->prepare("UPDATE cellar_friend_invites SET used_at = NOW(), used_by = ? WHERE id = ?")->execute([$uid, $inv['id']]);
    // Other open mailed invites between the two of us are answered now too.
    $pdo->prepare("UPDATE cellar_friend_invites SET used_at = NOW(), used_by = ?
                   WHERE used_at IS NULL AND declined_at IS NULL
                     AND ((inviter_id = ? AND email = ?) OR (inviter_id = ? AND email = (SELECT email FROM users WHERE id = ?)))")
        ->execute([$uid, $from, strtolower($user['email']), $uid, $from]);
    out(['ok' => true, 'friend' => ['id' => $from, 'name' => $inv['from_name']]]);

case 'cancel':
    $s = $pdo->prepare("DELETE FROM cellar_friend_invites WHERE id = ? AND inviter_id = ? AND used_at IS NULL");
    $s->execute([(int)($b['id'] ?? 0), $uid]);
    out(['ok' => true]);

case 'remove':
    $other = (int)($b['user_id'] ?? 0);
    $pdo->prepare("DELETE FROM cellar_friends WHERE user_a = ? AND user_b = ?")->execute([min($uid, $other), max($uid, $other)]);
    out(['ok' => true]);
}

fail(400, 'Unknown action');
