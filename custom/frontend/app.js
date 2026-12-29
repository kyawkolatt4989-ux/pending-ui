const $ = id => document.getElementById(id);
let editingInboundId = null;

async function api(url, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const headers = {'Content-Type':'application/json', ...(options.headers || {})};

  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrfResponse = await fetch('/api/auth/csrf', {
      credentials: 'same-origin'
    });
    const csrfData = await csrfResponse.json().catch(() => ({}));
    if (!csrfResponse.ok || !csrfData.csrfToken) {
      throw new Error('Could not obtain security token. Please refresh and try again.');
    }
    headers['X-CSRF-Token'] = csrfData.csrfToken;
  }

  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function showLogin() {
  $('app').classList.add('hidden');
  $('loginPage').classList.remove('hidden');
}

function showApp(username) {
  $('loginPage').classList.add('hidden');
  $('app').classList.remove('hidden');
  $('adminName').textContent = username;
  loadDashboard();
}

$('loginForm').addEventListener('submit', async event => {
  event.preventDefault();
  $('loginError').textContent = '';
  try {
    const result = await api('/api/auth/login', {
      method:'POST',
      body:JSON.stringify({
        username:$('username').value.trim(),
        password:$('password').value
      })
    });
    $('password').value = '';
    showApp(result.admin?.username || result.username || 'Admin');
  } catch (error) {
    $('loginError').textContent = error.message;
  }
});

function formatDashboardBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let amount = value / 1024;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024;
    index++;
  }
  return `${amount.toFixed(2)} ${units[index]}`;
}

async function loadDashboard() {
  $('pageError').textContent = '';
  try {
    const [dash, system] = await Promise.all([
      api('/api/dashboard'),
      api('/api/system')
    ]);

    $('totalClients').textContent = dash.totalClients;
    $('activeClients').textContent = dash.activeClients;
    $('disabledClients').textContent = dash.disabledClients;
    $('expiredClients').textContent = dash.expiredClients;
    $('uploadTraffic').textContent = formatDashboardBytes(dash.uploadBytes);
    $('downloadTraffic').textContent = formatDashboardBytes(dash.downloadBytes);

    $('cpuUsage').textContent = system.cpuUsage + '%';
    $('ramUsage').textContent = system.ramUsage + '%';
    $('ramDetail').textContent = `${system.usedMemory} / ${system.totalMemory} GB`;
    $('osName').textContent = system.platform;
    $('uptime').textContent = system.uptime;
    $('nodeVersion').textContent = system.nodeVersion;

    $('diskUsage').textContent =
      `${dash.disk.usedPercent}% (${dash.disk.usedGB} / ${dash.disk.totalGB} GB)`;
    $('inboundCount').textContent =
      `${dash.activeInbounds} / ${dash.totalInbounds}`;

    const running = dash.xrayStatus === 'active';
    $('xrayStatus').textContent = running ? 'Running' : dash.xrayStatus;
    $('xrayStatus').className = running ? 'online' : 'offline';
    $('xrayOverview').textContent = running ? 'Running' : dash.xrayStatus;
    $('xrayOverview').className = running ? 'online' : 'offline';
    $('inboundOverview').textContent =
      `${dash.activeInbounds} active of ${dash.totalInbounds}`;
  } catch (error) {
    $('pageError').textContent = error.message;
  }
}

let pendingRealityKeyId = null;

function updateInboundProtocolFields() {
  const protocol = $('inboundProtocol').value;
  $('realityFields').classList.toggle('hidden', protocol !== 'VLESS');
  $('shadowsocksFields').classList.toggle('hidden', protocol !== 'SHADOWSOCKS');
  if ($('wsTlsFields')) $('wsTlsFields').classList.toggle('hidden', protocol !== 'VLESS_WS_TLS');
}

async function generateRealityKeys() {
  const button = $('generateRealityBtn');
  button.disabled = true;
  button.textContent = 'Generating...';
  $('inboundFormError').textContent = '';

  try {
    const result = await api('/api/inbounds/reality-keys', {
      method: 'POST',
      body: JSON.stringify({})
    });
    pendingRealityKeyId = result.keyId;
    $('realityPublicKey').value = result.publicKey;
    $('realityShortId').value = result.shortId;
  } catch (error) {
    $('inboundFormError').textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = 'Generate REALITY Keys';
  }
}

function showInboundForm(inbound = null) {
  editingInboundId = inbound ? inbound.id : null;
  $('inboundFormTitle').textContent = inbound ? 'Edit Inbound' : 'Add New Inbound';
  $('saveInboundBtn').textContent = inbound ? 'Update Inbound' : 'Save Inbound';
  $('inboundTag').value = inbound?.tag || '';
  $('inboundProtocol').value = inbound?.protocol || 'VLESS';
  $('inboundPort').value = inbound?.port || '';
  $('inboundListen').value = inbound?.listen || '0.0.0.0';
  $('inboundEnabled').checked = inbound ? Boolean(inbound.enabled) : true;

  const reality = inbound?.settings?.reality || {};
  pendingRealityKeyId = null;
  $('realityDest').value = reality.dest || 'www.google.com:443';
  $('realityServerName').value = reality.serverNames?.[0] || 'www.google.com';
  $('realityPublicKey').value = reality.publicKey || '';
  $('realityShortId').value = reality.shortIds?.[0] || '';

  updateInboundProtocolFields();
  $('inboundFormError').textContent = '';
  $('inboundFormCard').classList.remove('hidden');
  $('inboundFormCard').scrollIntoView({behavior:'smooth', block:'start'});
}

function hideInboundForm() {
  $('inboundFormCard').classList.add('hidden');
  $('inboundForm').reset();
  $('inboundListen').value = '0.0.0.0';
  $('inboundEnabled').checked = true;
  editingInboundId = null;
}

function makeCell(text) {
  const td = document.createElement('td');
  td.textContent = text == null ? '' : String(text);
  return td;
}

async function loadInbounds() {
  const body = $('inboundTableBody');
  $('inboundPageError').textContent = '';
  body.replaceChildren();

  try {
    const result = await api('/api/inbounds');
    const rows = Array.isArray(result.inbounds) ? result.inbounds : [];
    $('inboundCount').textContent = `${rows.length} inbound connection${rows.length === 1 ? '' : 's'}`;
    $('inboundEmpty').classList.toggle('hidden', rows.length !== 0);

    if (!rows.length) {
      const tr = document.createElement('tr');
      const td = makeCell('No inbound connections found.');
      td.colSpan = 7;
      td.className = 'empty-cell';
      tr.appendChild(td);
      body.appendChild(tr);
      return;
    }

    rows.forEach(inbound => {
      const tr = document.createElement('tr');
      tr.appendChild(makeCell(inbound.tag));

      const protocol = makeCell(inbound.protocol);
      protocol.className = 'protocol-cell';
      tr.appendChild(protocol);

      tr.appendChild(makeCell(inbound.port));
      tr.appendChild(makeCell(inbound.listen));
      tr.appendChild(makeCell(inbound.client_count ?? 0));

      const statusCell = document.createElement('td');
      const status = document.createElement('span');
      status.className = `inbound-status ${inbound.enabled ? 'enabled' : 'disabled'}`;
      status.textContent = inbound.enabled ? 'Enabled' : 'Disabled';
      statusCell.appendChild(status);
      tr.appendChild(statusCell);

      const actions = document.createElement('td');
      actions.className = 'action-cell';

      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'table-action';
      edit.textContent = 'Edit';
      edit.addEventListener('click', () => showInboundForm(inbound));

      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'table-action';
      toggle.textContent = inbound.enabled ? 'Disable' : 'Enable';
      toggle.addEventListener('click', () => toggleInbound(inbound));

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'table-action danger';
      remove.textContent = 'Delete';
      remove.addEventListener('click', () => deleteInbound(inbound));

      actions.append(edit, toggle, remove);
      tr.appendChild(actions);
      body.appendChild(tr);
    });
  } catch (error) {
    $('inboundCount').textContent = 'Unable to load inbounds';
    $('inboundPageError').textContent = error.message;
    const tr = document.createElement('tr');
    const td = makeCell('Could not load inbound data.');
    td.colSpan = 7;
    td.className = 'empty-cell';
    tr.appendChild(td);
    body.appendChild(tr);
  }
}

$('inboundForm').addEventListener('submit', async event => {
  event.preventDefault();
  $('inboundFormError').textContent = '';

  const protocol = $('inboundProtocol').value;
  const payload = {
    tag: $('inboundTag').value.trim(),
    protocol,
    port: Number($('inboundPort').value),
    listen: $('inboundListen').value.trim(),
    enabled: $('inboundEnabled').checked
  };

  if (protocol === 'VLESS') {
    payload.reality = {
      network: 'raw',
      dest: $('realityDest').value.trim(),
      serverName: $('realityServerName').value.trim(),
      publicKey: $('realityPublicKey').value.trim(),
      shortId: $('realityShortId').value.trim(),
      keyId: pendingRealityKeyId
    };
  } else {
    payload.method = 'aes-256-gcm';
  }

  try {
    if (editingInboundId) {
      await api(`/api/inbounds/${editingInboundId}`, {
        method:'PUT',
        body:JSON.stringify(payload)
      });
    } else {
      await api('/api/inbounds', {
        method:'POST',
        body:JSON.stringify(payload)
      });
    }
    hideInboundForm();
    await loadInbounds();
  } catch (error) {
    $('inboundFormError').textContent = error.message;
  }
});

