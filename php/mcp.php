<?php
// MCP server (flag 'mcp'): the user's own AI assistant talks to their cellar.
//
//   POST mcp.php   JSON-RPC 2.0 over MCP "Streamable HTTP", stateless: every request gets a plain JSON
//                  answer (no SSE stream, no Mcp-Session-Id), which suits shared PHP hosting.
//                  Handles initialize, ping, tools/list, tools/call; notifications get 202.
//                  Batches (arrays, protocol 2025-03-26) are answered as arrays.
//   GET / DELETE   405 — there is no server-to-client stream and no session to end.
//
// Auth: Authorization: Bearer cellar_… — an access token made in the app (More → AI assistants, tokens.php) or
// issued by OAuth sign-in (oauth_*.php), never an app session token. The tools themselves are in mcp_lib.php,
// except the tools at the end of this file — expert scores (list_experts, set_expert_scores, add_bottles'
// expert_scores), label pictures (set_label_picture, photo_upload_link, add_bottles' picture_url/picture_page) and
// drinking windows (set_drinking_window, add_bottles' peak_from/peak_until) — which are merged in by
// mcp_all_tools() / mcp_all_call().
//
//   claude mcp add --transport http cellar https://labanos.dk/cellar/mcp.php --header "Authorization: Bearer cellar_…"
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/mcp_lib.php';
mcp_migrate($pdo);
value_migrate($pdo); // the value tables may not exist yet if value.php has never run

const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
// Expert scores (functions at the end of this file): max per call, and short forms seen on invoices → expert name.
const MCP_MAX_SCORES = 15;
const MCP_EXPERT_ABBR = ['rp' => "Robert Parker's Wine Advocate", 'wa' => "Robert Parker's Wine Advocate",
    'js' => 'James Suckling', 'ws' => 'Wine Spectator', 'we' => 'Wine Enthusiast', 'jd' => 'Jeb Dunnuck',
    'w&s' => 'Wine & Spirits', 'dec' => 'Decanter', 'ja' => 'Jane Anson', 'ta' => 'Tim Atkin MW'];
const MCP_INSTRUCTIONS = <<<TXT
Cellar is the user's personal wine (and possibly whisky) cellar: one row per physical bottle, grouped by wine, vintage and bottle size.
- Find bottles with search_cellar (no arguments = the whole cellar; drink="drinkable" for what to open now), then get_wine for details. Ids from one call feed the next (vintage_id, wine_id).
- Drinking windows are years; status hold/ready/peak/soon/past is worked out for the current year. Prices and values are in DKK unless a currency is given.
- Adding: search_catalogue first and reuse wine_id/vintage_id when the wine is there; otherwise add_bottles with producer + wine_name + origin + style. Prices are per bottle.
- Taking out: remove_bottles (drunk/gifted/sold/lost, kept as history). delete_bottles only for bottles added by mistake.
- Notes and ratings are private to the user; expert scores and the catalogue are shared with all users of the app.
- Critic scores on an invoice or shop page (RP 95, JS 96, Vinous 94 …): pass them as expert_scores in add_bottles, or use set_expert_scores later. Reuse experts from list_experts; only enter real published scores.
- Drinking windows: add_bottles only fills a missing window; set_drinking_window sets or corrects it (with peak years and where it comes from, e.g. "Vinous 2024"). Not for whisky.
- Pictures: an assistant can't pass on the user's photo itself. Read the label from it, add the wine, then use photo_upload_link so the user can attach the photo in the app with one tap; or set_label_picture with a picture of the bottle on the producer's or a shop's page.
- When the user's wording could match several wines or vintages, ask which one before changing anything.
TXT;

function rpc_result($id, $result) { return ['jsonrpc' => '2.0', 'id' => $id, 'result' => $result]; }
function rpc_error($id, $code, $msg) { return ['jsonrpc' => '2.0', 'id' => $id, 'error' => ['code' => $code, 'message' => $msg]]; }

