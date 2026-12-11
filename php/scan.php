<?php
// Identify a bottle with Gemini and match it against the catalogue. Two inputs:
//   POST scan.php {image: <base64 jpeg/png/webp, no data: prefix>, kind?: 'wine'|'spirit'}   photo of the label
//        (kind = the scan screen's Wine / Whisky switch: only that kind's fields are asked for)
//   POST scan.php {text: "6 Brangero Monvigliero 2019, 1200 kr for all"} typed or spoken; looked up
//                                                                       with Google Search
//   → {label: {...fields..., said: {qty, price, price_for, currency, vendor}}, matches: [...], photo_url}
// A photo is stored under uploads/labels/<sha1>.jpg so it can become the vintage's label image.
// Nothing is written to the catalogue here; the app does that after you confirm.
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/gemini_lib.php';
$T0 = microtime(true);
$user = require_user($pdo);
if (method() !== 'POST') fail(405, 'Method not allowed');
require_ai_consent($pdo, $user);
if (!gemini_ready()) {
    fail(503, 'Label scanning isn’t set up yet (missing GEMINI_API_KEY).');
}
@set_time_limit(90);

// Every request that gets this far leaves one row in cellar_scan_log — also failed ones (fail() exits,
// timeouts are fatal), so the log is written from a shutdown function with whatever is known by then.
$SCAN = ['user_id' => (int)$user['id'], 'T' => $T0, 'source' => 'photo'];
ob_start();
register_shutdown_function('scan_log_write', $pdo);

