// Optional outbound notifications. Each channel is used only when its settings are in .env.

function createNotifier(cfg, { fetchImpl = fetch, log = console.log } = {}) {
  const channels = [];

  if (cfg.notify.telegramToken && cfg.notify.telegramChatId) {
    channels.push({
      name: 'telegram',
      async send(alerts, { digest }) {
        const head = digest ? `promo-radar · ringkasan ${alerts.length} alert` : 'promo-radar';
        const text = alerts.map((a) => `• ${a.title}${a.body ? `\n  ${a.body}` : ''}${a.link ? `\n  ${a.link}` : ''}`).join('\n\n');
        const res = await fetchImpl(`https://api.telegram.org/bot${cfg.notify.telegramToken}/sendMessage`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ chat_id: cfg.notify.telegramChatId, text: `${head}\n\n${text}`.slice(0, 4000), disable_web_page_preview: true }),
        });
        if (!res.ok) throw new Error(`Telegram answered ${res.status}`);
      },
    });
  }

  if (cfg.notify.smtpUrl && cfg.notify.emailTo) {
    let transport;
    channels.push({
      name: 'email',
      async send(alerts, { digest }) {
        transport ||= require('nodemailer').createTransport(cfg.notify.smtpUrl);
        await transport.sendMail({
          from: cfg.notify.emailFrom,
          to: cfg.notify.emailTo,
          subject: digest
            ? `promo-radar digest: ${alerts.length} alert${alerts.length > 1 ? 's' : ''}`
            : `promo-radar: ${alerts.length} alert${alerts.length > 1 ? 's' : ''} — ${alerts[0].title}`,
          text: alerts.map((a) => `${a.title}\n${a.body || ''}\n${a.link || ''}`).join('\n\n'),
        });
      },
    });
  }

  return {
    channels: channels.map((c) => c.name),
    async notify(alerts, { digest = false } = {}) {
      if (!alerts.length) return;
      for (const c of channels) {
        try {
          await c.send(alerts, { digest });
        } catch (error) {
          log(`[notify] ${c.name} failed: ${error.message}`);
        }
      }
    },
  };
}

module.exports = { createNotifier };
