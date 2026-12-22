// WhatsApp messages through Meta's WhatsApp Cloud API. Settings in .env:
//   WHATSAPP_TOKEN            permanent (system user) access token
//   WHATSAPP_PHONE_NUMBER_ID  "Phone number ID" of the business number (WhatsApp Manager -> API setup)
//   WHATSAPP_API_VERSION      Graph API version (default v27.0)
// WhatsApp only allows a business to start a chat with a template that Meta has approved, so every message names one.
// Without the settings nothing is sent (the message is noted in the server log). Never throws.
const axios = require('axios');

const configured = () => !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);

/** "+1 514-419-9696" / "5144199696" -> "15144199696" (null when it cannot be a phone number) */
const normalise = (phone) => {
  const raw = String(phone || '').trim();
  let d = raw.replace(/\D/g, '');
  if (!raw.startsWith('+') && d.length === 10) d = `1${d}`;
  return d.length >= 11 && d.length <= 15 ? d : null;
};

// template values may not contain line breaks, tabs or long runs of spaces
const clean = (v) => String(v === null || v === undefined || v === '' ? '-' : v).replace(/\s+/g, ' ').trim().slice(0, 600);

const sendTemplate = async ({ to, template, language = 'en', params = [] }) => {
  const number = normalise(to);
  if (!number) return { sent: false, reason: 'phone number not valid for WhatsApp' };
  if (!configured()) {
    console.info(`[whatsapp] not sent (WhatsApp not set up): ${template}`);
    return { sent: false, reason: 'not configured' };
  }
  try {
    const r = await axios.post(
      `https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || 'v27.0'}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        messaging_product: 'whatsapp', to: number, type: 'template',
        template: { name: template, language: { code: language }, components: [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: clean(p) })) }] },
      },
      { headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` }, timeout: 15000 });
    return { sent: true, id: r.data && r.data.messages && r.data.messages[0] && r.data.messages[0].id };
  } catch (e) {
    const m = (e.response && e.response.data && e.response.data.error && e.response.data.error.message) || e.message;
    console.error(`[whatsapp] failed: ${m}`);
    return { sent: false, reason: m };
  }
};

module.exports = { configured, normalise, sendTemplate };
