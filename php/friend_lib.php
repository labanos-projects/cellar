<?php
// Friendships (mutual, one row per pair with user_a < user_b) — shared by friends.php and shared.php.
// The friends tables are created here (not in db_migrate.php) so only these two endpoints pay for it.

friends_migrate($pdo);

function friends_migrate($pdo) {
    // A friendship is mutual: one row per pair, always stored with user_a < user_b.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_friends (
        user_a      INT NOT NULL,
        user_b      INT NOT NULL,
        created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_a, user_b),
        KEY idx_friend_b (user_b),
        CONSTRAINT fk_friend_a FOREIGN KEY (user_a) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT fk_friend_b FOREIGN KEY (user_b) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // Friend invites. email set = sent by mail (also shows in the invitee's app once they're a member);
    // email NULL = an invite link to paste anywhere. Single use. Only a SHA-256 of the token is stored.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_friend_invites (
        id           INT AUTO_INCREMENT PRIMARY KEY,
        token_hash   CHAR(64) NOT NULL,
        inviter_id   INT NOT NULL,
        email        VARCHAR(200) NULL,
        created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at   DATETIME NOT NULL,
        used_at      DATETIME NULL,
        used_by      INT NULL,
        declined_at  DATETIME NULL,
        UNIQUE KEY uniq_invite_token (token_hash),
        KEY idx_invite_email (email),
        KEY idx_invite_inviter (inviter_id, created_at),
        CONSTRAINT fk_invite_inviter FOREIGN KEY (inviter_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // What friends may see besides the bottles themselves (both off by default).
    add_column_if_missing($pdo, 'cellar_members', 'share_prices', 'TINYINT(1) NOT NULL DEFAULT 0');
    add_column_if_missing($pdo, 'cellar_members', 'share_ratings', 'TINYINT(1) NOT NULL DEFAULT 0');
}

// Ids of my friends who are still active members.
function friend_ids($pdo, $uid) {
    $s = $pdo->prepare("SELECT CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END AS fid
                        FROM cellar_friends f
                        JOIN cellar_members m ON m.user_id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
                                              AND m.status = 'active'
                        WHERE f.user_a = ? OR f.user_b = ?");
    $s->execute([$uid, $uid, $uid, $uid]);
    return array_map('intval', $s->fetchAll(PDO::FETCH_COLUMN));
}

function are_friends($pdo, $a, $b) {
    $s = $pdo->prepare("SELECT 1 FROM cellar_friends WHERE user_a = ? AND user_b = ?");
    $s->execute([min($a, $b), max($a, $b)]);
    return (bool)$s->fetchColumn();
}

function add_friendship($pdo, $a, $b) {
    $pdo->prepare("INSERT IGNORE INTO cellar_friends (user_a, user_b) VALUES (?, ?)")->execute([min($a, $b), max($a, $b)]);
}
