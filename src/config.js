require('dotenv').config({ quiet: true });

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && value !== '' && value !== undefined ? n : fallback;
};

function loadConfig(env = process.env) {
  return {
    port: num(env.PORT, 3999),
    host: env.HOST || '127.0.0.1',
    dbPath: env.DB_PATH || 'data/promo-radar.db',
    panelPassword: env.PANEL_PASSWORD || '',
    userAgent:
      env.USER_AGENT ||
      'promo-radar/1.0 (+https://github.com/ricotriwahyu/promo-radar; personal deal watcher; respects robots.txt)',
    watcher: {
      enabled: env.WATCHER_ENABLED !== 'false',
      // Minimum gap between two requests to the same host.
      hostDelayMs: num(env.HOST_DELAY_MS, 5000),
      // Minimum gap between two runs of the same source.
      sourceIntervalHours: num(env.SOURCE_INTERVAL_HOURS, 3),
      maxDetailPages: num(env.MAX_DETAIL_PAGES, 6),
      sources: (env.SOURCES || 'kai,airasia,bca,danamon,swissbelhotel').split(',').map((s) => s.trim()).filter(Boolean),
    },
    alerts: {
      bigDiscountPct: num(env.BIG_DISCOUNT_PCT, 30),
      bigDiscountIdr: num(env.BIG_DISCOUNT_IDR, 200000),
      // Price alert when a price is at or below this percentage of the 30-day median.
      priceDropPct: num(env.PRICE_DROP_PCT, 85),
      minObservationsForLow: num(env.MIN_OBSERVATIONS_FOR_LOW, 3),
      // Reminder for saved promos this many days before they end.
      expiryReminderDays: num(env.EXPIRY_REMINDER_DAYS, 3),
    },
    provider: {
      travelpayoutsToken: env.TRAVELPAYOUTS_TOKEN || '',
      pollHours: num(env.PROVIDER_POLL_HOURS, 6),
    },
    notify: {
      telegramToken: env.TELEGRAM_BOT_TOKEN || '',
      telegramChatId: env.TELEGRAM_CHAT_ID || '',
      smtpUrl: env.SMTP_URL || '',
      emailTo: env.ALERT_EMAIL_TO || '',
      emailFrom: env.ALERT_EMAIL_FROM || 'promo-radar <promo-radar@localhost>',
    },
    publicUrl: env.PUBLIC_URL || '',
  };
}

module.exports = { loadConfig };