async function toggleInbound(inbound) {
  try {
    await api(`/api/inbounds/${inbound.id}`, {
      method:'PUT',
      body:JSON.stringify({enabled: !Boolean(inbound.enabled)})
    });
    await loadInbounds();
  } catch (error) {
    $('inboundPageError').textContent = error.message;
  }
}

async function deleteInbound(inbound) {
  if (!confirm(`Delete inbound "${inbound.tag}"?`)) return;
  try {
    await api(`/api/inbounds/${inbound.id}`, {method:'DELETE'});
    await loadInbounds();
  } catch (error) {
    $('inboundPageError').textContent = error.message;
  }
}

$('inboundProtocol').addEventListener('change', updateInboundProtocolFields);
$('generateRealityBtn').addEventListener('click', generateRealityKeys);
$('addInboundBtn').addEventListener('click', () => showInboundForm());
$('cancelInboundBtn').addEventListener('click', hideInboundForm);
$('refreshInboundsBtn').addEventListener('click', loadInbounds);
$('refreshBtn').addEventListener('click', loadDashboard);

$('logoutBtn').addEventListener('click', async () => {
  try { await api('/api/auth/logout',{method:'POST'}); } catch (_) {}
  showLogin();
});


let editingClientId = null;

function hideClientForm() {
  $('clientFormCard').classList.add('hidden');
  document.body.classList.remove('client-modal-open');
  $('clientForm').reset();
  $('clientTraffic').value = '0';
  editingClientId = null;
}

async function showClientForm(client = null) {
  editingClientId = client ? client.id : null;
  $('clientFormTitle').textContent = client ? 'Edit Client' : 'Add New Client';
  $('saveClientBtn').textContent = client ? 'Update Client' : 'Create Client';
  $('clientUsername').value = client ? client.username : '';
  $('clientUsername').disabled = Boolean(client);
  $('clientTraffic').value = client ? String(client.traffic_limit || 0) : '0';
  if ($('clientIpLimit')) $('clientIpLimit').value = client ? String(client.ip_limit || 0) : '0';
  $('clientExpiry').value = client?.expiry_date || '';
  $('clientFormError').textContent = '';

  if (!client) {
    try {
      const defaults = await api('/api/settings');
      $('clientTraffic').value = String(defaults.defaultTrafficLimit || 0);
      const days = Number(defaults.defaultExpiryDays) || 0;
      if (days > 0) {
        const date = new Date();
        date.setDate(date.getDate() + days);
        const localDate = new Date(
          date.getTime() - date.getTimezoneOffset() * 60000
        ).toISOString().slice(0, 10);
        $('clientExpiry').value = localDate;
      }
    } catch (error) {
      console.warn('Could not load client defaults:', error.message);
    }
  }

  try {
    const result = await api('/api/inbounds');
    const available = (result.inbounds || []).filter(
      item => ['VLESS', 'SHADOWSOCKS'].includes(item.protocol) && item.enabled
    );
    const select = $('clientInbound');
    select.replaceChildren();

    if (!available.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'No enabled VLESS or Shadowsocks inbound available';
      select.appendChild(option);
    } else {
      available.forEach(item => {
        const option = document.createElement('option');
        option.value = String(item.id);
        option.textContent = `${item.tag} — Port ${item.port}`;
        select.appendChild(option);
      });
      if (client) select.value = String(client.inbound_id);
    }

    select.disabled = Boolean(client);
    $('clientFormCard').classList.remove('hidden');
    document.body.classList.add('client-modal-open');
  } catch (error) {
    $('clientFormError').textContent = error.message;
    $('clientFormCard').classList.remove('hidden');
    document.body.classList.add('client-modal-open');
  }
}


let selectedClientIds = new Set();
let loadedClients = [];

function updateBulkControls() {
  const button = $('deleteSelectedClientsBtn');
  const count = selectedClientIds.size;
  button.textContent = `Delete Selected (${count})`;
  button.disabled = count === 0;

  const all = $('selectAllClients');
  if (all) {
    all.checked = loadedClients.length > 0 &&
      loadedClients.every(client => selectedClientIds.has(Number(client.id)));
    all.indeterminate = count > 0 && !all.checked;
  }
}

function formatSpeed(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value < 1024) return `${Math.round(value)} B/s`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB/s`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB/s`;
}

async function refreshClientSpeeds() {
  if ($('clientsPage').classList.contains('hidden')) return;

  try {
    const result = await api('/api/clients/speeds');
    const speeds = result.speeds || {};
    window.clientLiveSpeeds = speeds;

    for (const client of loadedClients) {
      const cell = document.getElementById(`client-speed-${client.id}`);
      if (!cell) continue;

      const speed = speeds[client.id] || {};
      cell.textContent =
        `↓ ${formatSpeed(speed.downloadBps)}  ↑ ${formatSpeed(speed.uploadBps)}`;
      const row = cell.closest('tr');
      const badge = row?.querySelector('.online-badge');
      if (badge) {
        const online = Boolean(client.enabled && !clientState(client).ended &&
          ((Number(speed.uploadBps) || 0) > 0 || (Number(speed.downloadBps) || 0) > 0));
        badge.textContent = online ? 'Online' : 'Offline';
        badge.className = `online-badge ${online ? 'online' : 'offline'}`;
      }
    }
    updateClientSummary();
  } catch (_) {
    // Keep the last displayed values if a temporary request fails.
  }
}

let clientSpeedTimer = null;

function startClientSpeedPolling() {
  if (clientSpeedTimer) clearInterval(clientSpeedTimer);
  refreshClientSpeeds();
  clientSpeedTimer = setInterval(refreshClientSpeeds, 3000);
}

function stopClientSpeedPolling() {
  if (clientSpeedTimer) {
    clearInterval(clientSpeedTimer);
    clientSpeedTimer = null;
  }
}

function clientState(client) {
  const used = Number(client.total_used_bytes || 0);
  const limit = Number(client.traffic_limit || 0);
  const expired = Boolean(client.expiry_date) &&
    client.expiry_date < new Date().toLocaleDateString('en-CA');
  const limitReached = limit > 0 && used >= limit * 1024 * 1024 * 1024;
  return { ended: expired || limitReached, used, limit };
}

function updateClientSummary() {
  const stats = { total: loadedClients.length, online: 0, ended: 0,
    depleting: 0, disabled: 0, active: 0 };

  for (const client of loadedClients) {
    const state = clientState(client);
    if (state.ended) {
      stats.ended++;
      continue;
    }
    if (!client.enabled) {
      stats.disabled++;
      continue;
    }

    stats.active++;
    const speed = window.clientLiveSpeeds?.[client.id] || {};
    if ((Number(speed.uploadBps) || 0) > 0 ||
        (Number(speed.downloadBps) || 0) > 0) stats.online++;

    if (state.limit > 0) {
      const remaining = Math.max(0, state.limit * 1024 * 1024 * 1024 - state.used);
      if (remaining > 0 && remaining / (state.limit * 1024 * 1024 * 1024) <= 0.10) {
        stats.depleting++;
      }
    }
  }

  const ids = {
    statClients: stats.total, statOnline: stats.online,
    statEnded: stats.ended, statDepleting: stats.depleting,
    statDisabled: stats.disabled, statActive: stats.active
  };
  for (const [id, value] of Object.entries(ids)) {
    const el = $(id);
    if (el) el.textContent = value;
  }
}

function formatGB(bytes) {
  return (Math.max(0, Number(bytes) || 0) / (1024 ** 3)).toFixed(2) + ' GB';
}

function daysUntilExpiry(expiryDate) {
  if (!expiryDate) return null;
  const parts = String(expiryDate).slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return null;

  const [year, month, day] = parts;
  const expiryUTC = Date.UTC(year, month - 1, day);
  const now = new Date();
  const todayUTC = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());

  return Math.round((expiryUTC - todayUTC) / 86400000);
}

function clientDuration(client) {
  if (!client.expiry_date) return 'Unlimited';
  const days = daysUntilExpiry(client.expiry_date);
  if (days === null) return '—';
  if (days < 0) return 'Ended';
  if (days === 0) return 'Today';
  return `in ${days} days`;
}

function progressColor(percent) {
  if (percent <= 10) return 'critical';
  if (percent <= 25) return 'warning';
  return 'normal';
}

function makeProgressCell(label, percent, type, colorOverride) {
  const td = document.createElement('td');
  td.className = 'progress-cell';

  const text = document.createElement('div');
  text.className = 'progress-label';
  text.textContent = label;

  const track = document.createElement('div');
  track.className = 'client-progress-track';

  const fill = document.createElement('div');
  fill.className = `client-progress-fill ${colorOverride || progressColor(percent)}`;
  fill.style.width = `${Math.max(0, Math.min(100, percent))}%`;

  track.appendChild(fill);
  td.append(text, track);
  return td;
}


