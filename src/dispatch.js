// Decides when alerts leave the panel for Telegram/email: right away, or held back during
// quiet hours, or batched into an hourly/daily digest. The panel itself always shows alerts at once.

const DEFAULTS = {
  quietHours: { enabled: false, start: '22:00', end: '07:00' },
  digest: 'off', // off | hourly | daily
  digestHour: 8, // local hour for the daily digest
  timezone: 'Asia/Jakarta',
  // Alert types sent to Telegram/email. Empty = all.
  types: [],
};

function notifySettings(store) {
  const saved = store.getSetting('notify', {});
  return { ...DEFAULTS, ...saved, quietHours: { ...DEFAULTS.quietHours, ...(saved.quietHours || {}) } };
}

/** Local wall-clock parts in a time zone: { date: 'YYYY-MM-DD', minutes: minutes since midnight, hour }. */
function localClock(ms, timezone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  const hour = Number(parts.hour);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour, minutes: hour * 60 + Number(parts.minute) };
}

const toMinutes = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** True inside the quiet window. Handles windows that cross midnight (22:00–07:00). */
function isQuiet(settings, ms) {
  const q = settings.quietHours;
  if (!q?.enabled) return false;
  const start = toMinutes(q.start);
  const end = toMinutes(q.end);
  if (start == null || end == null || start === end) return false;
  const now = localClock(ms, settings.timezone).minutes;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

function createDispatcher({ store, notifier, now = () => Date.now() }) {
  const wanted = (settings, alerts) => (settings.types?.length ? alerts.filter((a) => settings.types.includes(a.type)) : alerts);

  return {
    /** Called with freshly stored alerts. */
    async dispatch(alerts) {
      if (!notifier?.channels?.length) return { sent: 0, queued: 0 };
      const settings = notifySettings(store);
      const list = wanted(settings, alerts || []);
      if (!list.length) return { sent: 0, queued: 0 };
      if (settings.digest !== 'off' || isQuiet(settings, now())) {
        store.enqueueNotifications(list, new Date(now()).toISOString());
        return { sent: 0, queued: list.length };
      }
      await notifier.notify(list);
      return { sent: list.length, queued: 0 };
    },

    /** Called every few minutes: sends what was held back once quiet hours end or the digest is due. */
    async flush({ force = false } = {}) {
      const queued = store.queuedNotifications();
      if (!queued.length) return { sent: 0 };
      const settings = notifySettings(store);
      const t = now();
      if (!force) {
        if (isQuiet(settings, t)) return { sent: 0 };
        const last = store.getSetting('notify.lastDigestAt', null);
        if (settings.digest === 'hourly' && last && t - Date.parse(last) < 60 * 60 * 1000) return { sent: 0 };
        if (settings.digest === 'daily') {
          const clock = localClock(t, settings.timezone);
          if (clock.hour < settings.digestHour) return { sent: 0 };
          if (last && localClock(Date.parse(last), settings.timezone).date === clock.date) return { sent: 0 };
        }
      }
      await notifier.notify(queued, { digest: true });
      store.clearNotifications(queued[queued.length - 1].id);
      store.setSetting('notify.lastDigestAt', new Date(t).toISOString());
      return { sent: queued.length };
    },
  };
}

module.exports = { createDispatcher, notifySettings, isQuiet, localClock, DEFAULTS };