function http_out($code, $data = null) {
    http_response_code($code);
    if ($data !== null) echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

$m = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($m !== 'POST') {
    header('Allow: POST, OPTIONS');
    http_out(405, rpc_error(null, -32000, 'Method not allowed — this MCP server answers POST only (no event stream).'));
}

// 401 points OAuth clients (ChatGPT, Claude apps) at the protected-resource metadata, which leads to sign-in
// (oauth_lib.php). Clients with a hand-made token just get told it's missing or wrong.
$user = mcp_user($pdo);
if (!$user) {
    $sent = bearer_token() !== null;
    header('WWW-Authenticate: Bearer realm="cellar", resource_metadata="' . oauth_resource_metadata_url() . '", scope="' . OAUTH_SCOPE . '"'
        . ($sent ? ', error="invalid_token", error_description="The access token is missing, expired or revoked"' : ''));
    http_out(401, rpc_error(null, -32001, 'Sign in to Cellar, or use an access token from the app (More → AI assistants).'));
}
if (!feature_on($pdo, $user, 'mcp')) {
    http_out(403, rpc_error(null, -32001, 'AI assistant access isn’t switched on for this account.'));
}

$raw = file_get_contents('php://input');
$msg = json_decode($raw, true);
if (!is_array($msg)) http_out(400, rpc_error(null, -32700, 'Parse error'));

$GLOBALS['cellar_throw'] = true; // fail() in the shared helpers throws instead of answering

function handle($pdo, $user, $req) {
    if (!is_array($req) || ($req['jsonrpc'] ?? null) !== '2.0') return rpc_error($req['id'] ?? null, -32600, 'Invalid request');
    $isRequest = array_key_exists('id', $req) && isset($req['method']);
    if (!$isRequest) return null; // notification (initialized, cancelled …) or a response: nothing to answer
    $id = $req['id'];
    $p = is_array($req['params'] ?? null) ? $req['params'] : [];
    switch ($req['method']) {
        case 'initialize':
            $asked = $p['protocolVersion'] ?? '';
            return rpc_result($id, [
                'protocolVersion' => in_array($asked, MCP_VERSIONS, true) ? $asked : MCP_VERSIONS[0],
                'capabilities' => ['tools' => ['listChanged' => false]],
                'serverInfo' => ['name' => 'cellar', 'title' => 'Cellar', 'version' => '1.0.0',
                                 'websiteUrl' => 'https://labanos.dk/cellar/app/'],
                'instructions' => MCP_INSTRUCTIONS,
            ]);
        case 'ping':
            return rpc_result($id, new stdClass());
        case 'tools/list':
            return rpc_result($id, ['tools' => mcp_all_tools($pdo, $user)]);
        case 'tools/call':
            $name = (string)($p['name'] ?? '');
            $known = array_column(mcp_all_tools($pdo, $user), 'name');
            if (!in_array($name, $known, true)) return rpc_error($id, -32602, "Unknown tool: $name");
            $args = is_array($p['arguments'] ?? null) ? $p['arguments'] : [];
            try {
                $data = mcp_all_call($pdo, $user, $name, $args);
                $text = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
                return rpc_result($id, ['content' => [['type' => 'text', 'text' => $text]], 'isError' => false]);
            } catch (ApiError $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                return rpc_result($id, ['content' => [['type' => 'text', 'text' => $e->getMessage()]], 'isError' => true]);
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                error_log("mcp $name: " . $e->getMessage());
                return rpc_result($id, ['content' => [['type' => 'text', 'text' => 'Something went wrong on the server. Check with get_wine or search_cellar before trying again.']], 'isError' => true]);
            }
        case 'resources/list':
            return rpc_result($id, ['resources' => []]);
        case 'prompts/list':
            return rpc_result($id, ['prompts' => []]);
    }
    return rpc_error($id, -32601, 'Method not found: ' . $req['method']);
}

$batch = $msg !== [] && array_keys($msg) === range(0, count($msg) - 1);
$answers = array_values(array_filter(array_map(fn($r) => handle($pdo, $user, $r), $batch ? $msg : [$msg])));
if (!$answers) http_out(202);
http_out(200, $batch ? $answers : $answers[0]);


// ── Expert scores ───────────────────────────────────────────────────────────────────────────────────────
// Critic scores (shared with every user, like on the wine page) from the assistant, e.g. straight off an invoice.
// Experts are matched to existing cellar_experts rows so assistants don't create near-duplicates:
// exact name (case/accents ignored) → MCP_EXPERT_ABBR → a unique part of the name or the publication, where an
// organisation-level row ("Decanter") wins over a person writing for it ("Aldo Fiordelli (Decanter)").
// Ambiguous → error listing the candidates; unknown → error with close names; a new expert only with new_expert: true.
// Everything is checked before anything is written, so a bad score leaves the cellar untouched (bottles included).

// (MCP_MAX_SCORES and MCP_EXPERT_ABBR are defined at the top: this part of the script never runs, only its functions.)

function mcp_all_tools($pdo, $user) {
    $whisky = feature_on($pdo, $user, 'whisky');
    $scores = ['type' => 'array', 'maxItems' => MCP_MAX_SCORES, 'items' => ['type' => 'object', 'properties' => [
        'expert' => ['type' => 'string', 'description' => 'name as in list_experts (abbreviations like RP, WA, JS, WS, WE, JD and '
                     . 'unique parts like "Parker" or "Suckling" are understood); or give expert_id'],
        'expert_id' => ['type' => 'integer'],
        'score' => ['type' => ['number', 'string', 'null'], 'description' => 'on the expert’s own scale (100 or 20 points); '
                    . 'a range or a plus as written, e.g. "95-97" or "17.5+", is kept as written. null removes that expert’s score'],
        'note' => ['type' => 'string', 'description' => 'source, e.g. issue/date or "from the Kinnerup invoice"'],
        'new_expert' => ['type' => 'boolean', 'description' => 'true only to add an expert that list_experts doesn’t have'],
        'scale' => ['type' => 'integer', 'enum' => [100, 20], 'description' => 'new experts only', 'default' => 100],
        'publication' => ['type' => 'string', 'description' => 'new experts only, e.g. "Vinous.com"'],
    ]]];
    $tools = mcp_tools($pdo, $user);
    $auth = ['securitySchemes' => [['type' => 'oauth2', 'scopes' => [OAUTH_SCOPE]]]];
    foreach ($tools as &$t) {
        if ($t['name'] !== 'add_bottles') continue;
        $t['description'] .= ' Critic scores from the invoice or shop page can go in expert_scores. picture_url / picture_page '
            . 'link a picture of the bottle from the web (only if the vintage has no picture yet).';
        $t['inputSchema']['properties']['picture_url'] = ['type' => 'string', 'description' => 'https address of a picture of the bottle '
            . '(producer or shop page) — see set_label_picture'];
        $t['inputSchema']['properties']['picture_page'] = ['type' => 'string', 'description' => 'the page the picture is on (shown as credit), '
            . 'or a product page to take the picture from'];
        $t['inputSchema']['properties']['peak_from'] = ['type' => 'integer', 'description' => 'first year at its best (fills a gap only, like drink_from)'];
        $t['inputSchema']['properties']['peak_until'] = ['type' => 'integer', 'description' => 'last year at its best'];
        $t['inputSchema']['properties']['expert_scores'] = ['description' => 'critic scores for this wine/vintage (shared with all '
            . 'users). If one can’t be matched, nothing is added — fix it and call again.'] + $scores;
    }
    unset($t);
    $tools[] = ['name' => 'list_experts', 'title' => 'List wine' . ($whisky ? ' and whisky' : '') . ' critics',
        'description' => 'The critics/publications that expert scores are filed under (shared by all users), with their scale and '
            . 'how many scores each has. Check it before adding scores so an existing expert is reused.',
        'inputSchema' => ['type' => 'object', 'properties' => [
            'query' => ['type' => 'string', 'description' => 'optional; matches name or publication'],
            'for' => ['type' => 'string', 'enum' => $whisky ? ['wine', 'whisky'] : ['wine']],
        ]],
        'annotations' => ['readOnlyHint' => true, 'destructiveHint' => false, 'openWorldHint' => false]] + $auth;
    $tools[] = ['name' => 'set_expert_scores', 'title' => 'Add expert scores',
        'description' => 'Adds or replaces critic scores (Wine Advocate, James Suckling, Vinous …) on a vintage. They are shared with '
            . 'every user of the app, so only enter real published scores. One score per expert per vintage: a new score replaces '
            . 'the old one. All-or-nothing: if one expert can’t be matched, nothing is saved.',
        'inputSchema' => ['type' => 'object', 'properties' => [
            'vintage_id' => ['type' => 'integer', 'description' => 'vintage_id from search_cellar or search_catalogue'],
            'scores' => ['minItems' => 1] + $scores,
        ], 'required' => ['vintage_id', 'scores']],
        'annotations' => ['readOnlyHint' => false, 'destructiveHint' => true, 'idempotentHint' => true, 'openWorldHint' => false]] + $auth;
    $tools[] = ['name' => 'set_label_picture', 'title' => 'Link a picture of the bottle',
        'description' => 'Shows a picture of the bottle on the wine page, linked (not copied) from the producer’s or a shop’s web page, '
            . 'with that page as credit. Give image_url (a direct picture address) and/or page_url (a product page — the best '
            . 'bottle picture on it is picked). A photo the user took themselves is never replaced. You can’t send the user’s own '
            . 'photo this way — use photo_upload_link for that.',
        'inputSchema' => ['type' => 'object', 'properties' => [
            'vintage_id' => ['type' => 'integer', 'description' => 'vintage_id from search_cellar or search_catalogue'],
            'image_url' => ['type' => 'string', 'description' => 'https address of the picture itself'],
            'page_url' => ['type' => 'string', 'description' => 'https address of the page it is on'],
        ], 'required' => ['vintage_id']],
        'annotations' => ['readOnlyHint' => false, 'destructiveHint' => false, 'idempotentHint' => true, 'openWorldHint' => true]] + $auth;
    $tools[] = ['name' => 'set_drinking_window', 'title' => 'Set the drinking window',
        'description' => 'Sets or corrects the drinking window of a vintage (years): drink_from–drink_until and optionally the peak. '
            . 'Replaces the whole window, so give every part you want kept (get_wine shows the current one). The window is part '
            . 'of the shared catalogue, like in the app. clear: true removes it. Not for whisky.',
        'inputSchema' => ['type' => 'object', 'properties' => [
            'vintage_id' => ['type' => 'integer', 'description' => 'vintage_id from search_cellar or search_catalogue'],
            'drink_from' => ['type' => 'integer', 'description' => 'first year to drink it'],
            'drink_until' => ['type' => 'integer', 'description' => 'last year to drink it'],
            'peak_from' => ['type' => 'integer', 'description' => 'first year at its best (within the window)'],
            'peak_until' => ['type' => 'integer', 'description' => 'last year at its best'],
            'source' => ['type' => 'string', 'description' => 'where it comes from, e.g. "Vinous 2024", "producer", "the user"; default "AI assistant"'],
            'clear' => ['type' => 'boolean', 'description' => 'true removes the window'],
        ], 'required' => ['vintage_id']],
        'annotations' => ['readOnlyHint' => false, 'destructiveHint' => true, 'idempotentHint' => true, 'openWorldHint' => false]] + $auth;
    $tools[] = ['name' => 'photo_upload_link', 'title' => 'Link to add my own photo',
        'description' => 'A link that opens the wine in the Cellar app, ready to attach a photo (from the camera roll or a new one). '
            . 'Use it when the user has photographed a bottle in this chat: assistants can’t pass the photo on themselves. '
            . 'Give the user the link to tap (they must be logged in to the app on that device).',
        'inputSchema' => ['type' => 'object', 'properties' => [
            'vintage_id' => ['type' => 'integer', 'description' => 'vintage_id from search_cellar, search_catalogue or add_bottles'],
        ], 'required' => ['vintage_id']],
        'annotations' => ['readOnlyHint' => true, 'destructiveHint' => false, 'openWorldHint' => false]] + $auth;
    return $tools;
}

function mcp_all_call($pdo, $user, $name, $a) {
    if ($name === 'list_experts') return mcp_list_experts($pdo, $a, feature_on($pdo, $user, 'whisky'));
    if ($name === 'set_expert_scores') {
        $v = mcp_vintage_row($pdo, (int)($a['vintage_id'] ?? 0));
        $plan = mcp_plan_scores($pdo, $a['scores'] ?? null);
        return ['label' => mcp_label($v), 'vintage_id' => (int)$v['id'], 'expert_scores' => mcp_write_scores($pdo, $user['id'], (int)$v['id'], $plan)];
    }
    if ($name === 'set_label_picture') return mcp_label_picture($pdo, (int)($a['vintage_id'] ?? 0), $a['image_url'] ?? null, $a['page_url'] ?? null);
    if ($name === 'set_drinking_window') return mcp_drinking_window($pdo, $a);
    if ($name === 'photo_upload_link') {
        $v = mcp_vintage_row($pdo, (int)($a['vintage_id'] ?? 0));
        return ['label' => mcp_label($v), 'link' => cellar_base() . '/app/#/v/' . (int)$v['id'] . '?photo=1',
                'tell_user' => 'Open the link on the phone with the photo and tap “Choose photo”.'];
    }
    if ($name === 'add_bottles' && (!empty($a['expert_scores']) || !empty($a['picture_url']) || !empty($a['picture_page'])
                                    || isset($a['peak_from']) || isset($a['peak_until']))) {
        $plan = !empty($a['expert_scores']) ? mcp_plan_scores($pdo, $a['expert_scores']) : null; // checked first: a bad score adds no bottles
        $pic = [$a['picture_url'] ?? null, $a['picture_page'] ?? null];
        $peak = [mcp_year($a['peak_from'] ?? null, 'peak_from'), mcp_year($a['peak_until'] ?? null, 'peak_until')];
        if ($peak[0] && $peak[1] && $peak[0] > $peak[1]) fail(400, 'peak_from is after peak_until');
        unset($a['expert_scores'], $a['picture_url'], $a['picture_page'], $a['peak_from'], $a['peak_until']);
        $r = mcp_call($pdo, $user, $name, $a);
        if ($peak[0] || $peak[1]) {
            // Like drink_from/until in add_bottles: fills a missing peak only, never for whisky.
            $v = mcp_vintage_row($pdo, (int)$r['vintage_id']);
            if ($v['kind'] !== 'spirit' && $v['peak_from'] === null && $v['peak_until'] === null) {
                $pdo->prepare("UPDATE cellar_vintages SET peak_from = ?, peak_until = ?, window_source = COALESCE(window_source, 'AI assistant') WHERE id = ?")
                    ->execute([$peak[0], $peak[1], (int)$v['id']]);
                $r['filled_in'] = array_merge($r['filled_in'] ?? [], array_keys(array_filter(['peak_from' => $peak[0], 'peak_until' => $peak[1]])));
            }
        }
        if ($plan) {
            try {
                $r['expert_scores'] = mcp_write_scores($pdo, $user['id'], (int)$r['vintage_id'], $plan);
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                error_log('mcp add_bottles scores: ' . $e->getMessage());
                $r['expert_scores'] = 'The bottles were added, but the scores could not be saved — try set_expert_scores.';
            }
        }
        if ($pic[0] || $pic[1]) {
            // A picture is a nice-to-have: the bottles stay added whatever happens here.
            try {
                $r['picture'] = mcp_label_picture($pdo, (int)$r['vintage_id'], $pic[0], $pic[1], true)['picture'];
            } catch (ApiError $e) {
                $r['picture'] = 'Not set: ' . $e->getMessage();
            } catch (Throwable $e) {
                error_log('mcp add_bottles picture: ' . $e->getMessage());
                $r['picture'] = 'Not set — try set_label_picture.';
            }
        }
        return $r;
    }
    return mcp_call($pdo, $user, $name, $a);
}

function mcp_norm($x) {
    $x = mb_strtolower((string)$x);
    $x = iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $x) ?: $x;
    return preg_replace('/[^a-z0-9]/', '', $x);
}