function durationDaysColor(client) {
  if (!client || !client.expiry_date) return 'normal';
  const days = daysUntilExpiry(client.expiry_date);
  if (days === null) return 'normal';
  if (days <= 1) return 'critical';
  if (days <= 3) return 'warning';
  return 'normal';
}

function durationRemainingPercent(client) {
  if (!client.expiry_date) return null;

  const expiry = new Date(client.expiry_date + 'T23:59:59').getTime();
  const now = Date.now();
  const created = client.created_at
    ? new Date(String(client.created_at).replace(' ', 'T') + 'Z').getTime()
    : now;

  const total = expiry - created;
  if (!Number.isFinite(total) || total <= 0) return expiry > now ? 100 : 0;

  return Math.max(0, Math.min(100, ((expiry - now) / total) * 100));
}

window.clientLiveSpeeds = window.clientLiveSpeeds || {};


async function copyVpnKeyToClipboard(text, button) {
  const original = button.innerHTML;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      throw new Error('Use fallback');
    }
  } catch (_) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch (_) {}
    area.remove();
    if (!copied) {
      window.prompt('Select and copy your VPN key:', text);
      return false;
    }
  }
  button.innerHTML = '<svg viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg>';
  button.classList.add('copied');
  setTimeout(() => {
    button.innerHTML = original;
    button.classList.remove('copied');
  }, 1100);
  return true;
}

async function loadClients() {
  const body = $('clientTableBody');
  $('clientPageError').textContent = '';
  body.replaceChildren();

  try {
    const result = await api('/api/clients');
    let clients = Array.isArray(result.clients) ? result.clients : [];

    const sort = $('clientSort')?.value || 'oldest';
    clients.sort((a, b) => {
      const diff = new Date(a.created_at || 0) - new Date(b.created_at || 0);
      return sort === 'newest' ? -diff : diff;
    });
    loadedClients = clients;

    const validIds = new Set(clients.map(c => Number(c.id)));
    selectedClientIds = new Set([...selectedClientIds].filter(id => validIds.has(id)));

    $('clientCount').textContent = `${clients.length} clients`;
    $('clientEmpty').classList.toggle('hidden', clients.length !== 0);
    updateClientSummary();

    if (!clients.length) {
      const tr = document.createElement('tr');
      const td = makeCell('No clients found.');
      td.colSpan = 10;
      td.className = 'empty-cell';
      tr.appendChild(td);
      body.appendChild(tr);
      updateBulkControls();
      return;
    }

    for (const client of clients) {
      const tr = document.createElement('tr');
      const state = clientState(client);
      const used = state.used;
      const limitBytes = state.limit * (1024 ** 3);
      const remaining = state.limit > 0 ? Math.max(0, limitBytes - used) : null;

      const selectCell = document.createElement('td');
      selectCell.className = 'select-col';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'client-select';
      checkbox.checked = selectedClientIds.has(Number(client.id));
      checkbox.setAttribute('aria-label', `Select ${client.username}`);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) selectedClientIds.add(Number(client.id));
        else selectedClientIds.delete(Number(client.id));
        updateBulkControls();
      });
      selectCell.appendChild(checkbox);
      tr.appendChild(selectCell);

      // Actions: Edit, Copy share link, QR, Enable/Disable, Delete.
      const actions = document.createElement('td');
      actions.className = 'action-cell';

      const addAction = (label, handler, danger = false) => {
        const icons = {
          Edit: '<svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg>',
          Copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>',
          QR: '<svg viewBox="0 0 24 24"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM19 14v2M14 19h2M19 19h2v2h-2"/></svg>',
          Delete: '<svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v7m6-7v7"/></svg>',
          Details: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></svg>'
        };
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'client-icon-action' + (danger ? ' danger' : '');
        button.innerHTML = icons[label] || label;
        button.title = label;
        button.setAttribute('aria-label', `${label} ${client.username}`);
        button.addEventListener('click', handler);
        actions.appendChild(button);
        return button;
      };

      addAction('Details', () => {
        const overlay = document.createElement('div');
        overlay.className = 'client-details-overlay';

        const modal = document.createElement('div');
        modal.className = 'client-details-modal';

        const heading = document.createElement('div');
        heading.className = 'client-details-heading';

        const title = document.createElement('h3');
        title.textContent = 'Client Details';

        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'client-details-close';
        close.textContent = '×';
        close.setAttribute('aria-label', 'Close details');
        close.addEventListener('click', () => overlay.remove());

        heading.append(title, close);
        modal.appendChild(heading);

        const rows = [
          ['Client', client.username],
          ['Protocol', client.protocol || '—'],
          ['Status', client.enabled ? 'Enabled' : 'Disabled'],
          ['UUID', client.client_uuid || '—'],
          ['Inbound', client.inbound_tag || '—'],
          ['Port', client.inbound_port ?? '—'],
          ['Traffic Limit', Number(client.traffic_limit || 0) > 0 ? `${client.traffic_limit} GB` : 'Unlimited'],
          ['IP Limit', Number(client.ip_limit || 0) > 0 ? `${client.ip_limit} device(s)` : 'Unlimited'],
          ['Total Used', formatGB(Number(client.total_used_bytes || 0))],
          ['Upload', formatGB(Number(client.upload_bytes || 0))],
          ['Download', formatGB(Number(client.download_bytes || 0))],
          ['Expiry Date', client.expiry_date || 'Unlimited'],
          ['Created', client.created_at || '—']
        ];

        const details = document.createElement('div');
        details.className = 'client-details-grid';

        rows.forEach(([label, value]) => {
          const item = document.createElement('div');
          item.className = 'client-details-item';
          const name = document.createElement('small');
          name.textContent = label;
          const val = document.createElement('strong');
          val.textContent = String(value);
          val.title = String(value);
          item.append(name, val);
          details.appendChild(item);
        });

        modal.appendChild(details);

        if (client.shareLink) {
          const copyLink = document.createElement('button');
          copyLink.type = 'button';
          copyLink.className = 'client-details-copy';
          copyLink.textContent = 'Copy VPN Link';
          copyLink.addEventListener('click', async () => {
            await copyVpnKeyToClipboard(client.shareLink, copyLink);
          });
          modal.appendChild(copyLink);
        }

        overlay.appendChild(modal);
        overlay.addEventListener('click', e => {
          if (e.target === overlay) overlay.remove();
        });
        document.body.appendChild(overlay);
        close.focus();
      });

      addAction('Edit', () => showClientForm(client));

      if (client.shareLink) {
        addAction('Copy', async (event) => {
          const button = event.currentTarget;
          const ok = await copyVpnKeyToClipboard(client.shareLink, button);
          if (!ok) $('clientPageError').textContent = 'Select and copy the VPN key from the prompt.';
        });

        addAction('QR', () => {
          if (typeof QRCode === 'undefined') {
            $('clientPageError').textContent = 'QR library unavailable.';
            return;
          }
          const existing = tr.nextElementSibling;
          if (existing && existing.classList.contains('client-qr-row')) {
            existing.remove();
            return;
          }
          const qrRow = document.createElement('tr');
          qrRow.className = 'client-qr-row';
          const cell = document.createElement('td');
          cell.colSpan = 10;
          const qrBox = document.createElement('div');
          qrBox.className = 'client-qr';
          qrBox.style.cssText = 'background:#fff;padding:8px;width:max-content;border:1px solid #ddd;border-radius:8px';
          cell.appendChild(qrBox);
          qrRow.appendChild(cell);
          tr.after(qrRow);
          new QRCode(qrBox, { text: client.shareLink, width: 140,
            height: 140, correctLevel: QRCode.CorrectLevel.M });

          const qrActions = document.createElement('div');
          qrActions.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-top:10px';

          const copyQrBtn = document.createElement('button');
          copyQrBtn.type = 'button';
          copyQrBtn.textContent = 'Copy QR';
          copyQrBtn.addEventListener('click', async () => {
            try {
              const canvas = qrBox.querySelector('canvas');
              if (!canvas) throw new Error('QR image not ready');
              if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
                throw new Error('Clipboard image copy requires HTTPS');
              }
              const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
              if (!blob) throw new Error('Could not create QR image');
              await navigator.clipboard.write([
                new ClipboardItem({ 'image/png': blob })
              ]);
              $('clientPageError').textContent = `QR image copied: ${client.username}`;
            } catch (err) {
              $('clientPageError').textContent =
                err.message.includes('HTTPS')
                  ? 'Copy QR requires HTTPS. Use Download QR for now.'
                  : 'Could not copy QR. Please use Download QR.';
            }
          });

          const downloadQrBtn = document.createElement('button');
          downloadQrBtn.type = 'button';
          downloadQrBtn.textContent = 'Download QR';
          downloadQrBtn.addEventListener('click', () => {
            const canvas = qrBox.querySelector('canvas');
            if (!canvas) {
              $('clientPageError').textContent = 'QR image is not ready yet.';
              return;
            }
            const link = document.createElement('a');
            link.href = canvas.toDataURL('image/png');
            link.download = `${client.username}-qr.png`;
            link.click();
          });

          const hideQrBtn = document.createElement('button');
          hideQrBtn.type = 'button';
          hideQrBtn.textContent = 'Hide QR';
          hideQrBtn.addEventListener('click', () => qrRow.remove());

          [copyQrBtn, downloadQrBtn, hideQrBtn].forEach(button => {
            button.style.cssText = 'padding:7px 12px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#1e293b;cursor:pointer';
            qrActions.appendChild(button);
          });
          cell.appendChild(qrActions);
        });
      }

      addAction('Delete', async () => {
        if (!confirm(`Delete client "${client.username}"? This cannot be undone.`)) return;
        try {
          await api(`/api/clients/${client.id}`, { method: 'DELETE' });
          selectedClientIds.delete(Number(client.id));
          await loadClients();
          await loadDashboard();
        } catch (error) {
          $('clientPageError').textContent = error.message;
        }
      }, true);
      tr.appendChild(actions);

      const enabledCell = document.createElement('td');
      enabledCell.className = 'client-enabled-cell';

      const enabledSwitch = document.createElement('button');
      enabledSwitch.type = 'button';
      enabledSwitch.className = `client-enable-switch ${client.enabled ? 'is-on' : 'is-off'}`;
      enabledSwitch.setAttribute('role', 'switch');
      enabledSwitch.setAttribute('aria-checked', String(Boolean(client.enabled)));
      enabledSwitch.setAttribute('aria-label', `${client.username}: ${client.enabled ? 'Enabled' : 'Disabled'}`);
      enabledSwitch.title = client.enabled ? 'Turn client OFF' : 'Turn client ON';

      const switchTrack = document.createElement('span');
      switchTrack.className = 'client-switch-track';
      const switchThumb = document.createElement('span');
      switchThumb.className = 'client-switch-thumb';
      switchTrack.appendChild(switchThumb);
      enabledSwitch.appendChild(switchTrack);

      enabledSwitch.addEventListener('click', async () => {
        enabledSwitch.disabled = true;
        enabledSwitch.classList.add('is-loading');
        try {
          await api(`/api/clients/${client.id}`, {
            method: 'PUT',
            body: JSON.stringify({ enabled: !Boolean(client.enabled) })
          });
          await loadClients();
          await loadDashboard();
        } catch (error) {
          enabledSwitch.disabled = false;
          enabledSwitch.classList.remove('is-loading');
          $('clientPageError').textContent = error.message;
        }
      });

      enabledCell.appendChild(enabledSwitch);
      tr.appendChild(enabledCell);

      const onlineCell = document.createElement('td');
      const live = window.clientLiveSpeeds[client.id] || {};
      const isOnline = Boolean(client.enabled && !state.ended &&
        ((Number(live.uploadBps) || 0) > 0 || (Number(live.downloadBps) || 0) > 0));
      const onlineBadge = document.createElement('span');
      onlineBadge.className = `online-badge ${isOnline ? 'online' : 'offline'}`;
      onlineBadge.textContent = isOnline ? 'Online' : 'Offline';
      onlineCell.appendChild(onlineBadge);
      tr.appendChild(onlineCell);

      const nameCell = document.createElement('td');
      nameCell.className = 'client-name-cell';
      const name = document.createElement('strong');
      name.textContent = client.username;
      const id = document.createElement('small');
      id.textContent = client.client_uuid || client.email || `ID ${client.id}`;
      nameCell.append(name, id);
      tr.appendChild(nameCell);

      const inboundCell = makeCell(
        client.inbound_tag ? `${client.inbound_tag} : ${client.inbound_port}` : '—'
      );
      tr.appendChild(inboundCell);

      const trafficCell = document.createElement('td');
      trafficCell.textContent = state.limit > 0
        ? `${formatGB(used)} / ${state.limit.toFixed(2)} GB`
        : `${formatGB(used)} / Unlimited`;
      tr.appendChild(trafficCell);

      const speedCell = document.createElement('td');
      speedCell.className = 'speed-cell';
      speedCell.id = `client-speed-${client.id}`;
      speedCell.textContent = `↓ ${formatSpeed(live.downloadBps || 0)} ↑ ${formatSpeed(live.uploadBps || 0)}`;
      tr.appendChild(speedCell);

      if (remaining === null) {
        tr.appendChild(makeCell('Unlimited'));
      } else {
        const remainingPercent = state.limit > 0
          ? (remaining / limitBytes) * 100 : 0;
        tr.appendChild(makeProgressCell(
          `${formatGB(remaining)} left`,
          remainingPercent,
          'traffic'
        ));
      }

      const durationPercent = durationRemainingPercent(client);
      if (durationPercent === null) {
        tr.appendChild(makeCell('Unlimited'));
      } else {
        tr.appendChild(makeProgressCell(
          clientDuration(client),
          durationPercent,
          'duration',
          durationDaysColor(client)
        ));
      }
      body.appendChild(tr);
    }

    updateBulkControls();
    refreshClientSpeeds();
  } catch (error) {
    $('clientCount').textContent = 'Unable to load clients';
    $('clientPageError').textContent = error.message;
    const tr = document.createElement('tr');
    const td = makeCell('Could not load client data.');
    td.colSpan = 10;
    td.className = 'empty-cell';
    tr.appendChild(td);
    body.appendChild(tr);
    updateBulkControls();
  }
}

