<?php
// Voice (or typed) commands → actions the app shows for review before doing anything.
//   POST voice.php {audio: <base64>, mime: 'audio/wav'}   a recording — Gemini listens to it directly
//   POST voice.php {text: "drak en Brangero 2019 i aftes med Anders"}
//   → {text: what was heard, reply, actions: [
//        {type:'add',    text, qty, ...}                               → app hands `text` to the online lookup
//        {type:'remove', candidates:[{vintage_id,…,in_cellar}], qty, status, note}
//        {type:'find',   candidates:[…], query}                        → read-only list; `query` (the wine asked
//                                                                         about) lets the app offer an online search
//        {type:'unknown'} ]}
// Nothing is written here. Gemini sees a compact list of the user's own cellar (vintage ids,
// names, counts, drinking windows) so "the Barolo" can be resolved to real bottles;
// every id it returns is checked against that list.
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/gemini_lib.php';
$user = require_user($pdo);
$uid = (int)$user['id'];
if (method() !== 'POST') fail(405, 'Method not allowed');
require_ai_consent($pdo, $user);
if (!gemini_ready()) fail(503, 'Voice commands aren’t set up yet (missing GEMINI_API_KEY).');
$in = body();
$text = trim(preg_replace('/\s+/u', ' ', (string)($in['text'] ?? '')));
$audio = null;
if ($text === '') {
    // Recorded speech. The app sends 16 kHz mono WAV; webm/m4a as a fallback when the phone can't convert.
    $mime = strtolower(trim((string)($in['mime'] ?? '')));
    if (!in_array($mime, ['audio/wav', 'audio/webm', 'audio/ogg', 'audio/m4a', 'audio/aac', 'audio/mp3', 'audio/mpeg'], true)) fail(400, 'text or audio required');
    $bin = base64_decode((string)($in['audio'] ?? ''), true);
    if (!$bin || strlen($bin) < 1000) fail(400, 'That recording was empty — try again.');
    if (strlen($bin) > 8 * 1024 * 1024) fail(413, 'That recording was too long — try one or two things at a time.');
    $audio = ['inlineData' => ['mimeType' => $mime, 'data' => base64_encode($bin)]];
} elseif (mb_strlen($text) > 600) {
    fail(400, 'That was a bit long — try one or two things at a time.');
}
@set_time_limit(60);

