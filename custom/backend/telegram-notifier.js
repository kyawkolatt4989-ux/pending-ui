const { decryptSecret } = require('./secret-store');

module.exports = async function notifyTelegram(db, eventKey, messages) {
  if (process.env.PENDING_UI_ALLOW_TELEGRAM !== '1') {
    return { sent: false, skipped: true, reason: 'Telegram sending is disabled.' };
  }

  try {
    const get = key => {
      const row = db.prepare(
        'SELECT setting_value FROM settings WHERE setting_key=?'
      ).get(key);
      return row?.setting_value || '';
    };

    if (get('telegram_enabled') !== '1') return;

    const encrypted = get('telegram_token');
    if (!encrypted) return;

    const chats = get('telegram_admin_chat_ids')
      .split(',')
      .map(x => x.trim())
      .filter(Boolean)
      .map(item => {
        const m = item.match(/^(-?\d{1,20})(?::([1-9]\d{0,9}))?$/);
        return m ? { id: m[1], topic: m[2] || null } : null;
      })
      .filter(Boolean);

    if (!chats.length) return;

    const language = get('telegram_language') === 'my' ? 'my' : 'en';
    const message = messages[language] || messages.en;
    if (!message) return;

    const token = decryptSecret(encrypted);
    const base = get('telegram_api_server') || 'https://api.telegram.org';

    db.exec(`
      CREATE TABLE IF NOT EXISTS telegram_notification_events (
        event_key TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        sent_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(event_key, chat_id)
      )
    `);

    for (const chat of chats) {
      const exists = db.prepare(`
        SELECT 1 FROM telegram_notification_events
        WHERE event_key=? AND chat_id=?
      `).get(eventKey, chat.id);

      if (exists) continue;

      const payload = { chat_id: chat.id, text: message };
      if (chat.topic) payload.message_thread_id = Number(chat.topic);

      const response = await fetch(`${base}/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12000)
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        console.error('[Telegram] Notification delivery failed:', data.description || response.status);
        continue;
      }

      db.prepare(`
        INSERT OR IGNORE INTO telegram_notification_events
        (event_key, chat_id) VALUES (?, ?)
      `).run(eventKey, chat.id);
    }
  } catch (error) {
    console.error('[Telegram] Notification error:', error.message);
  }
};