$('selectAllClients').addEventListener('change', event => {
  if (event.target.checked) {
    loadedClients.forEach(client => selectedClientIds.add(Number(client.id)));
  } else {
    loadedClients.forEach(client => selectedClientIds.delete(Number(client.id)));
  }
  document.querySelectorAll('.client-select').forEach(box => {
    box.checked = event.target.checked;
  });
  updateBulkControls();
});

$('deleteSelectedClientsBtn').addEventListener('click', async () => {
  const selected = loadedClients.filter(client =>
    selectedClientIds.has(Number(client.id))
  );
  if (!selected.length) return;

  const names = selected.map(client => client.username).join(', ');
  if (!confirm(
    `Delete ${selected.length} selected client(s)?\n\n${names}\n\nThis cannot be undone.`
  )) return;

  const button = $('deleteSelectedClientsBtn');
  button.disabled = true;
  button.textContent = 'Deleting...';

  let deleted = 0;
  let failure = '';

  for (const client of selected) {
    try {
      await api(`/api/clients/${client.id}`, { method: 'DELETE' });
      selectedClientIds.delete(Number(client.id));
      deleted++;
    } catch (error) {
      failure = `${client.username}: ${error.message}`;
      break;
    }
  }

  await loadClients();
  await loadDashboard();

  if (failure) {
    $('clientPageError').textContent =
      `Deleted ${deleted} client(s). Stopped because: ${failure}`;
  } else {
    $('clientPageError').textContent = `Successfully deleted ${deleted} client(s).`;
  }
});

$('clientForm').addEventListener('submit', async event => {
  event.preventDefault();
  $('clientFormError').textContent = '';

  const trafficLimit = Number($('clientTraffic').value);
  const ipLimit = $('clientIpLimit') ? Math.max(0, Math.floor(Number($('clientIpLimit').value) || 0)) : 0;
  if (!Number.isFinite(trafficLimit) || trafficLimit < 0 || trafficLimit > 100000) {
    $('clientFormError').textContent = 'Traffic limit must be between 0 and 100000 GB.';
    return;
  }

  const payload = {
    trafficLimit,
    ipLimit,
    expiryDate: $('clientExpiry').value || null
  };

  if (!editingClientId) {
    payload.username = $('clientUsername').value.trim();
    payload.inboundId = Number($('clientInbound').value);
  }

  try {
    if (editingClientId) {
      await api(`/api/clients/${editingClientId}`, {
        method:'PUT',
        body:JSON.stringify(payload)
      });
    } else {
      await api('/api/clients', {
        method:'POST',
        body:JSON.stringify(payload)
      });
    }

    hideClientForm();
    await loadClients();
    await loadDashboard();
  } catch (error) {
    $('clientFormError').textContent = error.message;
  }
});

$('addClientBtn').addEventListener('click', () => showClientForm());

$('cancelClientBtn').addEventListener('click', hideClientForm);

$('clientFormCard').addEventListener('click', event => {
  if (event.target === $('clientFormCard')) hideClientForm();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' &&
      !$('clientFormCard').classList.contains('hidden')) {
    hideClientForm();
  }
});

$('refreshClientsBtn').addEventListener('click', loadClients);


let xrayPreviewValid = false;

async function previewXrayConfig() {
  const button = $('previewXrayBtn');
  button.disabled = true;
  button.textContent = 'Checking...';
  $('xrayPageError').textContent = '';
  $('xrayPreviewResult').textContent = 'Validating configuration...';
  $('applyXrayBtn').disabled = true;
  xrayPreviewValid = false;

  try {
    const result = await api('/api/xray/preview');
    xrayPreviewValid = result.valid === true;
    $('xrayPreviewResult').textContent =
      `VALID — ${result.inboundCount} VPN inbounds, ${result.clientCount} clients. ${result.message || ''}`;
    $('applyXrayBtn').disabled = !xrayPreviewValid;
  } catch (error) {
    $('xrayPreviewResult').textContent = 'Configuration validation failed.';
    $('xrayPageError').textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = 'Preview Configuration';
  }
}

