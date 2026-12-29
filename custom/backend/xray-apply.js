'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const xrayManager = require('./xray-manager');

const CONFIG = process.env.XRAY_CONFIG || '/usr/local/etc/xray/config.json';
const BACKUP_DIR = process.env.PENDING_UI_BACKUP_DIR || '/var/backups/pending-ui';
const XRAY_SERVICE = process.env.XRAY_SERVICE || 'xray.service';

module.exports = function applyXrayConfig(db) {
  if (process.env.PENDING_UI_ALLOW_XRAY_APPLY !== '1') {
    return { success: false, skipped: true, reason: 'Xray apply is disabled.' };
  }

  let backupFile;
  let tempFile;
  let applied = false;

  try {
    const config = xrayManager.buildConfig(db);
    if (!config.inbounds.length) throw new Error('No enabled inbounds.');
    xrayManager.validateConfig(config);

    fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
    fs.chmodSync(BACKUP_DIR, 0o700);

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backupFile = path.join(BACKUP_DIR, `xray-${stamp}.json`);
    fs.copyFileSync(CONFIG, backupFile);
    fs.chmodSync(backupFile, 0o600);

    tempFile = path.join(path.dirname(CONFIG),
      `.pending-ui-${process.pid}-${Date.now()}.json`);

    fs.writeFileSync(tempFile, JSON.stringify(config, null, 2), {
      mode: 0o640, flag: 'wx'
    });
    fs.chownSync(tempFile, 0, fs.statSync(CONFIG).gid);
    fs.chmodSync(tempFile, 0o640);
    fs.renameSync(tempFile, CONFIG);
    tempFile = null;
    applied = true;

    execFileSync('systemctl', ['restart', XRAY_SERVICE], {
      stdio: 'pipe', timeout: 30000
    });
    execFileSync('systemctl', ['is-active', '--quiet', XRAY_SERVICE], {
      stdio: 'pipe', timeout: 10000
    });

    return {
      success: true,
      backup: backupFile,
      inboundCount: config.inbounds.filter(i => i.tag !== 'api').length
    };
  } catch (error) {
    if (tempFile) {
      try { fs.unlinkSync(tempFile); } catch {}
    }

    if (applied && backupFile && fs.existsSync(backupFile)) {
      try {
        const rollbackTemp = CONFIG + `.rollback-${process.pid}`;
        fs.copyFileSync(backupFile, rollbackTemp);
        fs.chownSync(rollbackTemp, 0, fs.statSync(CONFIG).gid);
        fs.chmodSync(rollbackTemp, 0o640);
        fs.renameSync(rollbackTemp, CONFIG);
        execFileSync('systemctl', ['restart', XRAY_SERVICE], {
          stdio: 'pipe', timeout: 30000
        });
      } catch (rollbackError) {
        console.error('[Xray] Rollback failed:', rollbackError.message);
      }
    }

    error.backup = backupFile || null;
    throw error;
  }
};