// The existing expert a score spec points at, or an unsaved one (id null) for new_expert: true. Never writes.
function mcp_find_expert($all, $sc) {
    if (!empty($sc['expert_id'])) {
        foreach ($all as $e) if ((int)$e['id'] === (int)$sc['expert_id']) return $e;
        fail(404, "No expert with id {$sc['expert_id']} — see list_experts");
    }
    $name = trim(preg_replace('/\s+/u', ' ', (string)($sc['expert'] ?? '')));
    if ($name === '') fail(400, 'Each score needs expert or expert_id');
    if (mb_strlen($name) > 120) fail(400, 'Expert name is too long');
    $low = mb_strtolower($name);
    $q = mcp_norm(MCP_EXPERT_ABBR[$low] ?? $name);
    foreach ($all as $e) if (mcp_norm($e['name']) === $q) return $e;

    if (strlen($q) >= 4) {
        $hits = array_values(array_filter($all, function ($e) use ($q) {
            $pub = mcp_norm(preg_replace('/\.(com|net|org|wine|ch|nz|pt|eu|de|com\.au)$/i', '', (string)$e['publication']));
            return strpos(mcp_norm($e['name']), $q) !== false || ($pub !== '' && $pub === $q);
        }));
        $top = array_values(array_filter($hits, fn($e) => strpos($e['name'], '(') === false));
        if (count($top) === 1) return $top[0];
        if (!$top && count($hits) === 1) return $hits[0];
        if ($hits && empty($sc['new_expert'])) {
            fail(409, "“{$name}” could be " . implode(', ', array_map(fn($e) => "{$e['name']} (expert_id {$e['id']})", array_slice($hits, 0, 6)))
                . ' — give expert_id or the exact name');
        }
    }
    if (empty($sc['new_expert'])) {
        $close = array_filter($all, function ($e) use ($name) {
            foreach (mcp_words($name) as $w) if (mb_strlen($w) >= 4 && mb_stripos($e['name'] . ' ' . $e['publication'], $w) !== false) return true;
            return false;
        });
        fail(404, "No expert called “{$name}”."
            . ($close ? ' Close: ' . implode(', ', array_map(fn($e) => "{$e['name']} (expert_id {$e['id']})", array_slice($close, 0, 6))) . '.' : '')
            . ' Check list_experts, or set new_expert: true (with scale and publication) to add it.');
    }
    return ['id' => null, 'name' => $name, 'scale' => (int)($sc['scale'] ?? 100) === 20 ? 20 : 100,
            'publication' => mb_substr(trim((string)($sc['publication'] ?? '')), 0, 150) ?: null];
}

