'use strict';

module.exports = function ensureRenewalColumn(db) {
  const table = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='orders'"
  ).get();

  if (!table) {
    throw new Error('Orders table is missing.');
  }

  const hasColumn = () => db.prepare('PRAGMA table_info(orders)')
    .all()
    .some(column => column.name === 'renewal_client_id');

  if (hasColumn()) return false;

  try {
    db.exec(
      'ALTER TABLE orders ADD COLUMN renewal_client_id INTEGER REFERENCES clients(id)'
    );
  } catch (error) {
    if (!hasColumn()) throw error;
  }

  if (!hasColumn()) {
    throw new Error('renewal_client_id migration failed.');
  }

  return true;
};