async function applyXrayConfig() {
  if (!xrayPreviewValid) {
    $('xrayPageError').textContent =
      'Please run Preview Configuration successfully before applying.';
    return;
  }

  const confirmed = confirm(
    'Apply this Xray configuration now?\n\n' +
    'Xray will restart briefly. The previous configuration will be backed up.'
  );
  if (!confirmed) return;

  const button = $('applyXrayBtn');
  button.disabled = true;
  $('previewXrayBtn').disabled = true;
  $('xrayPageError').textContent = '';
  $('xrayPreviewResult').textContent = 'Applying configuration. Please wait...';

  try {
    const result = await api('/api/xray/apply', {
      method: 'POST',
      body: JSON.stringify({confirm: true})
    });

    xrayPreviewValid = false;
    $('xrayPreviewResult').textContent =
      `SUCCESS — ${result.message || 'Configuration applied.'} ` +
      `VPN inbounds: ${result.inboundCount}. Backup: ${result.backup || 'created'}`;
  } catch (error) {
    $('xrayPreviewResult').textContent = 'Apply failed. Live configuration may be unchanged or rolled back.';
    $('xrayPageError').textContent = error.message;
  } finally {
    $('previewXrayBtn').disabled = false;
    button.disabled = true;
  }
}

$('previewXrayBtn').addEventListener('click', previewXrayConfig);
$('applyXrayBtn').addEventListener('click', applyXrayConfig);
$('refreshXrayBtn').addEventListener('click', previewXrayConfig);


// Traffic usage display
function formatTrafficBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return `${bytes.toFixed(0)} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(2)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(3)} GB`;
}

async function loadTraffic() {
  const body = $('trafficTableBody');
  $('trafficPageError').textContent = '';
  body.replaceChildren();

  try {
    const result = await api('/api/clients');
    const clients = Array.isArray(result.clients) ? result.clients : [];

    let upload = 0;
    let download = 0;

    clients.forEach(client => {
      upload += Number(client.upload_bytes) || 0;
      download += Number(client.download_bytes) || 0;
    });

    $('trafficUpload').textContent = formatTrafficBytes(upload);
    $('trafficDownload').textContent = formatTrafficBytes(download);
    $('trafficTotal').textContent = formatTrafficBytes(upload + download);
    $('trafficClientCount').textContent = clients.length;
    $('trafficUpdated').textContent = 'Refreshes from server data';

    if (!clients.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'empty-cell';
      td.textContent = 'No client traffic data available.';
      tr.appendChild(td);
      body.appendChild(tr);
      return;
    }

    clients.forEach(client => {
      const up = Number(client.upload_bytes) || 0;
      const down = Number(client.download_bytes) || 0;
      const total = Number(client.total_used_bytes) || up + down;
      const limit = Number(client.traffic_limit) || 0;
      const limitBytes = limit > 0 ? limit * 1024 ** 3 : 0;
      const percent = limitBytes > 0
        ? Math.min(100, total / limitBytes * 100)
        : 0;

      const tr = document.createElement('tr');

      const values = [
        client.username || 'Unknown',
        client.protocol || '--',
        formatTrafficBytes(up),
        formatTrafficBytes(down),
        formatTrafficBytes(total)
      ];

      values.forEach(value => {
        const td = document.createElement('td');
        td.textContent = value;
        tr.appendChild(td);
      });

      const limitCell = document.createElement('td');
      if (limit > 0) {
        const label = document.createElement('div');
        label.className = 'traffic-limit-label';
        label.textContent =
          `${percent.toFixed(1)}% · ${formatTrafficBytes(total)} / ${limit} GB`;

        const track = document.createElement('div');
        track.className = 'traffic-progress';
        const bar = document.createElement('div');
        bar.className = 'traffic-progress-bar';
        bar.style.width = `${percent}%`;
        if (percent >= 100) bar.classList.add('limit-reached');
        track.appendChild(bar);
        limitCell.append(label, track);
      } else {
        limitCell.textContent = 'Unlimited';
      }
      tr.appendChild(limitCell);

      const statusCell = document.createElement('td');
      const status = document.createElement('span');
      status.className = `inbound-status ${client.enabled ? 'enabled' : 'disabled'}`;
      status.textContent = client.enabled ? 'Enabled' : 'Disabled';
      statusCell.appendChild(status);
      tr.appendChild(statusCell);

      body.appendChild(tr);
    });
  } catch (error) {
    $('trafficPageError').textContent = error.message;
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 7;
    td.className = 'empty-cell';
    td.textContent = 'Could not load traffic usage.';
    tr.appendChild(td);
    body.appendChild(tr);
  }
}

// Advanced server settings
async function loadSettings() {
  const message = $('settingsMessage');
  message.textContent = '';
  message.className = 'settings-message';

  try {
    const result = await api('/api/settings');
    $('serverHost').value = result.serverHost || '';
    $('defaultTrafficLimit').value = result.defaultTrafficLimit ?? 0;
    $('defaultExpiryDays').value = result.defaultExpiryDays ?? 0;
    await loadTelegramSettings();
  } catch (error) {
    message.textContent = error.message;
    message.className = 'settings-message error';
  }
}

$('settingsForm').addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('saveSettingsBtn');
  const message = $('settingsMessage');
  button.disabled = true;
  message.textContent = 'Saving...';
  message.className = 'settings-message';

  try {
    const result = await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        serverHost: $('serverHost').value.trim(),
        defaultTrafficLimit: Number($('defaultTrafficLimit').value),
        defaultExpiryDays: Number($('defaultExpiryDays').value)
      })
    });
    message.textContent = result.message;
    message.className = 'settings-message success';
  } catch (error) {
    message.textContent = error.message;
    message.className = 'settings-message error';
  } finally {
    button.disabled = false;
  }
});


// Telegram settings tabs and token visibility
document.querySelectorAll('.telegram-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    const selected = tab.dataset.tab;
    document.querySelectorAll('.telegram-tab').forEach(item => {
      const active = item === tab;
      item.classList.toggle('active', active);
      item.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    $('telegramGeneralPanel').hidden = selected !== 'general';
    $('telegramGeneralPanel').classList.toggle('hidden', selected !== 'general');
    $('telegramNotificationsPanel').hidden = selected !== 'notifications';
    $('telegramNotificationsPanel').classList.toggle('hidden', selected !== 'notifications');
  });
});

$('telegramTokenToggle').addEventListener('click', () => {
  const input = $('telegramToken');
  const showing = input.type === 'text';
  input.type = showing ? 'password' : 'text';
  $('telegramTokenToggle').textContent = showing ? 'Show' : 'Hide';
  $('telegramTokenToggle').setAttribute('aria-label', showing ? 'Show token' : 'Hide token');
});

// Telegram Bot settings
async function loadTelegramSettings() {
  const msg = $('telegramSettingsMessage');
  try {
    const r = await api('/api/telegram/settings');
    $('telegramEnabled').checked = r.enabled === true;
    $('telegramToken').value = '';
    $('telegramTokenStatus').textContent = r.tokenConfigured
      ? 'Token configured. Leave blank to keep current token.'
      : 'No token configured yet. Enter your BotFather token.';
    $('telegramAdminChatIds').value = r.adminChatIds || '';
    $('telegramWelcomeMessage').value = r.welcomeMessage || '';
    $('telegramPaymentInstructions').value = r.paymentInstructions || '';
    $('telegramLanguage').value = r.language || 'en';
    $('telegramApiServer').value = r.apiServer || '';
    msg.textContent = '';
    msg.className = 'settings-message';
  } catch (e) {
    msg.textContent = e.message;
    msg.className = 'settings-message error';
  }
}

$('telegramSettingsForm').addEventListener('submit', async event => {
  event.preventDefault();
  const btn = $('saveTelegramSettingsBtn');
  const msg = $('telegramSettingsMessage');
  btn.disabled = true;
  msg.textContent = 'Saving...';
  msg.className = 'settings-message';
  try {
    const r = await api('/api/telegram/settings', {
      method:'PUT',
      body:JSON.stringify({
        enabled:$('telegramEnabled').checked,
        token:$('telegramToken').value.trim(),
        adminChatIds:$('telegramAdminChatIds').value.trim(),
        welcomeMessage:$('telegramWelcomeMessage').value,
        paymentInstructions:$('telegramPaymentInstructions').value,
        language:$('telegramLanguage').value,
        apiServer:$('telegramApiServer').value.trim()
      })
    });
    $('telegramToken').value = '';
    $('telegramTokenStatus').textContent = r.tokenConfigured
      ? 'Token configured. Leave blank to keep current token.'
      : 'No token configured yet.';
    msg.textContent = r.message;
    msg.className = 'settings-message success';
  } catch (e) {
    msg.textContent = e.message;
    msg.className = 'settings-message error';
  } finally {
    btn.disabled = false;
  }
});

