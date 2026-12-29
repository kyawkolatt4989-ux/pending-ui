function localDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function validExpiryDate(value) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));

  return date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d;
}

function disableReason(client) {
  const limit = Number(client.traffic_limit || 0);
  const used = Number(client.upload_bytes || 0) +
    Number(client.download_bytes || 0);

  if (limit > 0 && used >= limit * 1024 * 1024 * 1024) {
    return 'traffic_limit';
  }

  if (client.expiry_date &&
      localDateString() > client.expiry_date) {
    return 'expired';
  }

  return null;
}

module.exports = {
  localDateString,
  validExpiryDate,
  disableReason
};