$in = body();
$timing = [];
$lap = function ($k) use (&$timing, &$T0) { $t = microtime(true); $timing[$k] = (int)round(($t - $T0) * 1000); $T0 = $t; };
$lap('start');
// Admins can try another Gemini thinking level when comparing speed: {thinking: 'MINIMAL'|'LOW'|'MEDIUM'}.
$thinking = 'LOW';
if (!empty($user['is_admin']) && in_array($in['thinking'] ?? '', ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'], true)) $thinking = $in['thinking'];
$text = trim(preg_replace('/\s+/u', ' ', (string)($in['text'] ?? '')));
$photo_url = null;
$SCAN['thinking'] = $thinking;
if ($text !== '') {
    $SCAN['source'] = 'text'; $SCAN['query'] = mb_substr($text, 0, 500);
    if (mb_strlen($text) > 500) fail(400, 'Keep the description under 500 characters');
} else {
    // ── 1. Validate and store the photo ─────────────────────────────────────────
    $b64 = preg_replace('/^data:[^,]*,/', '', (string)($in['image'] ?? ''));
    $bin = base64_decode($b64, true);
    if (!$bin) fail(400, 'image (base64) required');
    $SCAN['image_bytes'] = strlen($bin);
    if (strlen($bin) > 6 * 1024 * 1024) fail(413, 'Photo is too large — max 6 MB');
    $info = @getimagesizefromstring($bin);
    $types = [IMAGETYPE_JPEG => ['image/jpeg', 'jpg'], IMAGETYPE_PNG => ['image/png', 'png'], IMAGETYPE_WEBP => ['image/webp', 'webp']];
    if (!$info || !isset($types[$info[2]])) fail(400, 'Photo must be a JPEG, PNG or WebP image');
    [$mime, $ext] = $types[$info[2]];

    $dir = __DIR__ . '/uploads/labels';
    if (!is_dir($dir)) @mkdir($dir, 0755, true);
    $name = sha1($bin) . '.' . $ext;
    if (is_dir($dir) && (is_file("$dir/$name") || @file_put_contents("$dir/$name", $bin) !== false)) {
        $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
        $base  = rtrim(dirname($_SERVER['SCRIPT_NAME']), '/');
        $photo_url = ($https ? 'https' : 'http') . '://' . $_SERVER['HTTP_HOST'] . "$base/uploads/labels/$name";
    }
    $lap('photo');
}

// ── 2. Ask Gemini to identify the bottle ──────────────────────────────────────────
const STYLES = ['red','white','rose','orange','sparkling','dessert','fortified','whisky','other'];
$schema = [
    'type' => 'object',
    'properties' => [
        'producer'        => ['type' => 'string', 'description' => 'Winery / château / domaine / distillery, as printed. Empty if unreadable.'],
        'wine_name'       => ['type' => 'string', 'description' => 'Cuvée or bottling name without producer and vintage. Many labels have none (e.g. a Bordeaux château\'s main wine): then use the appellation without AOC/DOCG (e.g. "Saint-Émilion Grand Cru", "Puligny-Montrachet"). For spirits the expression (e.g. "16 Year Old"). Never "N/A" or empty when the producer is legible.'],
        'vintage'         => ['type' => 'integer', 'description' => 'Harvest year on the label; for spirits the distilled year (only if printed as such, not the bottling or release year); 0 if not visible or non-vintage.'],
        'is_non_vintage'  => ['type' => 'boolean', 'description' => 'True only for explicitly non-vintage products (NV Champagne, most spirits).'],
        'kind'            => ['type' => 'string', 'enum' => ['wine', 'spirit']],
        'style'           => ['type' => 'string', 'enum' => STYLES],
        'country'         => ['type' => 'string'],
        'region'          => ['type' => 'string', 'description' => 'e.g. Bordeaux, Piemonte, Islay'],
        'subregion'       => ['type' => 'string', 'description' => 'e.g. Médoc, Langhe; empty if none'],
        'appellation'     => ['type' => 'string', 'description' => 'e.g. Margaux AOC, Barolo DOCG; empty if none'],
        'classification'  => ['type' => 'string', 'description' => 'e.g. 1er Grand Cru Classé, Riserva, Grand Cru; empty if none'],
        'grapes'          => ['type' => 'array', 'items' => ['type' => 'string'], 'description' => 'Grape varieties if printed or firmly established for this wine; empty for spirits'],
        'alcohol_pct'     => ['type' => 'number', 'description' => 'ABV from the label; 0 if not visible'],
        'size_ml'         => ['type' => 'integer', 'description' => 'Bottle size in ml from the label (75 cl = 750); 750 for wine / 700 for spirits if not shown'],
        'bottler'         => ['type' => 'string', 'description' => 'Spirits only: independent bottler (e.g. Signatory, Gordon & MacPhail) when it is not the distillery itself; empty for official bottlings and wine'],
        'spirit_type'     => ['type' => 'string', 'description' => 'Spirits only: e.g. Single malt, Blended, Single pot still, Bourbon, Rye; empty for wine'],
        'age_years'       => ['type' => 'number', 'description' => 'Spirits only: age statement in years; 0 if none (NAS) or wine'],
        'bottled_year'    => ['type' => 'integer', 'description' => 'Spirits only: year bottled or released if printed (e.g. a 2021 limited edition); 0 if not shown or wine'],
        'cask'            => ['type' => 'string', 'description' => 'Spirits only: cask type or finish if stated (e.g. Oloroso sherry butt, Bourbon barrel); empty otherwise'],
        'cask_no'         => ['type' => 'string', 'description' => 'Spirits only: cask number if printed; empty otherwise'],
        'edition'         => ['type' => 'string', 'description' => 'Spirits only: series or edition (e.g. Cask Strength, Limited Edition, Springbank Society); empty otherwise'],
        'drink_from'      => ['type' => 'integer', 'description' => 'Estimated first year of the drinking window for this wine and vintage; 0 if unknown or not applicable'],
        'drink_until'     => ['type' => 'integer', 'description' => 'Estimated last year of the drinking window; 0 if unknown or not applicable'],
        'confidence'      => ['type' => 'string', 'enum' => ['high', 'medium', 'low'], 'description' => 'high when producer, wine and vintage are clearly legible'],
        'notes'           => ['type' => 'string', 'description' => 'One short sentence about anything uncertain; empty if nothing'],
    ],
    'required' => ['producer','wine_name','vintage','is_non_vintage','kind','style','country','region','subregion',
                   'appellation','classification','grapes','alcohol_pct','size_ml','bottler','spirit_type','age_years',
                   'bottled_year','cask','cask_no','edition','drink_from','drink_until','confidence','notes'],
];
// Ask only for what this kind of bottle needs: every extra field is output the model has to write (and think
// about) on every scan. The app sends {kind: 'wine'|'spirit'} from the Wine / Whisky switch on the scan screen;
// without it (older app, text look-ups) wine and spirit fields are asked for together when whisky is on.
$whisky = feature_on($pdo, $user, 'whisky');
$mode = !$whisky ? 'wine' : (in_array($in['kind'] ?? '', ['wine', 'spirit'], true) ? $in['kind'] : 'both');
$spirit_only = ['bottler', 'spirit_type', 'age_years', 'bottled_year', 'cask', 'cask_no', 'edition'];
$wine_only = ['subregion', 'appellation', 'classification', 'grapes', 'drink_from', 'drink_until'];
$drop = $mode === 'wine' ? $spirit_only : ($mode === 'spirit' ? $wine_only : []);
$schema['properties'] = array_diff_key($schema['properties'], array_flip($drop));
$schema['required'] = array_values(array_diff($schema['required'], $drop));
$SCAN['mode'] = $mode;
if ($mode === 'spirit') {
    $prompt = "This is a photo of a whisky or other spirits bottle label, taken to catalogue the bottle in a private cellar app. "
            . "Read the label and fill every field: the distillery as producer, the expression as wine_name, and the bottling details "
            . "(bottler, type, age, distilled and bottled year, strength, cask, cask number, edition) exactly as printed. "
            . "Only use a distilled year that is printed as such; 0 if none. Use an empty string for unknown text and 0 for unknown numbers. "
            . "If this is actually a wine, set kind to wine and fill what you can. Keep names in their original spelling.";
} else {
    $prompt = "This is a photo of a " . ($mode === 'wine' ? 'wine' : 'wine or spirits') . " bottle label, taken to catalogue the bottle in a private cellar app. "
            . "Read the label and fill every field. Use what is printed on the label, plus well-established facts about this "
            . "specific wine (for example its region or main grape when the appellation implies it). Never invent a vintage: "
            . "use 0 if no year is visible. Use an empty string for unknown text and 0 for unknown numbers. "
            . "For drink_from/drink_until give a sensible drinking window for this wine and vintage based on its typical "
            . "ageing potential, or 0 when there is no vintage or you can't judge; always 0 for spirits, which don't age in the bottle. "
            . ($mode === 'both' ? "For spirits use the distillery as producer and fill the spirits-only fields from the label. "
                                : "If this is actually a spirit (e.g. whisky), set kind to spirit and use the distillery as producer. ")
            . "Keep names in their original language and spelling.";
}

if ($text === '') {
    [$label] = gemini_json([
        ['inlineData' => ['mimeType' => $mime, 'data' => base64_encode($bin)]],
        ['text' => $prompt],
    ], $schema, null, false, $thinking);
    if (!is_array($label)) fail(502, 'Couldn’t read the label from that photo. Try again closer, straight on and in good light.');
} else {
    // Typed or spoken: also pick out what was said about this purchase.
    $schema['properties'] += [
        'qty'       => ['type' => 'integer', 'description' => 'Number of bottles mentioned; 0 if not said'],
        'price'     => ['type' => 'number', 'description' => 'Price paid that was mentioned; 0 if not said'],
        'price_for' => ['type' => 'string', 'enum' => ['bottle', 'total', ''], 'description' => 'Whether the price is per bottle or for all the bottles together; empty if no price'],
        'currency'  => ['type' => 'string', 'description' => 'ISO code of the price if said or obvious (kr/kroner = DKK, euro = EUR); empty if no price'],
        'vendor'    => ['type' => 'string', 'description' => 'Shop or seller it was bought from, if said; else empty'],
    ];
    $schema['required'] = array_merge($schema['required'], ['qty', 'price', 'price_for', 'currency', 'vendor']);
    $tprompt = "Someone is adding bottles to their private wine cellar app and described the bottle in words. "
        . "It may be typed or spoken through dictation (so names can be misheard or split, e.g. \"mon vigliero\" for Monvigliero), "
        . "in Danish or English. Their words: \"" . str_replace('"', "'", $text) . "\"\n\n"
        . "Identify the exact wine or spirit they mean. Use Google Search to confirm the producer, the wine's name and its details "
        . "(country, region, appellation, classification, grapes, typical ABV). Correct obvious misspellings to the real names. "
        . "Only use a vintage that was said; never guess one (0 if none). If you cannot identify a real product, fill what was said and set confidence to low. "
        . "Also pick out how many bottles, the price paid (and whether it is per bottle or for all of them), the currency and the shop, if mentioned. "
        . "For drink_from/drink_until give a sensible drinking window for this wine and vintage, or 0 when there is no vintage or you can't judge (always 0 for spirits). "
        . "For spirits use the distillery as producer and fill the spirits-only fields (bottler, type, age, bottled year, cask, edition) from what was said or what you confirm. "
        . "Use an empty string for unknown text and 0 for unknown numbers. Answer only with JSON matching the schema.";
    [$label] = gemini_json([['text' => $tprompt]], $schema, [['google_search' => new stdClass()]], false, $thinking);
    if (!is_array($label)) fail(502, 'Couldn’t work out which wine that is — try adding the producer or the region.');
}

$lap('gemini');
// Normalise so the app can rely on types.
$str = fn($k) => trim((string)($label[$k] ?? ''));
$int = fn($k) => (int)($label[$k] ?? 0);
$out = [
    'producer' => $str('producer'), 'wine_name' => $str('wine_name'),
    'vintage' => ($v = $int('vintage')) >= 1900 && $v <= (int)date('Y') + 1 ? $v : 0,
    'is_non_vintage' => !empty($label['is_non_vintage']),
    'kind' => in_array($label['kind'] ?? '', ['wine', 'spirit'], true) ? $label['kind'] : 'wine',
    'style' => in_array($label['style'] ?? '', STYLES, true) ? $label['style'] : 'other',
    'country' => $str('country'), 'region' => $str('region'), 'subregion' => $str('subregion'),
    'appellation' => $str('appellation'), 'classification' => $str('classification'),
    'grapes' => array_values(array_filter(array_map('trim', (array)($label['grapes'] ?? [])))),
    'alcohol_pct' => (float)($label['alcohol_pct'] ?? 0) ?: null,
    'size_ml' => in_array($int('size_ml'), [187, 375, 500, 700, 750, 1000, 1500, 3000, 6000], true) ? $int('size_ml') : 750,
    'bottler' => $str('bottler'), 'spirit_type' => $str('spirit_type'),
    'age_years' => ($a = (float)($label['age_years'] ?? 0)) > 0 && $a < 100 ? $a : null,
    'bottled_year' => ($b = $int('bottled_year')) >= 1800 && $b <= (int)date('Y') + 1 ? $b : null,
    'cask' => $str('cask'), 'cask_no' => $str('cask_no'), 'edition' => $str('edition'),
    'drink_from' => $int('drink_from') ?: null, 'drink_until' => $int('drink_until') ?: null,
    'confidence' => in_array($label['confidence'] ?? '', ['high', 'medium', 'low'], true) ? $label['confidence'] : 'low',
    'notes' => $str('notes'),
];
if ($text !== '') {
    $cur = strtoupper(substr(preg_replace('/[^A-Za-z]/', '', $str('currency')), 0, 3));
    $out['said'] = [
        'qty' => max(0, min(120, $int('qty'))),
        'price' => (float)($label['price'] ?? 0) > 0 ? round((float)$label['price'], 2) : null,
        'price_for' => in_array($label['price_for'] ?? '', ['bottle', 'total'], true) ? $label['price_for'] : 'bottle',
        'currency' => strlen($cur) === 3 ? $cur : '',
        'vendor' => $str('vendor'),
    ];
    $out['query'] = $text;
}
// Spirits don't get a drinking window, and whisky is always a spirit.
if ($out['style'] === 'whisky') $out['kind'] = 'spirit';
if ($out['kind'] === 'spirit') { $out['drink_from'] = $out['drink_until'] = null; }

// Many labels (most Bordeaux châteaux) have no separate cuvée name. The model then sometimes
// answers "", "N/A" or "Grand Vin" inconsistently, which left the confirm form with a blank
// required field. Fall back to the appellation, then the region, so there is always a name.
if (preg_match('/^(n\/?a|none|unknown|null|-+|\?+)?$/i', $out['wine_name'])) {
    $out['wine_name'] = $out['appellation'] !== '' ? preg_replace('/\s+(AOC|AOP|DOCG|DOC|DO|DOCa|IGT|IGP)$/i', '', $out['appellation'])
                      : ($out['region'] !== '' ? $out['region'] : '');
}

// ── 3. Match against the catalogue ──────────────────────────────────────────
function norm($s) {
    $t = @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', (string)$s);
    $t = strtolower($t !== false ? $t : (string)$s);
    $t = preg_replace('/\b(chateau|domaine|bodega|weingut|tenuta|cantina|the|de|du|des|la|le)\b/', ' ', $t);
    return trim(preg_replace('/[^a-z0-9]+/', ' ', $t));
}
function sim($a, $b) {
    if ($a === '' || $b === '') return 0;
    if ($a === $b) return 100;
    if (strpos($a, $b) !== false || strpos($b, $a) !== false) return 90;
    similar_text($a, $b, $pct);
    return $pct;
}
$matches = [];
$np = norm($out['producer']); $nw = norm($out['wine_name']);
if ($np !== '' || $nw !== '') {
    $tokens = array_filter(array_merge(explode(' ', $np), explode(' ', $nw)), fn($t) => strlen($t) >= 3);
    if ($tokens) {
        $likes = []; $params = [];
        foreach (array_slice(array_values($tokens), 0, 6) as $t) {
            $likes[] = '(p.name LIKE ? OR w.name LIKE ?)'; array_push($params, "%$t%", "%$t%");
        }
        $s = $pdo->prepare("SELECT w.id, w.name, w.kind, w.style, w.region, w.country, w.appellation, p.name AS producer_name
                            FROM cellar_wines w JOIN cellar_producers p ON p.id = w.producer_id
                            WHERE " . implode(' OR ', $likes) . " LIMIT 50");
        $s->execute($params);
        foreach ($s->fetchAll() as $w) {
            $ps = sim($np, norm($w['producer_name']));
            $ws = sim($nw, norm($w['name']));
            $score = (int)round($np !== '' ? 0.55 * $ps + 0.45 * $ws : $ws);
            if ($ps < 60 && $score < 70) continue;
            $matches[] = ['wine_id' => (int)$w['id'], 'producer_name' => $w['producer_name'], 'name' => $w['name'],
                          'kind' => $w['kind'], 'style' => $w['style'], 'region' => $w['region'], 'country' => $w['country'],
                          'appellation' => $w['appellation'], 'score' => $score];
        }
        usort($matches, fn($a, $b) => $b['score'] <=> $a['score']);
        $matches = array_slice($matches, 0, 3);
        // Is the scanned vintage already in the catalogue for these wines?
        // The catalogue is shared, so also say whether this user actually has bottles of it.
        $vs = $pdo->prepare("SELECT id, drink_from, drink_until, label_image_url FROM cellar_vintages WHERE wine_id = ? AND vintage = ?");
        $own = $pdo->prepare("SELECT COUNT(*) FROM cellar_bottles b JOIN cellar_vintages v ON v.id = b.vintage_id
                              WHERE b.user_id = ? AND b.status = 'in_cellar' AND v.wine_id = ?");
        foreach ($matches as &$m) {
            $vs->execute([$m['wine_id'], $out['vintage']]);
            $m['vintage'] = $vs->fetch() ?: null;
            $own->execute([$user['id'], $m['wine_id']]);
            $m['in_cellar'] = (int)$own->fetchColumn();
        }
        unset($m);
    }
}

$lap('match');
// Where the time went, for spotting slow scans (also as Server-Timing for the browser's network panel).
$g = $GLOBALS['GEMINI_STATS'];
$timing += ['gemini_calls' => $g['calls'], 'gemini_http' => $g['codes'], 'retry_wait_ms' => $g['wait_ms'],
            'thoughts_tokens' => $g['thoughts_tokens'], 'output_tokens' => $g['output_tokens'],
            'input_tokens' => $g['input_tokens'], 'thinking' => $thinking, 'mode' => $mode, 'total' => array_sum(array_intersect_key($timing, array_flip(['start', 'photo', 'gemini', 'match'])))];
header('Server-Timing: ' . implode(', ', array_map(fn($k) => "$k;dur={$timing[$k]}", array_filter(['start', 'photo', 'gemini', 'match'], fn($k) => isset($timing[$k])))));
error_log('scan timing: ' . json_encode($timing));
$SCAN += ['photo_url' => $photo_url, 'kind' => $out['kind'], 'confidence' => $out['confidence'],
          'match_count' => count($matches), 'best_score' => $matches ? (int)$matches[0]['score'] : null, 'timing' => $timing];
out(['label' => $out, 'matches' => $matches, 'photo_url' => $photo_url, 'model' => GEMINI_MODEL, 'timing' => $timing]);

// Shutdown: write this request's row to cellar_scan_log. Never breaks the response.
function scan_log_write($pdo) {
    global $SCAN;
    $body = (string)ob_get_contents();
    if (ob_get_level()) ob_end_flush();
    try {
        $code = (int)http_response_code() ?: 200;
        $err = null;
        $last = error_get_last();
        if ($last && in_array($last['type'], [E_ERROR, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR], true)) {
            $code = $code === 200 ? 500 : $code;
            $err = 'PHP: ' . $last['message'];
        } elseif ($code >= 400) {
            $err = (string)((json_decode($body, true)['error'] ?? null) ?: substr($body, 0, 200));
        }
        $t = $SCAN['timing'] ?? [];
        $g = $GLOBALS['GEMINI_STATS'] ?? [];
        $pdo->prepare("INSERT INTO cellar_scan_log (user_id, source, mode, thinking, model, app_version, http_status, ok, error,
                total_ms, photo_ms, gemini_ms, match_ms, gemini_calls, gemini_call_ms, gemini_codes, retry_wait_ms,
                input_tokens, output_tokens, thoughts_tokens, image_bytes, kind, confidence, match_count, best_score, photo_url, query)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
            ->execute([
                $SCAN['user_id'], $SCAN['source'], $SCAN['mode'] ?? null, $SCAN['thinking'] ?? null,
                defined('GEMINI_MODEL') ? GEMINI_MODEL : null,
                substr((string)($_SERVER['HTTP_X_APP_VERSION'] ?? ''), 0, 20) ?: null,
                $code, $code < 400 ? 1 : 0, $err !== null ? mb_substr($err, 0, 500) : null,
                (int)round((microtime(true) - $SCAN['T']) * 1000),
                $t['photo'] ?? null, $t['gemini'] ?? null, $t['match'] ?? null,
                $g['calls'] ?? null, $g['call_ms'] ?? null,
                !empty($g['codes']) ? substr(implode(',', $g['codes']), 0, 60) : null,
                $g['wait_ms'] ?? null, $g['input_tokens'] ?? null, $g['output_tokens'] ?? null, $g['thoughts_tokens'] ?? null,
                $SCAN['image_bytes'] ?? null, $SCAN['kind'] ?? null, $SCAN['confidence'] ?? null,
                $SCAN['match_count'] ?? null, $SCAN['best_score'] ?? null, $SCAN['photo_url'] ?? null, $SCAN['query'] ?? null,
            ]);
    } catch (Throwable $e) {
        error_log('scan log: ' . $e->getMessage());
    }
}