$('testTelegramBtn').addEventListener('click', async () => {
  const btn = $('testTelegramBtn');
  const msg = $('telegramSettingsMessage');
  btn.disabled = true;
  msg.textContent = 'Testing Telegram connection...';
  msg.className = 'settings-message';
  try {
    const r = await api('/api/telegram/test', {method:'POST', body:'{}'});
    msg.textContent = r.message;
    msg.className = 'settings-message success';
  } catch (e) {
    msg.textContent = e.message;
    msg.className = 'settings-message error';
  } finally {
    btn.disabled = false;
  }
});

$('passwordForm').addEventListener('submit', async event => {
  event.preventDefault();

  const currentPassword = $('currentAdminPassword').value;
  const newPassword = $('newAdminPassword').value;
  const confirmPassword = $('confirmAdminPassword').value;
  const button = $('changePasswordBtn');
  const message = $('passwordMessage');

  message.className = 'settings-message';

  if (newPassword.length < 8) {
    message.textContent = 'New password must be at least 8 characters.';
    message.classList.add('error');
    return;
  }

  if (newPassword !== confirmPassword) {
    message.textContent = 'New passwords do not match.';
    message.classList.add('error');
    return;
  }

  button.disabled = true;
  message.textContent = 'Changing password...';

  try {
    const result = await api('/api/auth/password', {
      method: 'PUT',
      body: JSON.stringify({
        currentPassword,
        newPassword,
        confirmPassword
      })
    });

    $('passwordForm').reset();
    showLogin();
    $('loginError').textContent = result.message ||
      'Password changed. Please sign in again.';
  } catch (error) {
    message.textContent = error.message;
    message.classList.add('error');
  } finally {
    button.disabled = false;
  }
});

$('reloadSettingsBtn').addEventListener('click', loadSettings);
$('refreshTrafficBtn').addEventListener('click', loadTraffic);


// Package management
let editingPackageId = null;

function packageEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[char]);
}

function updatePackageCurrencyPreview() {
  const price = Number($('packagePrice').value || 0);
  const currency = $('packageCurrency').value.trim();
  $('packageCurrencyPreview').textContent =
    `${price.toLocaleString('en-US')} ${currency}`;
}

$('packagePrice').addEventListener('input', updatePackageCurrencyPreview);
$('packageCurrency').addEventListener('input', updatePackageCurrencyPreview);

function resetPackageForm() {
  editingPackageId = null;
  $('packageForm').reset();
  $('packageDuration').value = 30;
  $('packageTraffic').value = 0;
  $('packagePrice').value = 0;
  $('packageCurrency').value = '';
  updatePackageCurrencyPreview();
  $('packageProtocol').value = 'BOTH';
  $('packageFormTitle').textContent = 'Add New Package';
  $('savePackageBtn').textContent = 'Save Package';
  $('packageFormError').textContent = '';
  $('packageFormCard').classList.add('hidden');
}

async function loadPackages() {
  const body = $('packageTableBody');
  body.innerHTML = '<tr><td colspan="7" class="empty-cell">Loading packages...</td></tr>';
  $('packagePageMessage').textContent = '';

  try {
    const result = await api('/api/packages');
    const packages = result.packages || [];
    $('packageCount').textContent = `${packages.length} package(s)`;

    if (!packages.length) {
      body.innerHTML = '<tr><td colspan="7" class="empty-cell">No packages yet. Add your first package.</td></tr>';
      return;
    }

    body.innerHTML = packages.map(item => `
      <tr>
        <td><strong>${packageEscape(item.name)}</strong>
          ${item.description ? `<small class="field-hint">${packageEscape(item.description)}</small>` : ''}
        </td>
        <td>${Number(item.price).toLocaleString('en-US')} ${packageEscape(item.currency || 'MMK')}</td>
        <td>${Number(item.duration_days)} days</td>
        <td>${Number(item.traffic_limit_gb) === 0 ? 'Unlimited' : `${packageEscape(item.traffic_limit_gb)} GB`}</td>
        <td>${packageEscape(item.protocol)}</td>
        <td><span class="${item.enabled ? 'online' : 'offline'}">${item.enabled ? 'Enabled' : 'Disabled'}</span></td>
        <td>
          <button class="table-action" data-package-action="edit" data-id="${item.id}">Edit</button>
          <button class="table-action" data-package-action="toggle" data-id="${item.id}" data-enabled="${item.enabled ? 0 : 1}">${item.enabled ? 'Disable' : 'Enable'}</button>
          <button class="table-action danger" data-package-action="delete" data-id="${item.id}">Delete</button>
        </td>
      </tr>
    `).join('');
  } catch (error) {
    body.innerHTML = `<tr><td colspan="7" class="empty-cell">${packageEscape(error.message)}</td></tr>`;
    $('packageCount').textContent = 'Unable to load packages';
  }
}

$('addPackageBtn').addEventListener('click', () => {
  resetPackageForm();
  $('packageFormTitle').textContent = 'Add New Package';
  $('packageFormCard').classList.remove('hidden');
  $('packageName').focus();
});

$('cancelPackageBtn').addEventListener('click', resetPackageForm);
$('refreshPackagesBtn').addEventListener('click', loadPackages);

