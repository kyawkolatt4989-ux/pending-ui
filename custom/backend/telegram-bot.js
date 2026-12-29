'use strict';

const { DatabaseSync } = require('node:sqlite');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { encryptSecret, decryptSecret } = require('./secret-store');
const { makeLink } = require('./client-service');

const ROOT = path.resolve(process.env.PENDING_UI_HOME || path.join(__dirname, '..'));
const DATA_DIR = path.resolve(
  process.env.PENDING_UI_DATA_DIR || path.join(ROOT, 'database')
);
const db = new DatabaseSync(path.join(DATA_DIR, 'panel.db'));
require('./ensure-renewal-column')(db);
const PAYMENT_DIR = path.join(DATA_DIR, 'storage/payments');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const get = key => db.prepare(
  'SELECT setting_value FROM settings WHERE setting_key=?'
).get(key)?.setting_value || '';

const stateGet = key => db.prepare(
  'SELECT state_value FROM telegram_bot_state WHERE state_key=?'
).get(key)?.state_value || '';

const stateSet = (key, value) => db.prepare(`
  INSERT INTO telegram_bot_state(state_key,state_value,updated_at)
  VALUES(?,?,CURRENT_TIMESTAMP)
  ON CONFLICT(state_key) DO UPDATE SET
    state_value=excluded.state_value,updated_at=CURRENT_TIMESTAMP
`).run(key, String(value));

const sessionGet = id => {
  const row = db.prepare(`
    SELECT * FROM telegram_customer_sessions
    WHERE telegram_user_id=? AND expires_at>CURRENT_TIMESTAMP
  `).get(String(id));
  if (!row) return null;
  try { return { state: row.state, data: JSON.parse(row.data_json) }; }
  catch { return null; }
};

const sessionSet = (id, state, data={}) => db.prepare(`
  INSERT INTO telegram_customer_sessions
    (telegram_user_id,state,data_json,expires_at,updated_at)
  VALUES(?,?,?,datetime('now','+30 minutes'),CURRENT_TIMESTAMP)
  ON CONFLICT(telegram_user_id) DO UPDATE SET
    state=excluded.state,data_json=excluded.data_json,
    expires_at=excluded.expires_at,updated_at=CURRENT_TIMESTAMP
`).run(String(id), state, JSON.stringify(data));

const sessionDelete = id => db.prepare(
  'DELETE FROM telegram_customer_sessions WHERE telegram_user_id=?'
).run(String(id));

const mainKeyboard = {
  keyboard: [
    [{ text: '📦 VPN Packages' }, { text: '👤 My Account' }]
  ],
  resize_keyboard: true,
  is_persistent: true
};

const backKeyboard = {
  inline_keyboard: [[{
    text: '↶ RETURN TO PREVIOUS STEP',
    callback_data: 'back:main'
  }]]
};

let token = '';
let base = '';
let stopped = false;

