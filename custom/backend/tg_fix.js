const fs = require('fs');
const p = '/opt/pending-ui/backend/core-routes.js';
const bak = '/tmp/core-routes.js.bak';
if (fs.existsSync(bak)) fs.copyFileSync(bak, p);
let s = fs.readFileSync(p, 'utf8');
const i = s.indexOf('/api/telegram/test');
if (i < 0) { console.error('no_route'); process.exit(1); }
const start = s.lastIndexOf('app.post', i);
const after = s.indexOf("app.put('/api/auth/password'", i);
const end = after > i ? after : s.indexOf('});', i) + 3;
const route = [
  "app.post('/api/telegram/test', requireAuth, (req, res) => {",
  "  const b = req.body || {};",
  "  const keys = ['telegram_token','telegram_bot_token','bot_token','tg_token','token'];",
  "  const ckeys = ['telegram_chat_id','telegram_admin_chat_id','telegram_chat','tg_chat_id','chat_id','chatId'];",
  "  let t = String(b.token || b.telegram_token || b.bot_token || process.env.TELEGRAM_BOT_TOKEN || '').trim();",
  "  let c = String(b.chatId || b.chat_id || b.telegram_chat_id || b.telegram_admin_chat_id || process.env.TELEGRAM_CHAT_ID || '').trim();",
  "  try { if (!t) for (const k of keys) { const v = get(k); if (v) { t = String(v).trim(); break; } } } catch (_) {}",
  "  try { if (!c) for (const k of ckeys) { const v = get(k); if (v) { c = String(v).trim(); break; } } } catch (_) {}",
  "  if (!t || !c) return res.status(400).json({ error: 'Missing Telegram token or chat ID.', gotToken: Boolean(t), gotChatId: Boolean(c) });",
  "  fetch('https://api.telegram.org/bot' + t + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: c, text: 'Pending UI test message' }) })",
  "    .then(r => r.json())",
  "    .then(o => o.ok ? res.json({ ok: true, message: 'Test message sent.' }) : res.status(502).json({ error: o.description || 'Telegram API error' }))",
  "    .catch(e => res.status(500).json({ error: e.message || 'Send failed' }));",
  "});",
  "",
  "  "
].join('\n');
fs.writeFileSync(p, s.slice(0, start) + route + s.slice(end));
console.log('PATCHED_OK');
