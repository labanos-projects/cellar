<?php
// Feature flags admin (admins only). See feature_lib.php.
//   GET  features.php                      → {features:[{key,description,rollout,min_app_version,
//                                                       users:{user_id: bool}}], members:[{id,name,email,is_admin,status}]}
//   PUT  features.php?key=K {rollout?, min_app_version?}   rollout: off|admins|everyone;
//                                                           min_app_version: "1.2" or null/"" for any
//   POST features.php {key, user_id, enabled}   enabled true/false = override, null = back to the rollout
// Every change answers with the same body as GET.
require_once __DIR__ . '/lib.php';

$user = require_user($pdo);
if (!$user['is_admin']) fail(403, 'Admins only');

// Health check for the Gemini key and model: reads the model's metadata only (no tokens, not billed).
//   GET features.php?action=gemini[&gen=1[&thinking=MINIMAL|LOW]] → {model, http, ms, error, cfg, gen?}
if (method() === 'GET' && ($_GET['action'] ?? '') === 'gemini') {
    require_once __DIR__ . '/gemini_lib.php';
    $r = gemini_ping();
    // &gen=1: also time a tiny generateContent ("Reply OK", a few tokens, no search) in each config shape,
    // to tell a slow/hanging model from a broken request. Costs a fraction of an øre.
    if (!empty($_GET['gen'])) {
        @set_time_limit(100);
        $parts = [['text' => 'Reply with the single word OK.']];
        $jparts = [['text' => 'Reply with {"ok": "OK"}.']];
        $schema = ['type' => 'object', 'properties' => ['ok' => ['type' => 'string']], 'required' => ['ok']];
        $think = in_array($_GET['thinking'] ?? '', ['MINIMAL', 'LOW'], true) ? $_GET['thinking'] : 'LOW';
        $shapes = [
            'plain'          => ['thinkingConfig' => ['thinkingLevel' => $think]],
            'responseFormat' => ['thinkingConfig' => ['thinkingLevel' => $think], 'responseFormat' => ['text' => ['mimeType' => 'APPLICATION_JSON', 'schema' => $schema]]],
            'jsonSchema'     => ['thinkingConfig' => ['thinkingLevel' => $think], 'responseMimeType' => 'application/json', 'responseJsonSchema' => $schema],
            'jsonMode'       => ['thinkingConfig' => ['thinkingLevel' => $think], 'responseMimeType' => 'application/json'],
        ];
        foreach ($shapes as $name => $cfg) {
            $t = microtime(true);
            [$code, $res, $err] = gemini_call_once(['contents' => [['role' => 'user', 'parts' => $name === 'jsonMode' ? $jparts : $parts]], 'generationConfig' => $cfg]);
            $r['gen'][$name] = ['http' => $code, 'ms' => (int)round((microtime(true) - $t) * 1000),
                                'error' => $res['error']['message'] ?? ($err ?: null),
                                'text' => substr((string)($res['candidates'][0]['content']['parts'][0]['text'] ?? ''), 0, 60)];
            if ($r['gen'][$name]['ms'] > 30000) break; // hanging: one slow answer says enough, stay inside the time limit
        }
    }
    out($r);
}

function listing($pdo, $fresh = false) {
    $features = array_map(function ($f) {
        $f['users'] = (object)$f['users']; // keep it a JSON object even when empty
        return $f;
    }, array_values(feature_state($pdo, $fresh)));
    $members = $pdo->query("SELECT u.id, u.name, u.email, m.is_admin, m.status
                            FROM cellar_members m JOIN users u ON u.id = m.user_id
                            ORDER BY m.is_admin DESC, u.name")->fetchAll();
    foreach ($members as &$m) { $m['id'] = (int)$m['id']; $m['is_admin'] = (bool)$m['is_admin']; }
    return ['features' => $features, 'members' => $members];
}

function known_key($k) {
    if (!is_string($k) || !array_key_exists($k, FEATURES)) fail(404, 'Unknown feature');
    return $k;
}

switch (method()) {
    case 'GET':
        out(listing($pdo));

    case 'PUT':
        $key = known_key($_GET['key'] ?? null);
        $b = body();
        $cur = feature_state($pdo)[$key];
        $rollout = $b['rollout'] ?? $cur['rollout'];
        if (!in_array($rollout, ['off', 'admins', 'everyone'], true)) fail(400, 'rollout must be off, admins or everyone');
        $min = array_key_exists('min_app_version', $b) ? $b['min_app_version'] : $cur['min_app_version'];
        $min = is_string($min) ? trim($min) : $min;
        if ($min === '' || $min === null) $min = null;
        elseif (!is_string($min) || !preg_match('/^\d+(\.\d+){0,3}$/', $min)) fail(400, 'min_app_version must look like 1.2 or 1.2.3');
        $pdo->prepare("INSERT INTO cellar_features (feature_key, rollout, min_app_version) VALUES (?, ?, ?)
                       ON DUPLICATE KEY UPDATE rollout = VALUES(rollout), min_app_version = VALUES(min_app_version)")
            ->execute([$key, $rollout, $min]);
        break;

    case 'POST':
        $b = body();
        $key = known_key($b['key'] ?? null);
        $uid = (int)($b['user_id'] ?? 0);
        $q = $pdo->prepare("SELECT 1 FROM cellar_members WHERE user_id = ?");
        $q->execute([$uid]);
        if (!$q->fetchColumn()) fail(404, 'Unknown member');
        $enabled = $b['enabled'] ?? null;
        if ($enabled === null) {
            $pdo->prepare("DELETE FROM cellar_feature_users WHERE feature_key = ? AND user_id = ?")->execute([$key, $uid]);
        } else {
            $pdo->prepare("INSERT INTO cellar_feature_users (feature_key, user_id, enabled) VALUES (?, ?, ?)
                           ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)")
                ->execute([$key, $uid, $enabled ? 1 : 0]);
        }
        break;

    default:
        fail(405, 'Method not allowed');
}

out(listing($pdo, true));
