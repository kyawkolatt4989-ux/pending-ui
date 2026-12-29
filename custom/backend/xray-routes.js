const xrayManager = require('./xray-manager');
const applyXrayConfig = require('./xray-apply');

module.exports = function registerXrayRoutes(app, db, requireAuth) {
  app.get('/api/xray/preview', requireAuth, (req, res) => {
    try {
      const result = xrayManager.preview(db);
      res.json({
        status: 'ok',
        valid: result.valid,
        inboundCount: result.inboundCount,
        clientCount: result.clientCount,
        message: 'Configuration validated. Live config unchanged.'
      });
    } catch (error) {
      res.status(400).json({
        status: 'error',
        valid: false,
        error: error.message
      });
    }
  });

  app.post('/api/xray/apply', requireAuth, (req, res) => {
    if (process.env.PENDING_UI_ALLOW_XRAY_APPLY !== '1') {
      return res.status(503).json({
        status: 'disabled',
        error: 'Xray apply is disabled until installation is configured.'
      });
    }

    if (req.body?.confirm !== true) {
      return res.status(400).json({
        status: 'confirmation_required',
        message: 'Explicit confirmation is required. Live config unchanged.'
      });
    }

    try {
      const result = applyXrayConfig(db);
      return res.json({
        status: 'success',
        message: 'Xray configuration applied successfully.',
        inboundCount: result.inboundCount,
        backup: result.backup
      });
    } catch (error) {
      console.error('Xray apply failed:', error.message);
      return res.status(500).json({
        status: 'error',
        error: error.message,
        backup: error.backup || null
      });
    }
  });
};
