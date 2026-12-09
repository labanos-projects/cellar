// AI assistants (flag 'mcp'): let Claude, ChatGPT, Cursor … use your cellar through the MCP server (php/mcp.php).
// Apps that sign in themselves (ChatGPT, the Claude apps — OAuth, oauth_*.php) show up under "Connected apps";
// tools that take a pasted token use an access token, shown once with ready-to-paste setup.
import { h, mount, toast } from '../dom.js';
import { api } from '../api.js';
import { sheet } from '../sheet.js';
import { backToMore } from './more.js';
import '../assistants.css';

const when = (s) => {
  if (!s) return 'never';
  try { return new Date(String(s).replace(' ', 'T')).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; }
};

async function copy(text, what) {
  try { await navigator.clipboard.writeText(text); toast(`${what} copied.`); }
  catch { toast('Couldn’t copy — select the text and copy it by hand.', 'err'); }
}

// A block of text to paste somewhere, with its own Copy button.
const snippet = (label, text, hint) => h('div', { class: 'ai-snippet' },
  h('div', { class: 'ai-snippet-head' }, h('span', {}, label),
    h('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => copy(text, label) }, 'Copy')),
  h('pre', { tabindex: 0 }, text),
  hint ? h('p', { class: 'hint' }, hint) : null);

function setupFor(url, token) {
  const json = JSON.stringify({ mcpServers: { cellar: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
  // mcp-remote bridges Claude Desktop's local config to a remote server. The header goes through env
  // (no spaces in args — some clients split them on Windows), as mcp-remote's README recommends.
  const desktop = JSON.stringify({ mcpServers: { cellar: { command: 'npx',
    args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${AUTH_HEADER}'],
    env: { AUTH_HEADER: `Bearer ${token}` } } } }, null, 2);
  return [
    snippet('Claude Code', `claude mcp add --transport http cellar ${url} --header "Authorization: Bearer ${token}"`,
      'Run it in a terminal. Add --scope user to have the cellar in every project.'),
    snippet('Cursor, VS Code, Windsurf …', json, 'Paste into the tool’s MCP settings (mcp.json).'),
    snippet('Claude Desktop', desktop, 'Settings → Developer → Edit config, paste under mcpServers, restart Claude. Needs Node.js.'),
  ];
}

export async function assistantsView(root) {
  let data;
  try { data = await api.tokens(); }
  catch (e) {
    if (e.status === 404) { mount(root, backToMore('AI assistants'), h('p', { class: 'empty-inline' }, 'AI assistants aren’t switched on for you yet.')); return; }
    throw e;
  }
  const reload = () => assistantsView(root);
  const { mcp_url: url, tokens, apps = [] } = data;

  const fresh = h('div', { class: 'ai-fresh', hidden: true });
  const name = h('input', { type: 'text', maxlength: 80, placeholder: 'e.g. Claude on my laptop', 'aria-label': 'Token name' });
  const make = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Create token');
  const err = h('p', { class: 'form-error', role: 'alert' });
  const form = h('form', { class: 'fr-invite-form', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; make.disabled = true;
    try {
      const t = await api.createToken(name.value.trim());
      name.value = '';
      mount(fresh,
        h('p', { class: 'ai-warn' }, 'Copy your token now — it won’t be shown again. Anyone with it can read and change your cellar.'),
        snippet('Token', t.token),
        h('h3', {}, 'Set it up'),
        ...setupFor(url, t.token),
        h('button', { type: 'button', class: 'btn btn-wide', onclick: reload }, 'Done'));
      fresh.hidden = false;
      form.hidden = true;
      fresh.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (ex) { err.textContent = ex.message; }
    make.disabled = false;
  } }, name, make);

  const revoke = (t) => sheet(`Revoke “${t.name}”?`,
    h('p', { class: 'hint' }, 'The assistant using it loses access to your cellar at once. You can make a new token any time.'),
    { confirm: 'Revoke', danger: true, onConfirm: async () => { await api.revokeToken(t.id); toast('Token revoked.'); reload(); } });

  const disconnect = (a) => sheet(`Disconnect ${a.name}?`,
    h('p', { class: 'hint' }, 'It loses access to your cellar at once. You can connect it again any time — you’ll be asked to sign in.'),
    { confirm: 'Disconnect', danger: true, onConfirm: async () => { await api.disconnectApp(a.id); toast(`${a.name} disconnected.`); reload(); } });

  // Where to paste the address in the apps that sign in themselves. `note` = who can use it (plans, countries).
  const how = (name, steps, note) => h('details', { class: 'ai-how' }, h('summary', {}, name),
    note ? h('p', { class: 'hint ai-how-note' }, note) : null,
    h('ol', {}, steps.map((s) => h('li', {}, s))));

  mount(root, backToMore('AI assistants', 'Use your cellar from Claude, ChatGPT …'),
    h('section', { class: 'block' },
      h('p', { class: 'hint' }, 'Connect an AI assistant to your cellar, then just ask: “what should I open with lamb tonight?”, “add the 6 Barolos I bought today, 1,200 kr for all”, “we drank the Musar — it was lovely”. Most assistants ask you to approve each change.')),
    h('section', { class: 'block' },
      h('h2', {}, 'Connect an app'),
      h('p', { class: 'hint' }, 'Add Cellar as a connector with this address. The app sends you here to log in and allow it — no token to copy.'),
      snippet('Server address', url),
      how('ChatGPT (web)', [
        'Open chatgpt.com/plugins → Add → Create MCP App (may be called “Create custom MCP server”).',
        'Name it Cellar, paste the server address, choose OAuth.',
        'Create, then install it and sign in to Cellar when asked.',
        'In a chat, type @ and pick Cellar.',
      ], 'Needs a paid ChatGPT plan (Plus, Pro, Business, Enterprise or Edu). Not on the free plan.'),
      how('Claude (web, desktop or mobile)', [
        'Settings → Connectors → Add custom connector.',
        'Name it Cellar and paste the server address.',
        'Connect, then sign in to Cellar when asked.',
      ]),
      how('Gemini (web)', [
        'On gemini.google.com: Settings → Connected Apps (under Personal Intelligence if you don’t see it).',
        'Custom apps → Add a custom app → paste the server address.',
        'Next, then sign in to Cellar when asked. It then works in the Gemini mobile app too.',
      ], 'Works from Denmark on a personal Google account (tested). Google officially lists custom apps as US-only, English, 18+ and needing Gemini history on, so the option may not show for everyone.')),
    h('section', { class: 'block' },
      h('h2', {}, apps.length ? `Connected apps (${apps.length})` : 'Connected apps'),
      apps.length
        ? h('ul', { class: 'fr-list' }, apps.map((a) => h('li', { class: 'fr-item' },
            h('div', { class: 'fr-main' }, h('span', { class: 'fr-name' }, a.name),
              h('small', {}, `${a.host ? `${a.host} · ` : ''}connected ${when(a.created_at)} · last used ${when(a.last_used_at)}`)),
            h('button', { class: 'btn btn-small btn-ghost', onclick: () => disconnect(a), 'aria-label': `Disconnect ${a.name}` }, 'Disconnect'))))
        : h('p', { class: 'hint' }, 'None yet.')),
    h('section', { class: 'block' },
      h('h2', {}, 'New access token'),
      h('p', { class: 'hint' }, 'For Claude Code, Cursor and other tools that take a server address and a token.'),
      form, err, fresh),
    h('section', { class: 'block' },
      h('h2', {}, tokens.length ? `Your access tokens (${tokens.length})` : 'Your access tokens'),
      tokens.length
        ? h('ul', { class: 'fr-list' }, tokens.map((t) => h('li', { class: 'fr-item' },
            h('div', { class: 'fr-main' }, h('span', { class: 'fr-name' }, t.name),
              h('small', {}, `…${t.token_hint} · made ${when(t.created_at)} · last used ${when(t.last_used_at)}`)),
            h('button', { class: 'btn btn-small btn-ghost', onclick: () => revoke(t), 'aria-label': `Revoke ${t.name}` }, 'Revoke'))))
        : h('p', { class: 'hint' }, 'None yet.')),
  );
}