// ── The user's cellar, one line per vintage ──────────────────────────────────
$s = $pdo->prepare("SELECT v.id AS vintage_id, v.vintage, v.drink_from, v.drink_until, w.name AS wine_name, w.style,
                           w.region, w.appellation, w.country, p.name AS producer_name, COUNT(*) AS bottles
                    FROM cellar_bottles b
                    JOIN cellar_vintages v ON v.id = b.vintage_id
                    JOIN cellar_wines w ON w.id = v.wine_id
                    JOIN cellar_producers p ON p.id = w.producer_id
                    WHERE b.user_id = ? AND b.status = 'in_cellar'
                    GROUP BY v.id ORDER BY p.name, w.name, v.vintage");
$s->execute([$uid]);
$cellar = [];
foreach ($s->fetchAll() as $r) $cellar[(int)$r['vintage_id']] = $r;

$lines = [];
foreach ($cellar as $id => $r) {
    $win = $r['drink_from'] || $r['drink_until'] ? " drink {$r['drink_from']}-{$r['drink_until']}" : '';
    $lines[] = "v$id: {$r['producer_name']} {$r['wine_name']} " . ((int)$r['vintage'] ?: 'NV')
             . " | {$r['style']}, " . implode(', ', array_filter([$r['appellation'], $r['region'], $r['country']]))
             . " | ×{$r['bottles']}" . $win;
}

$intro = $audio
    ? "You are the voice assistant of a private wine cellar app. The attached recording is the user talking to the app, "
      . "in Danish or English, often with Italian, French, Spanish or German wine, producer and place names pronounced with "
      . "a Danish or English accent. Today is " . date('Y-m-d') . ".\n"
      . "First write heard: a clean transcript of what they said, in their language, with every wine, producer, region and "
      . "place name spelled correctly. Names they most likely mean are in the cellar list below — prefer those "
      . "spellings when the sound is close (e.g. \"bran-gero mon-vil-yero\" → Brangero Monvigliero); otherwise use the real "
      . "name of the wine. Leave out ums, false starts and corrections they made themselves.\n\n"
    : "You are the voice assistant of a private wine cellar app. The user typed (or used their keyboard's dictation, so "
      . "names can be misspelled), in Danish or English. Today is " . date('Y-m-d') . ".\n"
      . "Their words: \"" . str_replace('"', "'", $text) . "\"\nSet heard to their words with names spelled correctly.\n\n";
$prompt = $intro
    . "Turn what they said into one or more actions, in the order said:\n"
    . "- add: they bought / got bottles to put in the cellar. Fill text with the words describing that bottle and purchase "
    . "(producer, wine, vintage, quantity, price, shop), cleaned up, so a separate lookup can identify the wine. Keep the number "
    . "of bottles in text too (e.g. \"6 Brangero Monvigliero 2019, 1200 kr for all\"), and also fill qty if said.\n"
    . "- remove: they drank, opened, gave away, sold or broke bottles. status = consumed (drank/opened), gifted, sold or lost. "
    . "note = anything else said about the occasion or how it tasted, in their language (empty if nothing).\n"
    . "- find: a question about what they have, e.g. a wine, a region, what to drink soon, what is past its window — "
    . "or asking to look up / search for a wine online. If it is about a specific wine (or producer), fill text with that "
    . "wine as it would be searched for (producer, wine, vintage, e.g. \"Louis Roederer Cristal 2015\"); empty for general "
    . "questions like what to drink soon. The app checks the cellar first and then offers an online search for that text.\n"
    . "- unknown: none of the above.\n"
    . "For remove and find, set vintage_ids to the ids (numbers only, from the cellar list below) that match what "
    . "they mean, best match first; several if it's ambiguous (e.g. two vintages of the same wine and no year said), or all "
    . "matches for find. Never use ids that are not in the list; leave it empty if nothing matches. qty = number of bottles "
    . "(1 if not said, 0 for find). reply = one short sentence in the user's language summarising what you understood "
    . "(for find: the answer from the cellar, e.g. how many they have; if it isn't there, say so — the user can search "
    . "online with one tap, so never say you can't search the web). Nothing has been changed yet: the user reviews and confirms each "
    . "add/remove afterwards, so never say it is done (no \"Added…\", \"Marked…\", \"Tilføjet…\"); phrase it as what you "
    . "understood, e.g. \"6 bottles of Produttori del Barbaresco 2021 to add.\"\n\n"
    . "Cellar (id: wine vintage | style, origin | bottles, drinking window):\n"
    . ($lines ? implode("\n", $lines) : '(empty)');

$schema = [
    'type' => 'object',
    'properties' => [
        'heard' => ['type' => 'string', 'description' => 'What the user said, with names spelled correctly'],
        'reply' => ['type' => 'string'],
        'actions' => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => [
            'type'        => ['type' => 'string', 'enum' => ['add', 'remove', 'find', 'unknown']],
            'text'        => ['type' => 'string', 'description' => 'add: the words describing the bottle and purchase; find: the wine asked about, empty for general questions'],
            'vintage_ids' => ['type' => 'array', 'items' => ['type' => 'integer']],
            'qty'         => ['type' => 'integer'],
            'status'      => ['type' => 'string', 'enum' => ['consumed', 'gifted', 'sold', 'lost', '']],
            'note'        => ['type' => 'string'],
        ], 'required' => ['type', 'text', 'vintage_ids', 'qty', 'status', 'note']]],
    ],
    'required' => ['heard', 'reply', 'actions'],
];
[$data] = gemini_json($audio ? [$audio, ['text' => $prompt]] : [['text' => $prompt]], $schema);
if (!is_array($data)) fail(502, 'Couldn’t make sense of that — try again.');
$heard = trim((string)($data['heard'] ?? '')) ?: $text;
if ($heard === '') fail(422, 'I didn’t catch anything — try again a little closer to the phone.');

// ── Validate and enrich ──────────────────────────────────────────────────────
$card = fn($id) => [
    'vintage_id' => $id, 'producer_name' => $cellar[$id]['producer_name'], 'wine_name' => $cellar[$id]['wine_name'],
    'vintage' => (int)$cellar[$id]['vintage'], 'style' => $cellar[$id]['style'], 'region' => $cellar[$id]['region'],
    'appellation' => $cellar[$id]['appellation'], 'country' => $cellar[$id]['country'],
    'in_cellar' => (int)$cellar[$id]['bottles'],
    'drink_from' => $cellar[$id]['drink_from'], 'drink_until' => $cellar[$id]['drink_until'],
];
$actions = [];
foreach (array_slice((array)($data['actions'] ?? []), 0, 6) as $a) {
    $type = in_array($a['type'] ?? '', ['add', 'remove', 'find'], true) ? $a['type'] : 'unknown';
    $ids = [];
    foreach ((array)($a['vintage_ids'] ?? []) as $id) {
        $id = (int)preg_replace('/\D/', '', (string)$id);
        if (isset($cellar[$id]) && !in_array($id, $ids, true)) $ids[] = $id;
    }
    $qty = max(0, min(120, (int)($a['qty'] ?? 0)));
    $out = ['type' => $type];
    if ($type === 'add') {
        $out['text'] = trim((string)($a['text'] ?? '')) ?: $heard;
        $out['qty'] = $qty;
    } elseif ($type === 'find') {
        $out['candidates'] = array_map($card, array_slice($ids, 0, 40));
        $out['query'] = mb_substr(trim((string)($a['text'] ?? '')), 0, 200);
    } elseif ($type === 'remove') {
        $out['candidates'] = array_map($card, array_slice($ids, 0, 6));
        $out['qty'] = max(1, $qty);
        $out['status'] = in_array($a['status'] ?? '', ['consumed', 'gifted', 'sold', 'lost'], true) ? $a['status'] : 'consumed';
        $out['note'] = trim((string)($a['note'] ?? ''));
    }
    $actions[] = $out;
}
if (!$actions) $actions[] = ['type' => 'unknown'];
out(['text' => $heard, 'heard_from' => $audio ? 'audio' : 'text', 'reply' => trim((string)($data['reply'] ?? '')), 'actions' => $actions]);