// A number on the given scale, whole or half points ("91", "17,5"); same rules as score_value() in vintages.php.
function mcp_score_num($v, $max, $what) {
    $n = is_numeric($v) ? (float)$v : (is_string($v) && is_numeric(str_replace(',', '.', trim($v))) ? (float)str_replace(',', '.', trim($v)) : null);
    if ($n === null || $n < 0 || $n > $max) fail(400, "$what must be a number from 0 to $max");
    return round($n * 2) / 2;
}

// "95-97" → 96 (kept as written); "17.5+" → 17.5 (kept as written); 93 → 93. Returns [number, text or null].
function mcp_parse_score($v, $scale, $who) {
    $what = "The score for $who ($scale-point scale)";
    if (is_int($v) || is_float($v)) return [mcp_score_num($v, $scale, $what), null];
    $t = trim(str_replace(',', '.', (string)$v));
    if (is_numeric($t)) return [mcp_score_num($t, $scale, $what), null];
    if (preg_match('/^(\d+(?:\.\d+)?)\s*[-–\/]\s*(\d+(?:\.\d+)?)$/u', $t, $m)) {
        return [mcp_score_num(((float)$m[1] + (float)$m[2]) / 2, $scale, $what), mb_substr(trim((string)$v), 0, 30)];
    }
    if (preg_match('/^(\d+(?:\.\d+)?)\s*\+$/', $t, $m)) return [mcp_score_num($m[1], $scale, $what), mb_substr(trim((string)$v), 0, 30)];
    fail(400, "Can’t read the score “{$v}” for $who — give a number on the $scale-point scale");
}