$('packageForm').addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('savePackageBtn');
  const errorBox = $('packageFormError');
  errorBox.textContent = '';
  button.disabled = true;

  const payload = {
    name: $('packageName').value.trim(),
    price: Number($('packagePrice').value),
    currency: $('packageCurrency').value.trim(),
    duration_days: Number($('packageDuration').value),
    traffic_limit_gb: Number($('packageTraffic').value),
    protocol: $('packageProtocol').value,
    description: $('packageDescription').value.trim()
  };

  try {
    await api(editingPackageId ? `/api/packages/${editingPackageId}` : '/api/packages', {
      method: editingPackageId ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    });
    resetPackageForm();
    await loadPackages();
    $('packagePageMessage').textContent = 'Package saved successfully.';
  } catch (error) {
    errorBox.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$('packageTableBody').addEventListener('click', async event => {
  const button = event.target.closest('button[data-package-action]');
  if (!button) return;

  const id = Number(button.dataset.id);
  const action = button.dataset.packageAction;

  try {
    if (action === 'edit') {
      const result = await api('/api/packages');
      const item = (result.packages || []).find(p => Number(p.id) === id);
      if (!item) throw new Error('Package not found.');

      editingPackageId = id;
      $('packageName').value = item.name;
      $('packagePrice').value = item.price;
      $('packageCurrency').value = item.currency || 'MMK';
      updatePackageCurrencyPreview();
      $('packageDuration').value = item.duration_days;
      $('packageTraffic').value = item.traffic_limit_gb;
      $('packageProtocol').value = item.protocol;
      $('packageDescription').value = item.description || '';
      $('packageFormTitle').textContent = 'Edit Package';
      $('savePackageBtn').textContent = 'Update Package';
      $('packageFormError').textContent = '';
      $('packageFormCard').classList.remove('hidden');
      $('packageName').focus();
      return;
    }

    if (action === 'delete') {
      if (!confirm('Delete this package? This cannot be undone.')) return;
      await api(`/api/packages/${id}`, { method: 'DELETE' });
    }

    if (action === 'toggle') {
      await api(`/api/packages/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: button.dataset.enabled === '1' })
      });
    }

    await loadPackages();
  } catch (error) {
    $('packagePageMessage').textContent = error.message;
  }
});


// Customer Management
let editingCustomerId = null;
let attachingCustomerId = null;
let customerCache = [];

function customerEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;',
    '"': '&quot;', "'": '&#39;'
  })[char]);
}

function resetCustomerForm() {
  editingCustomerId = null;
  $('customerForm').reset();
  $('customerStatus').value = 'ACTIVE';
  $('customerFormTitle').textContent = 'Add New Customer';
  $('saveCustomerBtn').textContent = 'Save Customer';
  $('customerFormError').textContent = '';
  $('customerFormCard').classList.add('hidden');
}

function closeAttachClients() {
  attachingCustomerId = null;
  $('attachClientsCard').classList.add('hidden');
  $('attachClientsList').innerHTML = '';
  $('attachClientsError').textContent = '';
}

async function loadCustomers() {
  const body = $('customerTableBody');
  body.innerHTML = '<tr><td colspan="6" class="empty-cell">Loading customers...</td></tr>';
  $('customerPageMessage').textContent = '';

  try {
    const result = await api('/api/customers');
    customerCache = result.customers || [];
    $('customerCount').textContent = `${customerCache.length} customer(s)`;

    if (!customerCache.length) {
      body.innerHTML = '<tr><td colspan="6" class="empty-cell">No customers yet. Add your first customer.</td></tr>';
      return;
    }

    body.innerHTML = customerCache.map(customer => {
      const telegram = [
        customer.telegram_username ? '@' + customer.telegram_username : '',
        customer.telegram_id ? 'ID: ' + customer.telegram_id : ''
      ].filter(Boolean).join('<br>') || '—';

      return `
        <tr>
          <td><strong>${customerEscape(customer.customer_name)}</strong>
            ${customer.notes ? `<small class="field-hint">${customerEscape(customer.notes)}</small>` : ''}
          </td>
          <td>${telegram}</td>
          <td>${customerEscape(customer.phone || '—')}</td>
          <td>${Number(customer.client_count || 0)}</td>
          <td><span class="${customer.status === 'ACTIVE' ? 'online' : 'offline'}">${customer.status === 'ACTIVE' ? 'Active' : 'Inactive'}</span></td>
          <td>
            <button class="table-action" data-customer-action="edit" data-id="${customer.id}">Edit</button>
            <button class="table-action" data-customer-action="attach" data-id="${customer.id}">VPN Clients</button>
            <button class="table-action" data-customer-action="toggle" data-id="${customer.id}" data-status="${customer.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'}">${customer.status === 'ACTIVE' ? 'Disable' : 'Enable'}</button>
            <button class="table-action danger" data-customer-action="delete" data-id="${customer.id}">Delete</button>
          </td>
        </tr>
      `;
    }).join('');
  } catch (error) {
    body.innerHTML = `<tr><td colspan="6" class="empty-cell">${customerEscape(error.message)}</td></tr>`;
    $('customerCount').textContent = 'Unable to load customers';
  }
}

$('addCustomerBtn').addEventListener('click', () => {
  resetCustomerForm();
  $('customerFormCard').classList.remove('hidden');
  $('customerName').focus();
});

$('cancelCustomerBtn').addEventListener('click', resetCustomerForm);
$('refreshCustomersBtn').addEventListener('click', loadCustomers);
$('cancelAttachedClientsBtn').addEventListener('click', closeAttachClients);

$('customerForm').addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('saveCustomerBtn');
  $('customerFormError').textContent = '';
  button.disabled = true;

  const payload = {
    customer_name: $('customerName').value.trim(),
    telegram_id: $('customerTelegramId').value.trim(),
    telegram_username: $('customerTelegramUsername').value.trim(),
    phone: $('customerPhone').value.trim(),
    notes: $('customerNotes').value.trim(),
    status: $('customerStatus').value
  };

  try {
    await api(editingCustomerId ? `/api/customers/${editingCustomerId}` : '/api/customers', {
      method: editingCustomerId ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    });
    resetCustomerForm();
    await loadCustomers();
    $('customerPageMessage').textContent = 'Customer saved successfully.';
  } catch (error) {
    $('customerFormError').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

async function openCustomerClients(customerId) {
  attachingCustomerId = customerId;
  $('attachClientsTitle').textContent = 'Attach VPN Clients';
  $('attachClientsError').textContent = '';
  $('attachClientsList').innerHTML = '<p class="muted">Loading clients...</p>';
  $('attachClientsCard').classList.remove('hidden');

  try {
    const [customerResult, clientsResult] = await Promise.all([
      api('/api/customers'),
      api('/api/customers/available-clients')
    ]);
    const customer = (customerResult.customers || []).find(c => Number(c.id) === customerId);
    if (!customer) throw new Error('Customer not found.');

    const selected = new Set((customer.clients || []).map(c => Number(c.id)));
    $('attachClientsTitle').textContent = `VPN Clients — ${customer.customer_name}`;

    const clients = clientsResult.clients || [];
    if (!clients.length) {
      $('attachClientsList').innerHTML = '<p class="muted">No VPN clients available. Create clients first.</p>';
      return;
    }

    $('attachClientsList').innerHTML = clients.map(client => {
      const id = Number(client.id);
      const belongsElsewhere = client.customer_id !== null && Number(client.customer_id) !== customerId;
      const checked = selected.has(id);
      const detail = `${client.protocol || 'VPN'} · ${client.enabled ? 'Enabled' : 'Disabled'}`;
      return `
        <label class="customer-client-option ${belongsElsewhere ? 'is-assigned' : ''}">
          <input type="checkbox" class="customer-client-checkbox" value="${id}"
            ${checked ? 'checked' : ''} ${belongsElsewhere ? 'disabled' : ''}>
          <span><strong>${customerEscape(client.username)}</strong>
            <small>${customerEscape(detail)}${belongsElsewhere ? ' · Assigned to another customer' : ''}</small>
          </span>
        </label>
      `;
    }).join('');
  } catch (error) {
    $('attachClientsError').textContent = error.message;
  }
}

$('saveAttachedClientsBtn').addEventListener('click', async () => {
  if (!attachingCustomerId) return;
  const button = $('saveAttachedClientsBtn');
  button.disabled = true;
  $('attachClientsError').textContent = '';

  const client_ids = Array.from(
    document.querySelectorAll('.customer-client-checkbox:checked')
  ).map(input => Number(input.value));

  try {
    await api(`/api/customers/${attachingCustomerId}/clients`, {
      method: 'PUT',
      body: JSON.stringify({ client_ids })
    });
    closeAttachClients();
    await loadCustomers();
    $('customerPageMessage').textContent = 'VPN client assignments saved.';
  } catch (error) {
    $('attachClientsError').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$('customerTableBody').addEventListener('click', async event => {
  const button = event.target.closest('button[data-customer-action]');
  if (!button) return;

  const id = Number(button.dataset.id);
  const action = button.dataset.customerAction;
  const customer = customerCache.find(item => Number(item.id) === id);

  try {
    if (action === 'edit') {
      if (!customer) throw new Error('Customer not found.');
      editingCustomerId = id;
      $('customerName').value = customer.customer_name || '';
      $('customerTelegramId').value = customer.telegram_id || '';
      $('customerTelegramUsername').value = customer.telegram_username || '';
      $('customerPhone').value = customer.phone || '';
      $('customerNotes').value = customer.notes || '';
      $('customerStatus').value = customer.status || 'ACTIVE';
      $('customerFormTitle').textContent = 'Edit Customer';
      $('saveCustomerBtn').textContent = 'Update Customer';
      $('customerFormError').textContent = '';
      $('customerFormCard').classList.remove('hidden');
      $('customerName').focus();
      return;
    }

    if (action === 'attach') {
      await openCustomerClients(id);
      return;
    }

    if (action === 'toggle') {
      await api(`/api/customers/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: button.dataset.status })
      });
    }

    if (action === 'delete') {
      if (!confirm('Delete this customer? Customers with attached VPN clients cannot be deleted.')) return;
      await api(`/api/customers/${id}`, { method: 'DELETE' });
    }

    await loadCustomers();
  } catch (error) {
    $('customerPageMessage').textContent = error.message;
  }
});



function showOrderScreenshot(order, triggerButton) {
  const overlay = document.createElement('div');
  overlay.className = 'order-screenshot-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Payment Screenshot');

  const modal = document.createElement('div');
  modal.className = 'order-screenshot-modal';

  const toolbar = document.createElement('div');
  toolbar.className = 'order-screenshot-toolbar';

  const heading = document.createElement('strong');
  heading.textContent = 'PAYMENT SCREENSHOT';

  toolbar.appendChild(heading);

  const imageWrap = document.createElement('div');
  imageWrap.className = 'order-screenshot-image-wrap';

  const image = document.createElement('img');
  image.className = 'order-screenshot-image';
  image.alt = 'Payment screenshot for order ' + (order.order_code || order.id);
  image.src = `/api/orders/${encodeURIComponent(order.id)}/payment`;

  const error = document.createElement('div');
  error.className = 'order-screenshot-error';
  error.textContent = 'Payment Screenshot Not Available';
  error.hidden = true;

  image.addEventListener('error', () => {
    image.hidden = true;
    error.hidden = false;
  });

  image.addEventListener('click', () => {
    image.classList.toggle('order-screenshot-zoom');
  });

  imageWrap.append(image, error);

  const footer = document.createElement('div');
  footer.className = 'order-screenshot-footer';

  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'order-screenshot-button order-screenshot-back';
  back.textContent = '← BACK TO ORDERS';

  footer.appendChild(back);
  modal.append(toolbar, imageWrap, footer);
  overlay.appendChild(modal);
  document.body.appendChild(overlay);

  const closeModal = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKeyDown);
    if (triggerButton && triggerButton.isConnected) triggerButton.focus();
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape') closeModal();
  };

  back.addEventListener('click', closeModal);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closeModal();
  });
  document.addEventListener('keydown', onKeyDown);
  back.focus();
}

