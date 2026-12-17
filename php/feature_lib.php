<?php
// Feature flags: ship code dark, then switch it on for yourself, a few testers or everyone.
//
//   FEATURES (below)       the flags that exist — add one here before using it.
//   cellar_features        rollout per flag: off (default) | admins | everyone,
//                          plus an optional min_app_version (older apps never get it).
//   cellar_feature_users   per-user override (on/off) that wins over the rollout.
//
// In PHP:  if (feature_on($pdo, $user, 'whisky')) { … }   or   require_feature($pdo, $user, 'whisky');
// In the app: has('whisky') from src/features.js (the list comes from auth.php).
// Switch flags in the app under More → Features (admins), or with features.php.
// Retiring a flag: move its key from FEATURES to RETIRED_FEATURES — it is then on for everyone, gone from the
// admin screen, and the code's checks for it can be removed whenever that code is touched (leftover rows for
// retired or unknown keys are ignored).

const FEATURES = [
    'whisky' => 'Whisky: spirit-specific fields (distillery, age, cask, ABV …) and whisky in the cellar',
    'mcp' => 'AI assistants: connect Claude, ChatGPT or another assistant to your cellar (MCP), with access tokens under More',
    'language' => 'Language: Danish app text and a language setting under More (default = the phone/browser language)',
];

// Retired 2026-12-09: on for everyone. Some code still asks for them (has('friends'), require_feature(…, 'value') …);
// those checks are now always true and can go when the code around them is next changed.
const RETIRED_FEATURES = ['region_maps', 'friends', 'value'];

// The app sends its version (package.json) as X-App-Version. NULL when missing or odd.
function app_version() {
    $v = trim($_SERVER['HTTP_X_APP_VERSION'] ?? '');
    return preg_match('/^\d+(\.\d+){0,3}$/', $v) ? $v : null;
}

// Rollout + overrides for every flag in FEATURES (cached per request; $fresh re-reads).
function feature_state($pdo, $fresh = false) {
    static $state = null;
    if ($state !== null && !$fresh) return $state;
    $state = [];
    foreach (FEATURES as $key => $desc) {
        $state[$key] = ['key' => $key, 'description' => $desc, 'rollout' => 'off',
                        'min_app_version' => null, 'users' => []];
    }
    foreach ($pdo->query("SELECT feature_key, rollout, min_app_version FROM cellar_features") as $r) {
        if (!isset($state[$r['feature_key']])) continue;
        $state[$r['feature_key']]['rollout'] = $r['rollout'];
        $state[$r['feature_key']]['min_app_version'] = $r['min_app_version'];
    }
    foreach ($pdo->query("SELECT feature_key, user_id, enabled FROM cellar_feature_users") as $r) {
        if (!isset($state[$r['feature_key']])) continue;
        $state[$r['feature_key']]['users'][(int)$r['user_id']] = (bool)$r['enabled'];
    }
    return $state;
}

// Is this flag on for this user (and this app version)?
//   1. the app must be at least min_app_version (an override doesn't skip this —
//      an old app can't show what it doesn't have)
//   2. a per-user override decides if there is one
//   3. otherwise the rollout: off / admins / everyone
function feature_on($pdo, $user, $key) {
    if (in_array($key, RETIRED_FEATURES, true)) return true;
    $all = feature_state($pdo);
    if (!isset($all[$key])) { error_log("feature_on: unknown flag '$key'"); return false; }
    $f = $all[$key];
    if ($f['min_app_version'] !== null) {
        $v = app_version();
        if ($v === null || version_compare($v, $f['min_app_version'], '<')) return false;
    }
    $uid = (int)$user['id'];
    if (array_key_exists($uid, $f['users'])) return $f['users'][$uid];
    if ($f['rollout'] === 'everyone') return true;
    if ($f['rollout'] === 'admins') return !empty($user['is_admin']);
    return false;
}

// Keys of every flag that is on for this user — what auth.php hands the app.
function features_for($pdo, $user) {
    return array_merge(array_values(array_filter(array_keys(FEATURES), fn($k) => feature_on($pdo, $user, $k))), RETIRED_FEATURES);
}

// For endpoints (or parts of them) that only exist behind a flag.
function require_feature($pdo, $user, $key) {
    if (!feature_on($pdo, $user, $key)) fail(404, 'Not available');
}