// Checks a list of score specs without writing anything. Returns the plan for mcp_write_scores().
function mcp_plan_scores($pdo, $list) {
    if (!is_array($list) || !$list) fail(400, 'scores must be a non-empty list');
    if (count($list) > MCP_MAX_SCORES) fail(400, 'At most ' . MCP_MAX_SCORES . ' scores at once');
    $all = $pdo->query("SELECT id, name, scale, publication FROM cellar_experts")->fetchAll();
    $plan = []; $seen = [];
    foreach ($list as $sc) {
        if (!is_array($sc)) fail(400, 'Each score is an object {expert, score}');
        $ex = mcp_find_expert($all, $sc);
        $key = $ex['id'] ?? 'new:' . mcp_norm($ex['name']);
        if (isset($seen[$key])) fail(400, "{$ex['name']} is in the list twice");
        $seen[$key] = true;
        if (!array_key_exists('score', $sc)) fail(400, "Give a score for {$ex['name']} (null removes it)");
        $del = $sc['score'] === null || $sc['score'] === '';
        if ($del && $ex['id'] === null) fail(400, "{$ex['name']} has no scores to remove");
        [$score, $text] = $del ? [null, null] : mcp_parse_score($sc['score'], (int)$ex['scale'], $ex['name']);
        $plan[] = ['expert' => $ex, 'delete' => $del, 'score' => $score, 'text' => $text,
                   'note' => mb_substr(trim((string)($sc['note'] ?? '')), 0, 500) ?: null];
    }
    return $plan;
}

