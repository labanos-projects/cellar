<?php
// Schema migrations — idempotent, safe to call on every request.
//
// All tables are prefixed `cellar_` because the labanos.dk MySQL schema is
// shared with investtracker, fitness_buddy and di.
//
// Model in one breath:
//   catalogue (shared by all users)  producers → wines → vintages (+ grapes, market prices)
//   user data (owned by users.id)    locations, bottles (one row per physical bottle), tastings, watchlist
//   auth                             cellar_sessions → shared `users` table

function run_migrations($pdo) {

    // The shared login table. On one.com it belongs to investtracker and already exists (this is a no-op there);
    // a fresh database (Cloud Run staging/prod) gets the columns Cellar uses.
    $pdo->exec("CREATE TABLE IF NOT EXISTS users (
        id             INT AUTO_INCREMENT PRIMARY KEY,
        name           VARCHAR(100) NOT NULL,
        email          VARCHAR(190) NOT NULL UNIQUE,
        password_hash  VARCHAR(255) NOT NULL,
        api_token      VARCHAR(64) NULL,
        created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // ── Auth ───────────────────────────────────────────────────────────────────────────
    // Logins use the shared `users` table (same email/password as investtracker),
    // but sessions live here so logging into the cellar doesn't rotate
    // users.api_token and log you out of investtracker. Only a SHA-256 of the
    // bearer token is stored.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_sessions (
        token_hash  CHAR(64) PRIMARY KEY,
        user_id     INT NOT NULL,
        created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at  DATETIME NOT NULL,
        KEY idx_cs_user (user_id),
        CONSTRAINT fk_cs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // ── Catalogue (shared metadata) ─────────────────────────────────────────────
    // Winery / château / distillery.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_producers (
        id          INT AUTO_INCREMENT PRIMARY KEY,
        name        VARCHAR(200) NOT NULL,
        country     VARCHAR(100) NULL,
        region      VARCHAR(100) NULL,
        website     VARCHAR(300) NULL,
        notes       TEXT NULL,
        created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_producer (name, country)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_grapes (
        id     INT AUTO_INCREMENT PRIMARY KEY,
        name   VARCHAR(100) NOT NULL,
        color  ENUM('red','white','other') NOT NULL DEFAULT 'other',
        UNIQUE KEY uniq_grape (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // A label independent of vintage, e.g. "Château Margaux — Grand Vin" or
    // "Lagavulin 16 Year Old". kind='spirit' is there so whisky fits later
    // without a new table.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_wines (
        id              INT AUTO_INCREMENT PRIMARY KEY,
        producer_id     INT NOT NULL,
        name            VARCHAR(200) NOT NULL COMMENT 'cuvée / bottling name',
        kind            ENUM('wine','spirit') NOT NULL DEFAULT 'wine',
        style           ENUM('red','white','rose','orange','sparkling','dessert','fortified','whisky','other') NOT NULL DEFAULT 'red',
        country         VARCHAR(100) NULL,
        region          VARCHAR(100) NULL COMMENT 'e.g. Bordeaux, Piemonte, Islay',
        subregion       VARCHAR(100) NULL COMMENT 'e.g. Médoc, Langhe',
        appellation     VARCHAR(150) NULL COMMENT 'e.g. Margaux AOC, Barolo DOCG',
        classification  VARCHAR(100) NULL COMMENT 'e.g. 1er Grand Cru Classé, Riserva',
        lwin7           CHAR(7) NULL COMMENT 'Liv-ex LWIN wine id — stable key for external data',
        external_ids    JSON NULL COMMENT 'other source ids, e.g. {\"vivino\": 123}',
        notes           TEXT NULL,
        created_by      INT NULL,
        created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_wine (producer_id, name),
        UNIQUE KEY uniq_wine_lwin (lwin7),
        KEY idx_wine_region (country, region),
        CONSTRAINT fk_wine_producer FOREIGN KEY (producer_id) REFERENCES cellar_producers(id),
        CONSTRAINT fk_wine_creator  FOREIGN KEY (created_by)  REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_wine_grapes (
        wine_id   INT NOT NULL,
        grape_id  INT NOT NULL,
        percent   TINYINT UNSIGNED NULL,
        PRIMARY KEY (wine_id, grape_id),
        CONSTRAINT fk_wg_wine  FOREIGN KEY (wine_id)  REFERENCES cellar_wines(id)  ON DELETE CASCADE,
        CONSTRAINT fk_wg_grape FOREIGN KEY (grape_id) REFERENCES cellar_grapes(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // One row per wine per year. vintage = 0 means non-vintage (NV) — kept
    // NOT NULL so the unique key works. Drinking window = aging potential.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_vintages (
        id               INT AUTO_INCREMENT PRIMARY KEY,
        wine_id          INT NOT NULL,
        vintage          SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '0 = NV',
        alcohol_pct      DECIMAL(4,1) NULL,
        drink_from       SMALLINT UNSIGNED NULL,
        drink_until      SMALLINT UNSIGNED NULL,
        peak_from        SMALLINT UNSIGNED NULL,
        peak_until       SMALLINT UNSIGNED NULL,
        window_source    VARCHAR(100) NULL COMMENT 'where the drinking window came from (manual, critic, …)',
        lwin11           CHAR(11) NULL COMMENT 'LWIN7 + vintage',
        label_image_url  VARCHAR(500) NULL,
        notes            TEXT NULL,
        created_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_vintage (wine_id, vintage),
        UNIQUE KEY uniq_vintage_lwin (lwin11),
        CONSTRAINT fk_vintage_wine FOREIGN KEY (wine_id) REFERENCES cellar_wines(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // Price development: observed market prices per vintage and bottle size,
    // one row per source per day. Filled by importers later.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_market_prices (
        id           INT AUTO_INCREMENT PRIMARY KEY,
        vintage_id   INT NOT NULL,
        size_ml      SMALLINT UNSIGNED NOT NULL DEFAULT 750,
        source       VARCHAR(50) NOT NULL,
        price        DECIMAL(10,2) NOT NULL,
        currency     CHAR(3) NOT NULL,
        observed_on  DATE NOT NULL,
        url          VARCHAR(500) NULL,
        UNIQUE KEY uniq_price (vintage_id, size_ml, source, observed_on),
        CONSTRAINT fk_price_vintage FOREIGN KEY (vintage_id) REFERENCES cellar_vintages(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // ── User data ────────────────────────────────────────────────────────────────────────────
    // Where bottles are kept: "Vinkøleskab", "Kælder – reol A", "Lager hos X".
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_locations (
        id           INT AUTO_INCREMENT PRIMARY KEY,
        user_id      INT NOT NULL,
        name         VARCHAR(100) NOT NULL,
        description  VARCHAR(500) NULL,
        sort_order   INT NOT NULL DEFAULT 0,
        UNIQUE KEY uniq_location (user_id, name),
        CONSTRAINT fk_loc_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // One row per physical bottle. Removing a bottle changes status (never
    // deletes), so consumption history and cost basis are kept.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_bottles (
        id                 INT AUTO_INCREMENT PRIMARY KEY,
        user_id            INT NOT NULL,
        vintage_id         INT NOT NULL,
        size_ml            SMALLINT UNSIGNED NOT NULL DEFAULT 750,
        location_id        INT NULL,
        position           VARCHAR(50) NULL COMMENT 'rack / bin / slot within the location',
        status             ENUM('in_cellar','consumed','gifted','sold','lost') NOT NULL DEFAULT 'in_cellar',
        purchase_date      DATE NULL,
        purchase_price     DECIMAL(10,2) NULL COMMENT 'per bottle',
        purchase_currency  CHAR(3) NOT NULL DEFAULT 'DKK',
        vendor             VARCHAR(150) NULL,
        photo_url          VARCHAR(500) NULL,
        notes              VARCHAR(1000) NULL,
        added_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        removed_at         DATETIME NULL,
        removal_note       VARCHAR(500) NULL,
        KEY idx_bottle_user_status (user_id, status),
        KEY idx_bottle_vintage (vintage_id),
        CONSTRAINT fk_bottle_user     FOREIGN KEY (user_id)     REFERENCES users(id)            ON DELETE CASCADE,
        CONSTRAINT fk_bottle_vintage  FOREIGN KEY (vintage_id)  REFERENCES cellar_vintages(id),
        CONSTRAINT fk_bottle_location FOREIGN KEY (location_id) REFERENCES cellar_locations(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // Personal tasting notes. bottle_id is optional (you can note a wine you
    // drank at a restaurant). rating on a 100-point scale.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_tastings (
        id          INT AUTO_INCREMENT PRIMARY KEY,
        user_id     INT NOT NULL,
        vintage_id  INT NOT NULL,
        bottle_id   INT NULL,
        tasted_on   DATE NOT NULL,
        rating      DECIMAL(4,1) NULL,
        notes       TEXT NULL,
        created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_tasting_user_vintage (user_id, vintage_id),
        CONSTRAINT fk_tasting_user    FOREIGN KEY (user_id)    REFERENCES users(id)           ON DELETE CASCADE,
        CONSTRAINT fk_tasting_vintage FOREIGN KEY (vintage_id) REFERENCES cellar_vintages(id),
        CONSTRAINT fk_tasting_bottle  FOREIGN KEY (bottle_id)  REFERENCES cellar_bottles(id)  ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // Wines you follow in shops, owned or not. vintage_id NULL = any vintage of the wine.
    // target_price is per bottle in DKK. flags = what the last manual check noticed
    // (price drop, new shop / back in stock, new vintage); the target flag is worked out live.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_watchlist (
        id                   INT AUTO_INCREMENT PRIMARY KEY,
        user_id              INT NOT NULL,
        wine_id              INT NOT NULL,
        vintage_id           INT NULL COMMENT 'NULL = any vintage',
        size_ml              SMALLINT UNSIGNED NOT NULL DEFAULT 750,
        target_price         DECIMAL(10,2) NULL COMMENT 'per bottle, DKK',
        note                 VARCHAR(500) NULL,
        last_checked_at      DATETIME NULL,
        last_offer_count     SMALLINT UNSIGNED NULL,
        latest_vintage_seen  SMALLINT UNSIGNED NULL COMMENT 'any-vintage entries: newest vintage found in shops',
        flags                JSON NULL,
        created_at           TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_watch_user (user_id),
        CONSTRAINT fk_watch_user    FOREIGN KEY (user_id)    REFERENCES users(id)           ON DELETE CASCADE,
        CONSTRAINT fk_watch_wine    FOREIGN KEY (wine_id)    REFERENCES cellar_wines(id)    ON DELETE CASCADE,
        CONSTRAINT fk_watch_vintage FOREIGN KEY (vintage_id) REFERENCES cellar_vintages(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // ── Access (sign-up, approval, password reset) ───────────────────────────
    // Who may use the cellar. A `users` row alone is not enough: the shared table
    // also serves investtracker. People who sign up here get a `users` row with an
    // unusable password_hash (so it opens nothing else) and their real password in
    // cellar_members.password_hash. NULL there = use users.password_hash (accounts
    // that existed before sign-up, e.g. Peter's).
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_members (
        user_id        INT PRIMARY KEY,
        status         ENUM('active','disabled') NOT NULL DEFAULT 'active',
        is_admin       TINYINT(1) NOT NULL DEFAULT 0,
        password_hash  VARCHAR(255) NULL COMMENT 'cellar-only password; NULL = users.password_hash',
        created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_member_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // Access requests from the login screen. Kept after the decision as a log.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_signups (
        id             INT AUTO_INCREMENT PRIMARY KEY,
        name           VARCHAR(100) NOT NULL,
        email          VARCHAR(200) NOT NULL,
        password_hash  VARCHAR(255) NOT NULL,
        note           VARCHAR(500) NULL,
        status         ENUM('unconfirmed','pending','approved','rejected') NOT NULL DEFAULT 'unconfirmed',
        ip             VARCHAR(45) NULL,
        user_id        INT NULL COMMENT 'set on approval',
        created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        confirmed_at   DATETIME NULL,
        decided_at     DATETIME NULL,
        KEY idx_signup_email (email),
        KEY idx_signup_ip (ip, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // One-time links sent by mail. Only a SHA-256 of the token is stored.
    //   confirm → ref_id = cellar_signups.id (24 h)   approve → cellar_signups.id (14 days)
    //   reset   → ref_id = users.id (1 h)
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_tokens (
        token_hash  CHAR(64) PRIMARY KEY,
        purpose     ENUM('confirm','approve','reset') NOT NULL,
        ref_id      INT NOT NULL,
        created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        expires_at  DATETIME NOT NULL,
        used_at     DATETIME NULL,
        KEY idx_token_ref (purpose, ref_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // First run only: everyone who already uses the cellar keeps access, and the
    // owner's account becomes admin. Never runs again once a member exists.
    if ((int)$pdo->query("SELECT COUNT(*) FROM cellar_members")->fetchColumn() === 0) {
        $pdo->exec("INSERT IGNORE INTO cellar_members (user_id, status)
                    SELECT user_id, 'active' FROM cellar_sessions
                    UNION SELECT user_id, 'active' FROM cellar_bottles
                    UNION SELECT user_id, 'active' FROM cellar_watchlist");
        $pdo->prepare("INSERT INTO cellar_members (user_id, status, is_admin)
                       SELECT id, 'active', 1 FROM users WHERE email = ?
                       ON DUPLICATE KEY UPDATE is_admin = 1")->execute([CELLAR_ADMIN_EMAIL]);
    }

    // Feature flags (see feature_lib.php). The flag list lives in code (FEATURES);
    // a row here only exists once a flag has been switched from its default (off).
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_features (
        feature_key      VARCHAR(50) PRIMARY KEY,
        rollout          ENUM('off','admins','everyone') NOT NULL DEFAULT 'off',
        min_app_version  VARCHAR(20) NULL COMMENT 'NULL = any app version',
        updated_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // Per-user override: wins over the rollout (enabled 1 = on, 0 = off for this user).
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_feature_users (
        feature_key  VARCHAR(50) NOT NULL,
        user_id      INT NOT NULL,
        enabled      TINYINT(1) NOT NULL,
        updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (feature_key, user_id),
        CONSTRAINT fk_featureuser_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // Personal notes: one per user per vintage (wine + year / whisky bottling). Private to that user,
    // kept when the bottles are gone. An empty note is deleted rather than stored.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_notes (
        user_id     INT NOT NULL,
        vintage_id  INT NOT NULL,
        note        TEXT NOT NULL,
        updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, vintage_id),
        CONSTRAINT fk_note_user    FOREIGN KEY (user_id)    REFERENCES users(id)           ON DELETE CASCADE,
        CONSTRAINT fk_note_vintage FOREIGN KEY (vintage_id) REFERENCES cellar_vintages(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // Ratings. Experts (critics) are shared: for = wine | whisky | both, scale = 100 or 20 points.
    // Anyone can add one when it isn't there yet.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_experts (
        id           INT AUTO_INCREMENT PRIMARY KEY,
        name         VARCHAR(120) NOT NULL,
        applies_to   ENUM('wine','whisky','both') NOT NULL DEFAULT 'both',
        scale        TINYINT UNSIGNED NOT NULL DEFAULT 100 COMMENT '100 or 20 points',
        publication  VARCHAR(150) NULL COMMENT 'e.g. Whiskyfun.com, Wine Advocate, Vinous',
        created_by   INT NULL,
        created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_expert (name),
        CONSTRAINT fk_expert_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // An expert's score for one vintage / whisky bottling — shared like the catalogue, typed in by users.
    // One per expert per vintage. score on the expert's scale; score_text as written ("84-87", "17.5+").
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_expert_ratings (
        id          INT AUTO_INCREMENT PRIMARY KEY,
        vintage_id  INT NOT NULL,
        expert_id   INT NOT NULL,
        score       DECIMAL(4,1) NOT NULL,
        score_text  VARCHAR(30) NULL,
        note        VARCHAR(500) NULL COMMENT 'source: issue, date, which batch …',
        added_by    INT NULL,
        updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_expert_rating (vintage_id, expert_id),
        CONSTRAINT fk_er_vintage FOREIGN KEY (vintage_id) REFERENCES cellar_vintages(id) ON DELETE CASCADE,
        CONSTRAINT fk_er_expert  FOREIGN KEY (expert_id)  REFERENCES cellar_experts(id),
        CONSTRAINT fk_er_user    FOREIGN KEY (added_by)   REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // Your own rating (100 points), private to you, one per vintage / bottling.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_my_ratings (
        user_id     INT NOT NULL,
        vintage_id  INT NOT NULL,
        rating      DECIMAL(4,1) NOT NULL,
        updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, vintage_id),
        CONSTRAINT fk_myr_user    FOREIGN KEY (user_id)    REFERENCES users(id)           ON DELETE CASCADE,
        CONSTRAINT fk_myr_vintage FOREIGN KEY (vintage_id) REFERENCES cellar_vintages(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // Feedback sent from the app (feedback.php): the text and device details; the screenshot is only mailed.
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_feedback (
        id              INT AUTO_INCREMENT PRIMARY KEY,
        user_id         INT NULL,
        created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        message         TEXT NOT NULL,
        context         TEXT NULL COMMENT 'JSON: app version, build, OS, device …',
        has_screenshot  TINYINT(1) NOT NULL DEFAULT 0,
        app_version     VARCHAR(20) NULL,
        platform        VARCHAR(10) NULL,
        KEY idx_fb_user (user_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // One row per scan.php request (photo or typed/spoken look-up): where the time went, Gemini status codes,
    // retries and tokens, and how it ended. For "how is scanning doing" — no Gemini calls of its own.
    // A saved bottle can be traced back through photo_url (= cellar_bottles.photo_url / label_image_url).
    $pdo->exec("CREATE TABLE IF NOT EXISTS cellar_scan_log (
        id              INT AUTO_INCREMENT PRIMARY KEY,
        user_id         INT NULL,
        created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        source          ENUM('photo','text') NOT NULL,
        mode            VARCHAR(10) NULL COMMENT 'wine | spirit | both (fields asked for)',
        thinking        VARCHAR(10) NULL,
        model           VARCHAR(60) NULL,
        app_version     VARCHAR(20) NULL,
        http_status     SMALLINT NOT NULL,
        ok              TINYINT(1) NOT NULL,
        error           VARCHAR(500) NULL,
        total_ms        INT NULL,
        photo_ms        INT NULL,
        gemini_ms       INT NULL,
        match_ms        INT NULL,
        gemini_calls    TINYINT UNSIGNED NULL,
        gemini_call_ms  INT NULL COMMENT 'time inside Gemini HTTP calls (excl. retry waits)',
        gemini_codes    VARCHAR(60) NULL COMMENT 'HTTP code per call, comma separated',
        retry_wait_ms   INT NULL,
        input_tokens    INT NULL,
        output_tokens   INT NULL,
        thoughts_tokens INT NULL,
        image_bytes     INT NULL,
        kind            VARCHAR(10) NULL COMMENT 'what the label turned out to be',
        confidence      VARCHAR(10) NULL,
        match_count     TINYINT UNSIGNED NULL,
        best_score      TINYINT UNSIGNED NULL,
        photo_url       VARCHAR(500) NULL,
        query           VARCHAR(500) NULL,
        KEY idx_scan_created (created_at),
        KEY idx_scan_user (user_id, created_at),
        CONSTRAINT fk_scan_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    // ── Later changes (guarded, idempotent) ───────────────────────────────
    // Where a linked label picture came from (shop or producer page). NULL = your own photo.
    add_column_if_missing($pdo, 'cellar_vintages', 'label_image_credit', 'VARCHAR(500) NULL AFTER label_image_url');

    // Whisky (kind='spirit'). cellar_wines = the expression (distillery = producer), cellar_vintages = one
    // release/bottling of it: vintage = distilled year (0 = unknown), plus bottled year, age, ABV, cask …
    // Several releases can share a distilled year (e.g. 22 yo and 23 yo from 1994), so release_key
    // (built from bottled year, age, ABV and cask no. — see release_key()) is part of the unique key.
    // Wines keep release_key = '' and behave exactly as before.
    add_column_if_missing($pdo, 'cellar_wines', 'spirit_type', "VARCHAR(40) NULL COMMENT 'single malt, blended malt, blend, grain, rye, single pot still …' AFTER style");
    add_column_if_missing($pdo, 'cellar_wines', 'bottler', "VARCHAR(150) NULL COMMENT 'independent bottler; NULL = the distillery itself' AFTER spirit_type");
    add_column_if_missing($pdo, 'cellar_vintages', 'bottled_year', 'SMALLINT UNSIGNED NULL AFTER vintage');
    add_column_if_missing($pdo, 'cellar_vintages', 'age_years', 'DECIMAL(4,1) NULL AFTER bottled_year');
    add_column_if_missing($pdo, 'cellar_vintages', 'cask', 'VARCHAR(300) NULL AFTER alcohol_pct');
    add_column_if_missing($pdo, 'cellar_vintages', 'cask_no', 'VARCHAR(100) NULL AFTER cask');
    add_column_if_missing($pdo, 'cellar_vintages', 'edition', "VARCHAR(300) NULL COMMENT 'series / edition, e.g. Springbank Society, Cask Strength' AFTER cask_no");
    add_column_if_missing($pdo, 'cellar_vintages', 'release_key', "VARCHAR(120) NOT NULL DEFAULT '' AFTER edition");
    widen_unique_if_needed($pdo, 'cellar_vintages', 'uniq_vintage', ['wine_id', 'vintage', 'release_key']);

    // When the member said yes to sending label photos, voice recordings and look-ups to Google Gemini
    // (Apple guideline 5.1.2(i): ask before sharing personal data with a third-party AI). NULL = not (yet).
    add_column_if_missing($pdo, 'cellar_members', 'ai_consent_at', 'DATETIME NULL');

    // App language chosen by the member ('da', 'en'). NULL = follow the phone/browser (English if not supported).
    add_column_if_missing($pdo, 'cellar_members', 'language', 'VARCHAR(5) NULL');
}

// Replace a unique key with a wider one, once (when its column list differs). One ALTER, so the
// foreign key on the first column always has an index. Never takes the app down if it fails.
function widen_unique_if_needed($pdo, $table, $index, $columns) {
    try {
        $q = $pdo->prepare("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS
                            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?");
        $q->execute([$table, $index]);
        $have = (string)$q->fetchColumn();
        if ($have === implode(',', $columns)) return;
        $cols = '`' . implode('`,`', $columns) . '`';
        $pdo->exec("ALTER TABLE `$table` " . ($have !== '' ? "DROP INDEX `$index`, " : '') . "ADD UNIQUE KEY `$index` ($cols)");
    } catch (Throwable $e) {
        error_log("migration $table.$index: " . $e->getMessage());
    }
}

// ALTER only when the column isn't there yet; never take the app down if it fails.
function add_column_if_missing($pdo, $table, $column, $definition) {
    try {
        $q = $pdo->prepare("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?");
        $q->execute([$table, $column]);
        if ((int)$q->fetchColumn() === 0) $pdo->exec("ALTER TABLE `$table` ADD COLUMN `$column` $definition");
    } catch (Throwable $e) {
        error_log("migration $table.$column: " . $e->getMessage());
    }
}
