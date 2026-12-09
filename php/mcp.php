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
// issued by OAuth sign-in (oauth_*.php), never an app session token. The tools themselves are in mcp_lib.php.
//
//   claude mcp add --transport http cellar https://labanos.dk/cellar/mcp.php --header "Authorization: Bearer cellar_…"
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/mcp_lib.php';
mcp_migrate($pdo);
value_migrate($pdo); // the value tables may not exist yet if value.php has never run

const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MCP_INSTRUCTIONS = <<<TXT
Cellar is the user's personal wine (and possibly whisky) cellar: one row per physical bottle, grouped by wine, vintage and bottle size.
- Find bottles with search_cellar (no arguments = the whole cellar; drink="drinkable" for what to open now), then get_wine for details. Ids from one call feed the next (vintage_id, wine_id).
- Drinking windows are years; status hold/ready/peak/soon/past is worked out for the current year. Prices and values are in DKK unless a currency is given.
- Adding: search_catalogue first and reuse wine_id/vintage_id when the wine is there; otherwise add_bottles with producer + wine_name + origin + style. Prices are per bottle.
- Taking out: remove_bottles (drunk/gifted/sold/lost, kept as history). delete_bottles only for bottles added by mistake.
- Notes and ratings are private to the user; expert scores and the catalogue are shared with all users of the app.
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
            return rpc_result($id, ['tools' => mcp_tools($pdo, $user)]);
        case 'tools/call':
            $name = (string)($p['name'] ?? '');
            $known = array_column(mcp_tools($pdo, $user), 'name');
            if (!in_array($name, $known, true)) return rpc_error($id, -32602, "Unknown tool: $name");
            $args = is_array($p['arguments'] ?? null) ? $p['arguments'] : [];
            try {
                $data = mcp_call($pdo, $user, $name, $args);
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