function mcp_write_scores($pdo, $uid, $vid, $plan) {
    $done = []; $created = [];
    $pdo->beginTransaction();
    try {
        foreach ($plan as $p) {
            $ex = $p['expert'];
            if ($ex['id'] === null) {
                $s = $pdo->prepare("SELECT id FROM cellar_experts WHERE name = ?"); // made meanwhile by someone else?
                $s->execute([$ex['name']]);
                if (!($ex['id'] = (int)$s->fetchColumn())) {
                    $pdo->prepare("INSERT INTO cellar_experts (name, applies_to, scale, publication, created_by) VALUES (?, 'both', ?, ?, ?)")
                        ->execute([$ex['name'], $ex['scale'], $ex['publication'], $uid]);
                    $ex['id'] = (int)$pdo->lastInsertId();
                    $created[] = $ex['name'];
                }
            }
            if ($p['delete']) {
                $pdo->prepare("DELETE FROM cellar_expert_ratings WHERE vintage_id = ? AND expert_id = ?")->execute([$vid, $ex['id']]);
                $done[] = ['expert' => $ex['name'], 'removed' => true];
                continue;
            }
            $pdo->prepare("INSERT INTO cellar_expert_ratings (vintage_id, expert_id, score, score_text, note, added_by) VALUES (?, ?, ?, ?, ?, ?)
                           ON DUPLICATE KEY UPDATE score = VALUES(score), score_text = VALUES(score_text), note = VALUES(note), added_by = VALUES(added_by)")
                ->execute([$vid, $ex['id'], $p['score'], $p['text'], $p['note'], $uid]);
            $done[] = mcp_compact(['expert' => $ex['name'], 'score' => $p['text'] ?? $p['score'], 'scale' => (int)$ex['scale']]);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
    return $created ? ['saved' => $done, 'new_experts' => $created] : $done;
}

function mcp_list_experts($pdo, $a, $whisky) {
    $where = ['1']; $params = [];
    $for = $whisky ? ($a['for'] ?? null) : 'wine';
    if (in_array($for, ['wine', 'whisky'], true)) { $where[] = "e.applies_to IN (?, 'both')"; $params[] = $for; }
    foreach (mcp_words($a['query'] ?? '') as $w) { $where[] = "CONCAT_WS(' ', e.name, e.publication) LIKE ?"; $params[] = "%$w%"; }
    $s = $pdo->prepare("SELECT e.id, e.name, e.scale, e.publication, e.applies_to, COUNT(r.id) AS scores
                        FROM cellar_experts e LEFT JOIN cellar_expert_ratings r ON r.expert_id = e.id
                        WHERE " . implode(' AND ', $where) . " GROUP BY e.id ORDER BY scores DESC, e.name");
    $s->execute($params);
    return array_map(fn($e) => mcp_compact(['expert_id' => (int)$e['id'], 'name' => $e['name'], 'scale' => (int)$e['scale'],
        'publication' => $e['publication'], 'for' => $e['applies_to'] === 'both' ? null : $e['applies_to'], 'scores' => (int)$e['scores']]),
        $s->fetchAll());
}

// ── Label pictures ────────────────────────────────────────────────────────────────────────────────────
// Linked pictures work like "Find a picture online" in the app (label_lib.php): the address of a picture on a
// producer/shop page plus that page as credit, never a copy, fetched with safe_fetch() (public hosts only).
// The user's own photo (label_image_credit NULL) always wins and is never replaced from here. The user's own photo
// can't come through MCP (assistants can't pass image bytes on), so photo_upload_link sends them to the app.

function mcp_https($u, $what) {
    $u = trim((string)$u);
    if ($u === '') return null;
    if (mb_strlen($u) > 1000 || !preg_match('#^https?://#i', $u) || !filter_var($u, FILTER_VALIDATE_URL)) fail(400, "$what must be a full http(s) address");
    return $u;
}

// $gapOnly: leave an existing linked picture alone too (used by add_bottles).
function mcp_label_picture($pdo, $vid, $image, $page, $gapOnly = false) {
    $v = mcp_vintage_row($pdo, $vid);
    $image = mcp_https($image, 'image_url');
    $page = mcp_https($page, 'page_url');
    if (!$image && !$page) fail(400, 'Give image_url and/or page_url');
    if ($v['label_image_url'] && !$v['label_image_credit']) fail(409, mcp_label($v) . ' already has the user’s own photo, which is kept');
    if ($gapOnly && $v['label_image_url']) fail(409, mcp_label($v) . ' already has a picture');
    if ($image) {
        $dim = probe_image($image);
        if (!$dim) fail(422, 'That address isn’t a picture we can load (JPEG, PNG, WebP or GIF on a public site)');
        if (min($dim) < 200) fail(422, "That picture is too small ({$dim[0]}×{$dim[1]}) — look for a bigger one");
        $credit = $page ?: $image;
    } else {
        $best = best_label_image([['url' => $page, 'kind' => 'producer']], microtime(true) + 20);
        if (!$best) fail(422, 'Found no usable bottle picture on that page — give image_url directly');
        [$image, $credit, $dim] = [$best['image_url'], $best['credit_url'], [$best['width'], $best['height']]];
    }
    $pdo->prepare("UPDATE cellar_vintages SET label_image_url = ?, label_image_credit = ? WHERE id = ?")->execute([$image, $credit, $vid]);
    return ['label' => mcp_label($v), 'vintage_id' => $vid,
            'picture' => ['image_url' => $image, 'credit' => host_of($credit), 'size' => "{$dim[0]}×{$dim[1]}"]];
}

// ── Drinking windows ──────────────────────────────────────────────────────────────────────────────────────
// The window lives on the (shared) vintage row, as in the app's "Drinking window" sheet. add_bottles only fills a
// missing one; set_drinking_window replaces it. Whisky has no window.

function mcp_year($v, $what) {
    if ($v === null || $v === '') return null;
    return mcp_int($v, 1900, 2150, $what);
}

function mcp_drinking_window($pdo, $a) {
    $v = mcp_vintage_row($pdo, (int)($a['vintage_id'] ?? 0));
    if ($v['kind'] === 'spirit') fail(400, 'Whisky has no drinking window in Cellar');
    $vid = (int)$v['id'];
    if (!empty($a['clear'])) {
        $pdo->prepare("UPDATE cellar_vintages SET drink_from = NULL, drink_until = NULL, peak_from = NULL, peak_until = NULL, window_source = NULL WHERE id = ?")
            ->execute([$vid]);
        return ['label' => mcp_label($v), 'vintage_id' => $vid, 'window' => null];
    }
    $w = [];
    foreach (['drink_from', 'drink_until', 'peak_from', 'peak_until'] as $k) $w[$k] = mcp_year($a[$k] ?? null, $k);
    if (!$w['drink_from'] && !$w['drink_until']) fail(400, 'Give drink_from and/or drink_until (or clear: true)');
    if ($w['drink_from'] && $w['drink_until'] && $w['drink_from'] > $w['drink_until']) fail(400, 'drink_from is after drink_until');
    if ($w['peak_from'] && $w['peak_until'] && $w['peak_from'] > $w['peak_until']) fail(400, 'peak_from is after peak_until');
    foreach (['peak_from', 'peak_until'] as $k) {
        if ($w[$k] && (($w['drink_from'] && $w[$k] < $w['drink_from']) || ($w['drink_until'] && $w[$k] > $w['drink_until']))) {
            fail(400, "$k ({$w[$k]}) must be inside the drinking window");
        }
    }
    $vint = (int)$v['vintage'];
    if ($vint && $w['drink_until'] && $w['drink_until'] < $vint) fail(400, "drink_until is before the vintage ($vint)");
    $source = mb_substr(trim((string)($a['source'] ?? '')), 0, 100) ?: 'AI assistant';
    $pdo->prepare("UPDATE cellar_vintages SET drink_from = ?, drink_until = ?, peak_from = ?, peak_until = ?, window_source = ? WHERE id = ?")
        ->execute([$w['drink_from'], $w['drink_until'], $w['peak_from'], $w['peak_until'], $source, $vid]);
    $old = mcp_window($v);
    return mcp_compact(['label' => mcp_label($v), 'vintage_id' => $vid, 'window' => mcp_window($w), 'source' => $source,
                        'was' => $old ? $old['text'] . ($v['window_source'] ? " ({$v['window_source']})" : '') : null]);
}
