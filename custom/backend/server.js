'use strict';

const path = require('node:path');
const express = require('express');
const { db } = require('./database');
const { createSecurityMiddleware } = require('./security');
const { createAuthRouter } = require('./auth-routes');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error('Invalid PORT configuration.');
}

app.use(express.json({ limit: '32kb' }));
app.use(express.urlencoded({ extended: false, limit: '16kb' }));

const security = createSecurityMiddleware(app, db);
app.use('/api/auth', createAuthRouter(db, security));

app.use('/api', security.csrfProtection);

function requireAuth(req, res, next) {
  if (!req.session?.admin?.id) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  req.admin = {
    id: req.session.admin.id,
    admin_id: req.session.admin.id,
    username: req.session.admin.username
  };
  next();
}

require('./core-routes')(app, db, requireAuth);
require('./client-routes')(app, db, requireAuth);
require('./inbound-routes')(app, db, requireAuth);
require('./orders-routes')(app, db, requireAuth);
require('./package-routes')(app, db, requireAuth);
require('./customer-routes')(app, db, requireAuth);
require('./xray-routes')(app, db, requireAuth);

// Safe staging response: do not start the live Xray stats poller.
app.get('/api/clients/speeds', requireAuth, (_req, res) => {
  res.json({ status: 'ok', speeds: {} });
});

app.get('/api/health', (_req, res) => {
  try {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', panel: 'Pending UI', database: 'connected' });
  } catch {
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

app.use(express.static(path.join(__dirname, '..', 'frontend'), {
  dotfiles: 'deny',
  index: 'index.html',
  etag: true,
  maxAge: '1h'
}));

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err, _req, res, _next) => {
  console.error('[HTTP]', err.message);
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request too large' });
  }
  res.status(500).json({ error: 'Internal server error' });
});

const server = app.listen(PORT, HOST, () => {
  console.log(`Pending UI listening on http://${HOST}:${PORT}`);
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } finally {
      process.exit(0);
    }
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
