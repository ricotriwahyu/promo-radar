// CSV/JSON export of everything the panel stores.

const COLUMNS = {
  promos: ['id', 'source', 'kind', 'title', 'code', 'discountPct', 'discountAmountIdr', 'discountText', 'minSpendIdr', 'paymentMethods', 'validFrom', 'validUntil', 'saved', 'link', 'firstSeen', 'lastSeen', 'description', 'terms'],
  prices: ['observedAt', 'origin', 'destination', 'departDate', 'returnDate', 'airline', 'priceIdr', 'site', 'kind', 'url'],
  alerts: ['id', 'createdAt', 'type', 'title', 'body', 'link', 'read'],
  watchlist: ['origin', 'destination', 'targetPriceIdr', 'departFrom', 'departTo', 'createdAt'],
};

/**
 * One CSV cell. Cells that a spreadsheet would run as a formula (=, +, -, @, tab, CR) get a leading
 * apostrophe, because promo text comes from third-party pages.
 */
function cell(value) {
  if (value == null) return '';
  let s = Array.isArray(value) ? value.join('; ') : String(value);
  if (/^[=+\-@\t\r]/.test(s) && typeof value !== 'number') s = `'${s}`;
  return /[",\r\n;]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows, columns) {
  const lines = [columns.join(',')];
  for (const r of rows) lines.push(columns.map((c) => cell(r[c])).join(','));
  // BOM so Excel opens UTF-8 (rupiah text, em dashes) correctly.
  return '﻿' + lines.join('\r\n') + '\r\n';
}

function dataset(store, name) {
  switch (name) {
    case 'promos':
      return store.listPromos({ activeOnly: false, limit: 1000 });
    case 'prices':
      return store.allPrices();
    case 'alerts':
      return store.listAlerts({ limit: 5000 });
    case 'watchlist':
      return store.listWatched();
    default:
      return null;
  }
}

module.exports = { COLUMNS, cell, toCsv, dataset };