async function api(method, payload={}) {
  const response = await fetch(`${base}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(40000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok)
    throw new Error(data.description || `Telegram HTTP ${response.status}`);
  return data.result;
}

async function send(chatId, text, extra={}) {
  return api('sendMessage', {
    chat_id: chatId,
    text,
    ...extra
  });
}

async function answerCallback(id, text='') {
  try {
    await api('answerCallbackQuery', {
      callback_query_id: id,
      text
    });
  } catch (e) {
    console.error('[Telegram Bot] Callback:', e.message);
  }
}

function adminChats() {
  return String(get('telegram_admin_chat_ids') || '')
    .split(',').map(x => x.trim()).filter(Boolean)
    .map(x => {
      const m = x.match(/^(-?\d{1,20})(?::([1-9]\d{0,9}))?$/);
      return m ? { id: m[1], topic: m[2] || null } : null;
    }).filter(Boolean);
}

async function notifyAdmins(message) {
  for (const chat of adminChats()) {
    try {
      const extra = chat.topic
        ? { message_thread_id: Number(chat.topic) } : {};
      await send(chat.id, message, extra);
    } catch (e) {
      console.error('[Telegram Bot] Admin notification failed:', e.message);
    }
  }
}

function registerCustomer(user) {
  const id = String(user.id);
  const username = String(user.username || '').slice(0,64);
  const name = String(
    [user.first_name, user.last_name].filter(Boolean).join(' ') ||
    user.username || `Telegram ${id}`
  ).slice(0,100);

  db.prepare(`
    INSERT OR IGNORE INTO customers
      (customer_name,telegram_id,telegram_username,status)
    VALUES(?,?,?,'ACTIVE')
  `).run(name, id, username);

  const customer = db.prepare(
    'SELECT * FROM customers WHERE telegram_id=?'
  ).get(id);

  if (customer && username && customer.telegram_username !== username) {
    db.prepare(`
      UPDATE customers SET telegram_username=?,updated_at=CURRENT_TIMESTAMP
      WHERE id=?
    `).run(username, customer.id);
  }
  return customer;
}

async function showMain(chatId, user) {
  const welcome = get('telegram_welcome_message').trim();
  if (!welcome) {
    await send(chatId,
      '⚙️ ဝန်ဆောင်မှုကို အသုံးပြုရန် မပြင်ဆင်ရသေးပါ။ Panel Owner ထံ ဆက်သွယ်ပေးပါ။',
      { reply_markup: mainKeyboard }
    );
    return;
  }
  await send(chatId, welcome, { reply_markup: mainKeyboard });
}

async function showPackages(chatId) {
  const instructions = get('telegram_payment_instructions').trim();
  if (!instructions) {
    await send(chatId,
      '⚙️ ငွေပေးချေမှု အချက်အလက်များ မပြင်ဆင်ရသေးပါ။ Owner ထံ ဆက်သွယ်ပေးပါ။',
      { reply_markup: mainKeyboard }
    );
    return;
  }

  const packages = db.prepare(`
    SELECT id,name,price,currency,duration_days,traffic_limit_gb,protocol,description
    FROM packages WHERE enabled=1
    ORDER BY sort_order ASC,id DESC
  `).all();

  if (!packages.length) {
    await send(chatId,
      '┏━━━━━━━━━━━━━━━━━━━━┓\n┃ ◈ VPN NETWORK      ┃\n┗━━━━━━━━━━━━━━━━━━━━┛\n\nလက်ရှိ ဝယ်ယူနိုင်သော Package မရှိသေးပါ။ နောက်မှ ပြန်လည်ကြည့်ရှုပေးပါ။',
      { reply_markup: mainKeyboard }
    );
    return;
  }

  const buttons = [];
  for (const p of packages) {
    const traffic = Number(p.traffic_limit_gb) === 0
      ? 'Unlimited' : `${p.traffic_limit_gb} GB`;
    const price = Number(p.price).toLocaleString('en-US');
    await send(chatId,
      `┏━━━━━━━━━━━━━━━━━━━━┓\n┃ ◈ ${p.name} ┃\n┗━━━━━━━━━━━━━━━━━━━━┛\n\n` +
      `💰 Price: ${price} ${p.currency || 'MMK'}\n` +
      `⏳ Duration: ${p.duration_days} days\n` +
      `📊 Data: ${traffic}\n` +
      `🔐 Protocol: ${p.protocol}\n` +
      (p.description ? `\n${p.description}` : ''),
      { reply_markup: {
        inline_keyboard: [[{
          text: '↳ SELECT A PLAN',
          callback_data: `pkg:${p.id}`
        }], [{
          text: '↶ RETURN TO PREVIOUS STEP',
          callback_data: 'back:main'
        }]]
      }}
    );
  }
}


async function showRenewPackages(chatId, client) {
  const instructions = get('telegram_payment_instructions').trim();
  if (!instructions) {
    await send(chatId,
      '⚙️ ငွေပေးချေမှု အချက်အလက်များ မပြင်ဆင်ရသေးပါ။ Owner ထံ ဆက်သွယ်ပေးပါ။',
      { reply_markup: mainKeyboard });
    return;
  }

  const packages = db.prepare(`
    SELECT id,name,price,currency,duration_days,traffic_limit_gb,protocol,description
    FROM packages WHERE enabled=1
    ORDER BY sort_order ASC,id DESC
  `).all().filter(pkg =>
    pkg.protocol === 'BOTH' || pkg.protocol === client.protocol
  );

  if (!packages.length) {
    await send(chatId,
      'ဤ VPN Protocol အတွက် Renewal Package မရှိသေးပါ။',
      { reply_markup: mainKeyboard });
    return;
  }

  for (const pkg of packages) {
    const traffic = Number(pkg.traffic_limit_gb) === 0
      ? 'Unlimited' : `${pkg.traffic_limit_gb} GB`;

    await send(chatId,
      `┏━━━━━━━━━━━━━━━━━━━━┓\n┃ ◈ RENEW ${pkg.name} ┃\n┗━━━━━━━━━━━━━━━━━━━━┛\n\n` +
      `Client: ${client.username}\n` +
      `💰 Price: ${Number(pkg.price).toLocaleString('en-US')} ${pkg.currency || 'MMK'}\n` +
      `⏳ Duration: ${pkg.duration_days} days\n` +
      `📊 Data: ${traffic}\n` +
      `🔐 Protocol: ${client.protocol}` +
      (pkg.description ? `\n\n${pkg.description}` : ''),
      { reply_markup: {
        inline_keyboard: [[{
          text: '↻ SELECT RENEWAL PLAN',
          callback_data: `renewpkg:${client.id}:${pkg.id}`
        }], [{
          text: '↶ RETURN TO PREVIOUS STEP',
          callback_data: `acct:${client.id}`
        }]]
      }}
    );
  }
}

function createRenewalOrder(customer, pkg, client) {
  const code = 'PU-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const result = db.prepare(`
    INSERT INTO orders
      (order_code,customer_id,package_id,package_name,price,currency,
       duration_days,traffic_limit_gb,package_protocol,
       selected_protocol,client_name,status,renewal_client_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,'PENDING',?)
  `).run(
    code, customer.id, pkg.id, pkg.name, pkg.price, pkg.currency || 'MMK',
    pkg.duration_days, pkg.traffic_limit_gb,
    pkg.protocol, client.protocol, client.username, client.id
  );

  return { id: Number(result.lastInsertRowid), code };
}

function validClientName(name) {
  return /^[A-Za-z0-9_.-]{2,32}$/.test(name);
}

function clientNameTaken(name) {
  return !!db.prepare(`
    SELECT 1 FROM clients
    WHERE username=? COLLATE NOCASE
    UNION ALL
    SELECT 1 FROM orders
    WHERE client_name=? COLLATE NOCASE AND status='PENDING'
    LIMIT 1
  `).get(name, name);
}

function createOrder(customer, pkg, clientName, protocol) {
  const code = 'PU-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const result = db.prepare(`
    INSERT INTO orders
      (order_code,customer_id,package_id,package_name,price,currency,
       duration_days,traffic_limit_gb,package_protocol,
       selected_protocol,client_name,status)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,'PENDING')
  `).run(
    code, customer.id, pkg.id, pkg.name, pkg.price, pkg.currency || 'MMK',
    pkg.duration_days, pkg.traffic_limit_gb,
    pkg.protocol, protocol, clientName
  );
  return { id: Number(result.lastInsertRowid), code };
}

async function beginPayment(chatId, user, session, protocol) {
  const customer = db.prepare(
    'SELECT * FROM customers WHERE telegram_id=?'
  ).get(String(user.id));

  if (!customer || customer.status !== 'ACTIVE') {
    sessionDelete(user.id);
    await send(chatId, 'သင့် Customer Account ကို အသုံးပြု၍မရသေးပါ။ Owner ထံ ဆက်သွယ်ပါ။',
      { reply_markup: mainKeyboard });
    return;
  }

  const pkg = db.prepare(
    'SELECT * FROM packages WHERE id=? AND enabled=1'
  ).get(Number(session.data.packageId));

  if (!pkg) {
    sessionDelete(user.id);
    await send(chatId, 'ဤ Package ကို လက်ရှိ ဝယ်ယူ၍မရတော့ပါ။',
      { reply_markup: mainKeyboard });
    return;
  }

  if (clientNameTaken(session.data.clientName)) {
    sessionSet(user.id, 'awaiting_client_name', {
      packageId: pkg.id
    });
    await send(chatId,
      '⚠️ CLIENT NAME အသုံးပြုပြီးသား ဖြစ်နေပါတယ်။\n\n' +
      `နာမည်: ${session.data.clientName}\n\n` +
      'အခြား Client Name အသစ်တစ်ခု ထည့်ပေးပါ။',
      { reply_markup: backKeyboard }
    );
    return;
  }

  const order = createOrder(
    customer, pkg, session.data.clientName, protocol
  );

  sessionSet(user.id, 'awaiting_payment', {
    orderId: order.id,
    orderCode: order.code
  });

  const instructions = get('telegram_payment_instructions').trim();

  await send(chatId,
    `┏━━━━━━━━━━━━━━━━━━━━┓\n┃ ◈ ORDER CREATED    ┃\n┗━━━━━━━━━━━━━━━━━━━━┛\n\n` +
    `Order: ${order.code}\n` +
    `Package: ${pkg.name}\n` +
    `Client: ${session.data.clientName}\n` +
    `Price: ${Number(pkg.price).toLocaleString('en-US')} ${pkg.currency || 'MMK'}\n\n` +
    `💳 PAYMENT INSTRUCTIONS\n${instructions}\n\n` +
    'ငွေပေးချေပြီးပါက Payment Screenshot ကို ဤနေရာတွင် ပေးပို့ပါ။',
    { reply_markup: backKeyboard }
  );
}

async function handlePackage(chatId, user, packageId) {
  const pkg = db.prepare(
    'SELECT * FROM packages WHERE id=? AND enabled=1'
  ).get(packageId);

  if (!pkg) {
    await send(chatId, 'ဤ Package ကို မရရှိနိုင်တော့ပါ။');
    return;
  }

  if (!get('telegram_payment_instructions').trim()) {
    await send(chatId, 'ငွေပေးချေမှု အချက်အလက် မပြင်ဆင်ရသေးပါ။');
    return;
  }

  sessionSet(user.id, 'awaiting_client_name', { packageId: pkg.id });
  await send(chatId,
    'Client Name ကို English ဖြင့် ရိုက်ထည့်ပေးပါ။\n\n' +
    'စာလုံး၊ နံပါတ်၊ underscore (_)၊ dot (.) နှင့် hyphen (-) သာ အသုံးပြုနိုင်ပါတယ်။\n' +
    'အရှည် 2 မှ 32 characters အထိ။',
    { reply_markup: backKeyboard }
  );
}

async function showAccount(chatId, user) {
  const customer = db.prepare(
    'SELECT * FROM customers WHERE telegram_id=?'
  ).get(String(user.id));

  if (!customer || customer.status !== 'ACTIVE') {
    await send(chatId, 'Customer Account မရှိသေးပါ သို့မဟုတ် အသုံးပြုခွင့် ပိတ်ထားပါသည်။',
      { reply_markup: mainKeyboard });
    return;
  }

  const clients = db.prepare(`
    SELECT * FROM clients WHERE customer_id=? ORDER BY id DESC
  `).all(customer.id);

  if (!clients.length) {
    await send(chatId, 'သင့် Account တွင် VPN Client မရှိသေးပါ။',
      { reply_markup: mainKeyboard });
    return;
  }

  if (clients.length === 1) {
    await showClient(chatId, customer, clients[0]);
    return;
  }

  await send(chatId, 'သင်ကြည့်လိုသော VPN Account ကို ရွေးချယ်ပါ။', {
    reply_markup: {
      inline_keyboard: clients.map(c => [{
        text: c.username,
        callback_data: `acct:${c.id}`
      }]).concat([[{
        text: '↶ RETURN TO PREVIOUS STEP',
        callback_data: 'back:main'
      }]])
    }
  });
}

async function showClient(chatId, customer, client) {
  if (Number(client.customer_id) !== Number(customer.id)) {
    await send(chatId, 'Account မတွေ့ပါ။');
    return;
  }

  const usage = db.prepare(
    'SELECT upload_bytes,download_bytes FROM client_usage WHERE client_id=?'
  ).get(client.id) || { upload_bytes:0, download_bytes:0 };

  const used = (Number(usage.upload_bytes) + Number(usage.download_bytes)) /
    (1024 ** 3);
  const limit = Number(client.traffic_limit || 0);
  const trafficPct = limit > 0
    ? Math.min(100, used / limit * 100) : 0;

  const expiry = client.expiry_date || '';
  const today = new Date();
  today.setHours(0,0,0,0);
  const expDate = expiry ? new Date(`${expiry}T00:00:00`) : null;
  const remaining = expDate
    ? Math.ceil((expDate - today) / 86400000) : null;

  const status = !client.enabled ? 'DISABLED'
    : remaining !== null && remaining < 0 ? 'EXPIRED' : 'ACTIVE';

  const bar = pct => {
    const n = Math.round(pct / 10);
    return '🟩'.repeat(n) + '⬜'.repeat(10-n);
  };
  const trafficBar = pct => {
    const n = Math.round(pct / 10);
    return '🟦'.repeat(n) + '⬜'.repeat(10-n);
  };

  const inbound = db.prepare(
    'SELECT * FROM inbounds WHERE id=?'
  ).get(client.inbound_id);
  const link = makeLink(db, client, inbound);

  const packageRow = db.prepare(`
    SELECT package_name FROM orders
    WHERE (client_id=? OR renewal_client_id=?) AND status='APPROVED'
    ORDER BY id DESC LIMIT 1
  `).get(client.id, client.id);

  const startDate = client.created_at
    ? String(client.created_at).slice(0,10) : 'မရရှိသေးပါ';

  const trafficText = limit > 0
    ? `${used.toFixed(2)} / ${limit} GB\n${trafficBar(trafficPct)} ${trafficPct.toFixed(0)}%`
    : `${used.toFixed(2)} GB / Unlimited`;

  await send(chatId,
    `┏━━━━━━━━━━━━━━━━━━━━┓\n┃ ◈ ACCOUNT CONTROL ┃\n┗━━━━━━━━━━━━━━━━━━━━┛\n\n` +
    `Status: ${status}\n` +
    `Client: ${client.username}\n` +
    `Package: ${packageRow?.package_name || 'မရရှိသေးပါ'}\n` +
    `Protocol: ${client.protocol}\n` +
    `Start: ${startDate}\n` +
    `Expiry: ${expiry || 'မရရှိသေးပါ'}\n` +
    `Remaining: ${remaining === null ? 'မရရှိသေးပါ' : Math.max(0,remaining)+' days'}\n\n` +
    `📊 TRAFFIC\n${trafficText}\n\n` +
    `Server: ${get('server_host') || 'မရရှိသေးပါ'}`,
    { reply_markup: {
      inline_keyboard: [
        [{
          text: '[01] ↻ RENEW ACCESS',
          callback_data: `renew:${client.id}`
        }],
        [{
          text: '[02] ＋ PURCHASE PLAN',
          callback_data: 'purchase:plan'
        }],
        ...(link ? [[{
          text: '[03] ◇ RETRIEVE VPN KEY',
          callback_data: `key:${client.id}`
        }]] : []),
        [{
          text: '↶ RETURN TO PREVIOUS STEP',
          callback_data: 'back:main'
        }]
      ]
    }}
  );
}

async function handlePhoto(chatId, user, message) {
  const session = sessionGet(user.id);
  if (!session || session.state !== 'awaiting_payment') {
    await send(chatId, 'Payment Screenshot ပေးပို့ရန် Order တစ်ခုကို အရင်ရွေးချယ်ပါ။',
      { reply_markup: mainKeyboard });
    return;
  }

  const order = db.prepare(
    "SELECT * FROM orders WHERE id=? AND customer_id=(SELECT id FROM customers WHERE telegram_id=?) AND status='PENDING'"
  ).get(session.data.orderId, String(user.id));

  if (!order) {
    sessionDelete(user.id);
    await send(chatId, 'Order မတွေ့ပါ သို့မဟုတ် လုပ်ဆောင်ပြီးဖြစ်ပါသည်။',
      { reply_markup: mainKeyboard });
    return;
  }

  const photos = message.photo || [];
  const photo = photos[photos.length - 1];
  if (!photo || Number(photo.file_size || 0) > 10 * 1024 * 1024) {
    await send(chatId, 'Screenshot သည် 10 MB ထက် မကြီးရပါ။');
    return;
  }

  const file = await api('getFile', { file_id: photo.file_id });
  if (!file.file_path || !file.file_path.startsWith('photos/'))
    throw new Error('Invalid Telegram payment file.');

  const response = await fetch(
    `${base}/file/bot${token}/${file.file_path}`,
    { signal: AbortSignal.timeout(30000) }
  );
  if (!response.ok) throw new Error('Payment image download failed.');

  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length || buffer.length > 10 * 1024 * 1024)
    throw new Error('Invalid payment image size.');

  fs.mkdirSync(PAYMENT_DIR, { recursive:true, mode:0o700 });
  const filename = `${order.order_code}-${crypto.randomBytes(8).toString('hex')}.jpg`;
  const filepath = path.join(PAYMENT_DIR, filename);
  fs.writeFileSync(filepath, buffer, { mode:0o600, flag:'wx' });

  try {
    db.exec('BEGIN IMMEDIATE');
    const current = db.prepare(
      "SELECT status FROM orders WHERE id=?"
    ).get(order.id);
    if (!current || current.status !== 'PENDING')
      throw new Error('Order is no longer pending.');

    db.prepare(`
      INSERT INTO order_payments
        (order_id,telegram_file_id,telegram_file_unique_id,
         storage_path,mime_type,file_size,caption,status)
      VALUES(?,?,?,?,?,?,?,'PENDING')
    `).run(
      order.id, photo.file_id, photo.file_unique_id,
      filepath, 'image/jpeg', buffer.length,
      String(message.caption || '').slice(0,1000)
    );

    db.prepare(`
      INSERT INTO order_events(order_id,event_type,actor_telegram_id,details)
      VALUES(?,'PAYMENT_SUBMITTED',?,?)
    `).run(order.id, String(user.id), JSON.stringify({ file_size:buffer.length }));

    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    try { fs.unlinkSync(filepath); } catch (_) {}
    throw e;
  }

  sessionDelete(user.id);

  await send(chatId,
    `✅ Payment Screenshot လက်ခံရရှိပါပြီ။\n\nOrder: ${order.order_code}\nအတည်ပြုရန် Admin ထံ ပေးပို့ထားပါသည်။`,
    { reply_markup: mainKeyboard }
  );

  await notifyAdmins(
    `◈ NEW PAYMENT RECEIVED\n\n` +
    `Order: ${order.order_code}\n` +
    `Customer: ${String(user.first_name || 'Customer')}\n` +
    `Telegram ID: ${user.id}\n` +
    `Package: ${order.package_name}\n` +
    `Amount: ${Number(order.price).toLocaleString('en-US')} ${order.currency || 'MMK'}\n\n` +
    `Pending UI Panel တွင် Screenshot စစ်ဆေးပြီး Approve / Reject လုပ်ပေးပါ။`
  );
}

async function handleMessage(message) {
  if (!message.from || message.from.is_bot || !message.chat) return;
  const user = message.from;
  const chatId = message.chat.id;
  const text = String(message.text || '').trim();

  const customer = registerCustomer(user);
  if (!customer || customer.status !== 'ACTIVE') {
    await send(chatId, 'သင့် Customer Account ကို အသုံးပြုခွင့် ပိတ်ထားပါသည်။ Owner ထံ ဆက်သွယ်ပါ။');
    return;
  }

  if (text === '/start' || text === '/menu') {
    sessionDelete(user.id);
    await showMain(chatId, user);
    return;
  }

  if (text === '📦 VPN Packages') {
    sessionDelete(user.id);
    await showPackages(chatId);
    return;
  }

  if (text === '👤 My Account') {
    sessionDelete(user.id);
    await showAccount(chatId, user);
    return;
  }

  if (message.photo) {
    await handlePhoto(chatId, user, message);
    return;
  }

  const session = sessionGet(user.id);
  if (!session) {
    await send(chatId, 'Main Menu မှ လုပ်ဆောင်ချက်တစ်ခုကို ရွေးချယ်ပါ။',
      { reply_markup: mainKeyboard });
    return;
  }

  if (session.state === 'awaiting_client_name') {
    if (!validClientName(text)) {
      await send(chatId, 'Client Name မမှန်ပါ။ 2–32 characters အတွင်း English letters, numbers, _, . သို့မဟုတ် - သာ သုံးပါ။');
      return;
    }

    if (clientNameTaken(text)) {
      await send(chatId,
        '⚠️ CLIENT NAME အသုံးပြုပြီးသား ဖြစ်နေပါတယ်။\n\n' +
        `နာမည်: ${text}\n\n` +
        'ကျေးဇူးပြု၍ အခြား Client Name အသစ်တစ်ခု ထည့်ပေးပါ။\n' +
        'ဥပမာ: Test-2',
        { reply_markup: backKeyboard }
      );
      return;
    }

    const pkg = db.prepare(
      'SELECT * FROM packages WHERE id=? AND enabled=1'
    ).get(Number(session.data.packageId));

    if (!pkg) {
      sessionDelete(user.id);
      await send(chatId, 'Package မရရှိနိုင်တော့ပါ။', { reply_markup:mainKeyboard });
      return;
    }

    session.data.clientName = text;

    if (pkg.protocol === 'BOTH') {
      sessionSet(user.id, 'awaiting_protocol', session.data);
      await send(chatId, 'VPN Protocol ကို ရွေးချယ်ပါ။', {
        reply_markup: {
          inline_keyboard: [
            [{ text:'VLESS', callback_data:'proto:VLESS' }],
            [{ text:'Shadowsocks', callback_data:'proto:SHADOWSOCKS' }],
            [{ text:'↶ RETURN TO PREVIOUS STEP', callback_data:'back:main' }]
          ]
        }
      });
      return;
    }

    await beginPayment(chatId, user, session, pkg.protocol);
    return;
  }

  if (session.state === 'awaiting_payment') {
    await send(chatId, 'Payment Screenshot ကို ဓာတ်ပုံအဖြစ် ပေးပို့ပေးပါ။');
    return;
  }

  await send(chatId, 'Main Menu မှ လုပ်ဆောင်ချက်တစ်ခုကို ရွေးချယ်ပါ။',
    { reply_markup:mainKeyboard });
}

async function handleCallback(query) {
  const user = query.from;
  const chatId = query.message?.chat?.id;
  if (!user || !chatId) return;

  const customer = registerCustomer(user);
  if (!customer || customer.status !== 'ACTIVE') {
    await answerCallback(query.id, 'Account အသုံးပြုခွင့် မရှိပါ။');
    return;
  }

  const data = String(query.data || '');
  await answerCallback(query.id);

  if (data === 'back:main') {
    sessionDelete(user.id);
    await send(chatId, 'Main Menu မှ လုပ်ဆောင်ချက်တစ်ခုကို ရွေးချယ်ပါ။',
      { reply_markup: mainKeyboard });
    return;
  }

  if (data === 'purchase:plan') {
    sessionDelete(user.id);
    await showPackages(chatId);
    return;
  }

  let m = data.match(/^pkg:(\d+)$/);
  if (m) return handlePackage(chatId, user, Number(m[1]));

  m = data.match(/^proto:(VLESS|SHADOWSOCKS)$/);
  if (m) {
    const session = sessionGet(user.id);
    if (!session || session.state !== 'awaiting_protocol') {
      await send(chatId, 'Order Session သက်တမ်းကုန်သွားပါပြီ။');
      return;
    }
    return beginPayment(chatId, user, session, m[1]);
  }

  m = data.match(/^acct:(\d+)$/);
  if (m) {
    const client = db.prepare(
      'SELECT * FROM clients WHERE id=? AND customer_id=?'
    ).get(Number(m[1]), customer.id);
    if (client) return showClient(chatId, customer, client);
    await send(chatId, 'Account မတွေ့ပါ။');
    return;
  }

  m = data.match(/^key:(\d+)$/);
  if (m) {
    const client = db.prepare(
      'SELECT * FROM clients WHERE id=? AND customer_id=?'
    ).get(Number(m[1]), customer.id);
    if (!client) return send(chatId, 'Account မတွေ့ပါ။');
    const inbound = db.prepare(
      'SELECT * FROM inbounds WHERE id=?'
    ).get(client.inbound_id);
    const link = makeLink(db, client, inbound);
    return send(chatId, link
      ? `◇ VPN KEY\n\n${link}`
      : 'VPN Key ကို မထုတ်ပေးနိုင်သေးပါ။ Server Settings ကို စစ်ဆေးပေးပါ။');
  }

  m = data.match(/^renew:(\d+)$/);
  if (m) {
    const client = db.prepare(
      'SELECT * FROM clients WHERE id=? AND customer_id=?'
    ).get(Number(m[1]), customer.id);
    if (!client) return send(chatId, 'Account မတွေ့ပါ။');
    return showRenewPackages(chatId, client);
  }

  m = data.match(/^renewpkg:(\d+):(\d+)$/);
  if (m) {
    const client = db.prepare(
      'SELECT * FROM clients WHERE id=? AND customer_id=?'
    ).get(Number(m[1]), customer.id);
    if (!client) return send(chatId, 'Account မတွေ့ပါ။');

    const pkg = db.prepare(
      'SELECT * FROM packages WHERE id=? AND enabled=1'
    ).get(Number(m[2]));
    if (!pkg) return send(chatId, 'ဤ Package ကို မရရှိနိုင်တော့ပါ။');

    if (pkg.protocol !== 'BOTH' && pkg.protocol !== client.protocol)
      return send(chatId, 'ဤ Package သည် လက်ရှိ VPN Protocol နှင့် မကိုက်ညီပါ။');

    const instructions = get('telegram_payment_instructions').trim();
    if (!instructions)
      return send(chatId, 'ငွေပေးချေမှု အချက်အလက် မပြင်ဆင်ရသေးပါ။');

    const order = createRenewalOrder(customer, pkg, client);
    sessionSet(user.id, 'awaiting_payment', {
      orderId: order.id,
      orderCode: order.code,
      renewalClientId: client.id
    });

    const traffic = Number(pkg.traffic_limit_gb) === 0
      ? 'Unlimited' : `${pkg.traffic_limit_gb} GB`;

    await send(chatId,
      `┏━━━━━━━━━━━━━━━━━━━━┓\n┃ ◈ RENEWAL ORDER   ┃\n┗━━━━━━━━━━━━━━━━━━━━┛\n\n` +
      `Order: ${order.code}\n` +
      `Client: ${client.username}\n` +
      `Package: ${pkg.name}\n` +
      `Price: ${Number(pkg.price).toLocaleString('en-US')} ${pkg.currency || 'MMK'}\n` +
      `Duration: ${pkg.duration_days} days\n` +
      `Traffic: ${traffic}\n` +
      `Protocol: ${client.protocol}\n\n` +
      `💳 PAYMENT INSTRUCTIONS\n${instructions}\n\n` +
      'ငွေပေးချေပြီးပါက Payment Screenshot ကို ဤနေရာတွင် ပေးပို့ပါ။',
      { reply_markup: backKeyboard }
    );
    return;
  }
}

async function processUpdate(update) {
  if (update.callback_query) return handleCallback(update.callback_query);
  if (update.message) return handleMessage(update.message);
}

async function run() {
  while (!stopped) {
    try {
      if (get('telegram_enabled') !== '1') {
        await sleep(5000);
        continue;
      }

      const encrypted = get('telegram_token');
      if (!encrypted) {
        await sleep(5000);
        continue;
      }

      token = decryptSecret(encrypted);
      base = (get('telegram_api_server') || 'https://api.telegram.org').replace(/\/+$/,'');

      const webhook = await api('getWebhookInfo');
      if (webhook.url) {
        console.error('[Telegram Bot] Webhook is configured. Polling paused; remove webhook manually before continuing.');
        await sleep(30000);
        continue;
      }

      const offset = Number(stateGet('update_offset') || 0);
      const updates = await api('getUpdates', {
        offset,
        timeout:25,
        allowed_updates:['message','callback_query']
      });

      for (const update of updates) {
        if (stopped) break;
        try {
          await processUpdate(update);
          stateSet('update_offset', update.update_id + 1);
        } catch (e) {
          console.error('[Telegram Bot] Update failed; offset not advanced:',
            update.update_id, e.message);
          await sleep(5000);
          break;
        }
      }
    } catch (e) {
      console.error('[Telegram Bot] Polling error:', e.message);
      await sleep(5000);
    }
  }
}

process.on('SIGTERM', () => {
  console.log('[Telegram Bot] SIGTERM received; shutting down after current poll.');
  stopped = true;
});
process.on('SIGINT', () => {
  console.log('[Telegram Bot] SIGINT received; shutting down after current poll.');
  stopped = true;
});

console.log('[Telegram Bot] Long polling worker starting.');
run()
  .catch(e => {
    console.error('[Telegram Bot] Fatal worker error:', e.message);
    process.exitCode = 1;
  })
  .finally(() => {
    try { db.close(); } catch {}
    console.log('[Telegram Bot] Worker stopped.');
  });