async function loadOrders() {
  const body = $('ordersTableBody');
  const message = $('ordersPageMessage');
  body.replaceChildren();
  message.textContent = 'Loading orders...';
  message.className = 'settings-message';

  try {
    const status = $('ordersStatusFilter').value;
    const result = await api('/api/orders' + (status ? '?status=' + encodeURIComponent(status) : ''));
    const orders = Array.isArray(result.orders) ? result.orders : [];

    if (!orders.length) {
      const tr = document.createElement('tr');
      const td = makeCell('No orders found.');
      td.colSpan = 7;
      td.className = 'empty-cell';
      tr.appendChild(td);
      body.appendChild(tr);
      message.textContent = 'No orders to display.';
      return;
    }

    for (const order of orders) {
      const tr = document.createElement('tr');
      const orderCell = document.createElement('td');
      const orderStrong = document.createElement('strong');
      orderStrong.textContent = order.order_code || ('#' + order.id);
      const orderSmall = document.createElement('small');
      orderSmall.textContent = order.created_at || '';
      orderCell.append(orderStrong, document.createElement('br'), orderSmall);

      const customerCell = document.createElement('td');
      customerCell.textContent = order.customer_name || 'မရရှိသေးပါ';
      const telegramSmall = document.createElement('small');
      telegramSmall.textContent = order.telegram_username
        ? '@' + order.telegram_username
        : (order.telegram_id || '');
      customerCell.appendChild(document.createElement('br'));
      customerCell.appendChild(telegramSmall);

      const packageCell = document.createElement('td');
      const packageStrong = document.createElement('strong');
      packageStrong.textContent = order.package_name || '—';
      const orderType = document.createElement('small');
      orderType.textContent = Number(order.renewal_client_id || 0) > 0
        ? '↻ RENEWAL' : '＋ PURCHASE';
      packageCell.append(packageStrong, document.createElement('br'), orderType);
      const packageSmall = document.createElement('small');
      packageSmall.textContent =
        `${Number(order.price ?? 0).toLocaleString('en-US')} ${order.currency || 'MMK'} · ${order.duration_days ?? '—'} days · ${order.traffic_limit_gb ?? '—'} GB`;
      packageCell.append(packageSmall);

      const paymentCell = document.createElement('td');
      if (order.payment_id) {
        const preview = document.createElement('button');
        preview.type = 'button';
        preview.className = 'order-action order-preview';
        preview.textContent = 'View Screenshot';
        preview.addEventListener('click', () => {
          showOrderScreenshot(order, preview);
        });
        paymentCell.appendChild(preview);
      } else {
        paymentCell.textContent = 'Not received';
      }

      const protocolCell = document.createElement('td');
      protocolCell.textContent = order.selected_protocol || order.package_protocol || '—';

      const statusCell = document.createElement('td');
      const statusBadge = document.createElement('span');
      statusBadge.className = 'order-status status-' + String(order.status || '').toLowerCase();
      statusBadge.textContent = order.status || 'UNKNOWN';
      statusCell.appendChild(statusBadge);

      const actionsCell = document.createElement('td');
      if (order.status === 'PENDING' && !order.client_id) {
        const approve = document.createElement('button');
        approve.type = 'button';
        approve.className = 'order-action order-approve';
        approve.textContent = 'Approve';
        approve.addEventListener('click', async () => {
          const protocol = order.selected_protocol || '';
          if (order.package_protocol === 'BOTH' &&
              !['VLESS', 'SHADOWSOCKS'].includes(protocol)) {
            alert('ဒီ Order မှာ Customer ရွေးထားတဲ့ Protocol မရှိသေးပါ။ Order ကို မ Approve လုပ်နိုင်သေးပါ။');
            return;
          }
          const isRenewal = Number(order.renewal_client_id || 0) > 0;
          const approvalText = isRenewal
            ? `Approve renewal ${order.order_code || '#' + order.id} and extend the existing VPN client?`
            : `Approve ${order.order_code || '#' + order.id} and create VPN client?`;
          if (!confirm(approvalText)) return;
          approve.disabled = true;
          try {
            const result = await api(`/api/orders/${order.id}/approve`, {
              method: 'POST',
              body: JSON.stringify(protocol ? { protocol } : {})
            });
            alert(result.message + '\nClient: ' + result.clientName +
              (result.expiryDate ? '\nExpiry: ' + result.expiryDate : ''));
            await loadOrders();
          } catch (error) {
            alert(error.message);
            approve.disabled = false;
          }
        });

        const reject = document.createElement('button');
        reject.type = 'button';
        reject.className = 'order-action order-reject';
        reject.textContent = 'Reject';
        reject.addEventListener('click', async () => {
          const reason = prompt('Rejection reason (optional):', '');
          if (reason === null) return;
          if (!confirm(`Reject ${order.order_code || '#' + order.id}?`)) return;
          reject.disabled = true;
          try {
            const result = await api(`/api/orders/${order.id}/reject`, {
              method: 'POST',
              body: JSON.stringify({ reason })
            });
            alert(result.message);
            await loadOrders();
          } catch (error) {
            alert(error.message);
            reject.disabled = false;
          }
        });
        actionsCell.append(approve, reject);
      }

      if (['PENDING', 'REJECTED', 'CANCELLED'].includes(order.status) &&
          !order.client_id && !order.linked_client_id) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'order-action order-reject';
        remove.textContent = 'Delete';
        remove.addEventListener('click', async () => {
          if (!confirm(`Delete order ${order.order_code || '#' + order.id}? This cannot be undone.`)) return;
          remove.disabled = true;
          try {
            const result = await api(`/api/orders/${order.id}`, {
              method: 'DELETE'
            });
            alert(result.message);
            await loadOrders();
          } catch (error) {
            alert(error.message);
            remove.disabled = false;
          }
        });
        actionsCell.appendChild(remove);
      }

      if ((order.client_id || order.renewal_client_id || order.linked_client_id) &&
                 order.status === 'APPROVED') {
        const linkedClientId = order.linked_client_id ||
          order.client_id || order.renewal_client_id;
        const clientLabel = document.createElement('span');
        clientLabel.textContent = 'Client #' + linkedClientId;

        const resend = document.createElement('button');
        resend.type = 'button';
        resend.className = 'order-action';
        resend.textContent = 'Resend Telegram';
        resend.addEventListener('click', async () => {
          if (!confirm(`Resend VPN details for ${order.order_code || '#' + order.id} to customer Telegram?`)) return;
          resend.disabled = true;
          try {
            const result = await api(`/api/orders/${order.id}/resend-notification`, {
              method: 'POST',
              body: JSON.stringify({})
            });
            alert(result.message);
          } catch (error) {
            alert(error.message);
            resend.disabled = false;
          }
        });

        actionsCell.append(clientLabel, resend);
      } else if (order.status !== 'PENDING' && (order.client_id || order.renewal_client_id || order.linked_client_id)) {
        actionsCell.textContent = 'Client #' +
          (order.linked_client_id || order.client_id || order.renewal_client_id);
      } else if (!actionsCell.childNodes.length) {
        actionsCell.textContent = '—';
      }

      tr.append(orderCell, customerCell, packageCell, paymentCell,
        protocolCell, statusCell, actionsCell);
      body.appendChild(tr);
    }
    message.textContent = `${orders.length} order(s)`;
  } catch (error) {
    message.textContent = error.message;
    message.className = 'settings-message error';
    const tr = document.createElement('tr');
    const td = makeCell('Could not load orders.');
    td.colSpan = 7;
    td.className = 'empty-cell';
    tr.appendChild(td);
    body.appendChild(tr);
  }
}

$('refreshOrdersBtn').addEventListener('click', loadOrders);
$('ordersStatusFilter').addEventListener('change', loadOrders);

document.querySelectorAll('.nav').forEach(button => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.nav').forEach(item => item.classList.remove('active'));
    button.classList.add('active');

    const page = button.dataset.page;
    $('pageTitle').textContent = page === 'Xray' ? 'Xray Configuration' : page;
    $('dashboardPage').classList.toggle('hidden', page !== 'Dashboard');
    $('inboundsPage').classList.toggle('hidden', page !== 'Inbounds');
    $('clientsPage').classList.toggle('hidden', page !== 'Clients');
    $('packagesPage').classList.toggle('hidden', page !== 'Packages');
    $('customersPage').classList.toggle('hidden', page !== 'Customers');
    $('ordersPage').classList.toggle('hidden', page !== 'Orders');
    $('xrayPage').classList.toggle('hidden', page !== 'Xray');
    $('trafficPage').classList.toggle('hidden', page !== 'Traffic');
    $('settingsPage').classList.toggle('hidden', page !== 'Settings');

    if (page === 'Inbounds') loadInbounds();
    if (page === 'Packages') loadPackages();
    if (page === 'Customers') loadCustomers();
    if (page === 'Orders') loadOrders();
    if (page === 'Clients') {
      loadClients();
      startClientSpeedPolling();
    } else {
      stopClientSpeedPolling();
    }
    if (page === 'Xray') previewXrayConfig();
    if (page === 'Traffic') loadTraffic();
    if (page === 'Settings') loadSettings();
    $('sidebar').classList.remove('open');
  });
});

$('menuToggle').addEventListener('click', () => $('sidebar').classList.toggle('open'));

// Close mobile sidebar when clicking outside it
document.addEventListener('click', event => {
  const sidebar = $('sidebar');
  const toggle = $('menuToggle');

  if (
    window.innerWidth <= 650 &&
    sidebar.classList.contains('open') &&
    !sidebar.contains(event.target) &&
    !toggle.contains(event.target)
  ) {
    sidebar.classList.remove('open');
  }
});


(async () => {
  try {
    const me = await api('/api/auth/me');
    showApp(me.username);
  } catch (_) {
    showLogin();
  }
})();

;window.__wsTlsBound=1;document.addEventListener("change",(e)=>{if(e.target&&e.target.id==="inboundProtocol"){const v=e.target.value;const r=document.getElementById("realityFields");const s=document.getElementById("shadowsocksFields");const w=document.getElementById("wsTlsFields");if(r)r.classList.toggle("hidden",v!=="VLESS");if(s)s.classList.toggle("hidden",v!=="SHADOWSOCKS");if(w)w.classList.toggle("hidden",v!=="VLESS_WS_TLS");}});
