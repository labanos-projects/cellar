<?php
// Feedback from inside the app (More → Send feedback).
//   POST feedback.php {message, screenshot?: <base64 jpeg/png>, context?: {app_version, build, platform,
//                      os, os_version, model, manufacturer, webview, language, screen, route, …}}
//   → 201 {ok: true}
// Mails CELLAR_ADMIN_EMAIL (Reply-To = the member) with the text, the details and the screenshot as an
// attachment, and keeps a row in cellar_feedback (no screenshot stored). ≤10 per member per hour.
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/mail_lib.php';
$user = require_user($pdo);
if (method() !== 'POST') fail(405, 'Method not allowed');
if (!mail_ready()) fail(503, 'Feedback isn’t set up on the server yet.');

$b = body();
$message = trim((string)($b['message'] ?? ''));
if ($message === '') fail(400, 'Please describe what happened.');
if (mb_strlen($message) > 5000) fail(400, 'That’s a bit long — please keep it under 5000 characters.');

// Only short, printable context values; never trust them for anything but the mail.
$ctx = [];
foreach ((array)($b['context'] ?? []) as $k => $v) {
    if (!preg_match('/^[a-z_]{1,30}$/', (string)$k) || is_array($v) || is_object($v)) continue;
    $v = trim(preg_replace('/[\x00-\x1F\x7F]/u', ' ', (string)$v));
    if ($v !== '') $ctx[$k] = mb_substr($v, 0, 300);
    if (count($ctx) >= 30) break;
}

$shot = null;
if (!empty($b['screenshot'])) {
    $bytes = base64_decode(preg_replace('/^data:[^,]*,/', '', (string)$b['screenshot']), true);
    if ($bytes === false || strlen($bytes) > 6 * 1024 * 1024) fail(400, 'The screenshot couldn’t be read.');
    $info = @getimagesizefromstring($bytes);
    $mime = $info['mime'] ?? '';
    if (!in_array($mime, ['image/jpeg', 'image/png', 'image/webp'], true)) fail(400, 'The screenshot couldn’t be read.');
    $shot = ['name' => 'screenshot.' . ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'][$mime],
             'type' => $mime, 'data' => $bytes];
}

$q = $pdo->prepare("SELECT COUNT(*) FROM cellar_feedback WHERE user_id = ? AND created_at > NOW() - INTERVAL 1 HOUR");
$q->execute([$user['id']]);
if ((int)$q->fetchColumn() >= 10) fail(429, 'Thanks — that’s a lot of feedback in one hour. Please try again a bit later.');

$pdo->prepare("INSERT INTO cellar_feedback (user_id, message, context, has_screenshot, app_version, platform)
               VALUES (?, ?, ?, ?, ?, ?)")
    ->execute([$user['id'], $message, json_encode($ctx, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
               $shot ? 1 : 0, mb_substr($ctx['app_version'] ?? '', 0, 20) ?: null, mb_substr($ctx['platform'] ?? '', 0, 10) ?: null]);
$id = (int)$pdo->lastInsertId();

$labels = [
    'app_version' => 'App version', 'build' => 'Build', 'platform' => 'Platform', 'os' => 'OS', 'os_version' => 'OS version',
    'manufacturer' => 'Manufacturer', 'model' => 'Model', 'virtual' => 'Emulator', 'webview' => 'Web view', 'language' => 'App language',
    'device_language' => 'Device language', 'screen' => 'Screen', 'timezone' => 'Time zone', 'route' => 'Screen in app',
    'online' => 'Online', 'user_agent' => 'User agent',
];
$lines = [];
foreach ($ctx as $k => $v) $lines[] = str_pad(($labels[$k] ?? $k) . ':', 17) . $v;
$first = mb_substr(preg_replace('/\s+/u', ' ', $message), 0, 60);
$text = "{$user['name']} <{$user['email']}> (user #{$user['id']}) wrote:\n\n$message\n\n"
      . "── Details ──────────────────────────\n" . implode("\n", $lines) . "\n"
      . str_pad('Screenshot:', 17) . ($shot ? 'attached' : 'none') . "\n"
      . str_pad('Feedback #:', 17) . $id . "\n"
      . str_pad('Received:', 17) . date('Y-m-d H:i T') . "\n\nReply to this mail to answer {$user['name']}.\n";

try {
    send_mail(CELLAR_ADMIN_EMAIL, "Cellar feedback: $first", $text, $user['email'], $shot ? [$shot] : []);
} catch (Throwable $e) {
    error_log('feedback mail #' . $id . ': ' . $e->getMessage());
    fail(502, 'Your feedback was saved, but the mail couldn’t be sent. Please try again later.');
}
out(['ok' => true, 'id' => $id], 201);
