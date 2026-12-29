// Weekly Meals e-mails. Same SMTP set-up as table reservations (common/mailer.js, SMTP_* / MAIL_FROM in .env);
// without SMTP_HOST each message is only written to the server log. Sending never throws and never blocks an order.
//
//   welcome          new account                          -> customer
//   order_confirmed  week paid (checkout, cutoff, manual)  -> customer (bill with discount lines); first order -> restaurant too
//   payment_failed   card declined at cutoff              -> customer (link to update the card)
//   cancelled        customer cancelled the plan          -> customer + restaurant
//
// Restaurant copies go to Shop setup → Settings "Support e-mail", else the reservations notification e-mail.
const moment = require('moment-timezone');
const BaseDao = require('../dao/base_dao');
const mailer = require('../../common/mailer');

const appUrl = () => (process.env.PUBLIC_APP_URL || 'https://pm.thanjaicaterers.com/v1').replace(/\/$/, '');
const e = mailer.escapeHtml;
const cad = (n) => `$${Number(n || 0).toFixed(2)}`;
const ymd = (d) => (d ? (typeof d === 'string' ? d.slice(0, 10) : moment.utc(d).format('YYYY-MM-DD')) : null);
const niceDate = (d) => moment(ymd(d), 'YYYY-MM-DD').format('dddd D MMMM YYYY');
const title = (s) => String(s || '').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

const page = (shop, heading, intro, body, link) => `<!doctype html><html><body style="margin:0;background:#fffaf3;font-family:Arial,Helvetica,sans-serif;color:#2a2a2a">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
 <div style="background:#7a1f12;border-radius:14px 14px 0 0;padding:20px 24px;color:#fff">
  <div style="font-size:12px;letter-spacing:3px;color:#fcb12a;font-weight:bold">${e((shop.name || 'Weekly Meals').toUpperCase())}</div>
  <div style="font-size:22px;margin-top:6px;font-family:Georgia,serif">${e(heading)}</div>
 </div>
 <div style="background:#fff;border:1px solid #eee;border-top:4px solid #ff8a00;border-radius:0 0 14px 14px;padding:22px 24px">
  <p style="margin:0 0 16px">${intro}</p>
  ${body || ''}
  ${link ? `<p style="margin:22px 0 6px"><a href="${e(link.href)}" style="background:#ff8a00;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold;display:inline-block">${e(link.text)}</a></p>` : ''}
  <hr style="border:none;border-top:1px solid #eee;margin:20px 0">
  <p style="font-size:13px;color:#777;margin:0">${e(shop.name || 'Weekly Meals')}${shop.phone ? ` · ${e(shop.phone)}` : ''}${shop.email ? ` · ${e(shop.email)}` : ''}</p>
 </div>
</div></body></html>`;

const row = (k, v, style = '') => `<tr><td style="padding:4px 16px 4px 0;${style}">${k}</td><td style="padding:4px 0;text-align:right;white-space:nowrap;${style}">${v}</td></tr>`;

/** Meals list + bill with each discount on its own line (same lines as the website). */
const billHtml = (o, items) => {
  const regular = Math.max(Number(o.regular_amount ?? o.subtotal), Number(o.subtotal));
  const planOff = Math.round((regular - Number(o.subtotal)) * 100) / 100;
  const promo = Number(o.promo_discount || 0);
  const green = 'color:#2e7d32';
  return `<table style="border-collapse:collapse;font-size:15px;width:100%;margin-bottom:12px">
   ${items.map((i) => row(`${e(title(i.name))} <span style="color:#777">× ${i.qty}${i.added_via === 'TOPUP' ? ' (top-up)' : ''}</span>`, i.added_via === 'TOPUP' ? cad(Number(i.qty) * Number(i.unit_price || 0)) : '')).join('')}
  </table>
  <table style="border-collapse:collapse;font-size:15px;width:100%">
   ${row('Meals at regular price', cad(regular))}
   ${planOff > 0 ? row('Plan discount', `− ${cad(planOff)}`, green) : ''}
   ${promo > 0 ? row(`Discount code ${e(o.promo_code || '')}`, `− ${cad(promo)}`, green) : ''}
   ${planOff > 0 || promo > 0 ? row('Meals after discounts', cad(Number(o.subtotal) - promo)) : ''}
   ${Number(o.topup_amount || 0) > 0 ? row('Top-ups', cad(o.topup_amount)) : ''}
   ${row('Delivery', Number(o.delivery_fee) ? cad(o.delivery_fee) : 'Free')}
   ${Number(o.gst_amount) ? row('GST', cad(o.gst_amount)) : ''}
   ${Number(o.qst_amount) ? row('QST', cad(o.qst_amount)) : ''}
   ${row('<b>Total</b>', `<b>${cad(o.total)}</b>`, 'border-top:1px solid #ddd')}
   ${planOff + promo > 0 ? row('', `<b>You save ${cad(planOff + promo)}</b>`, green) : ''}
  </table>`;
};

class SubMail extends BaseDao {
  async _ctx(conn, org_id) {
    const [s] = await conn.query(`SELECT shop_name, support_email, support_phone FROM sub_settings WHERE org_id = ?`, [org_id]);
    const [r] = await conn.query(`SELECT notify_email FROM res_settings WHERE org_id = ?`, [org_id]).catch(() => [[]]);
    return {
      name: (s && s.shop_name) || 'Weekly Meals', phone: s && s.support_phone, email: s && s.support_email,
      staff: (s && s.support_email) || (r && r.notify_email) || process.env.SMTP_USER || null,
    };
  }

  async _run(org_id, fn) {
    let conn;
    try {
      conn = await this.getReadConnection();
      return await fn(conn, await this._ctx(conn, org_id));
    } catch (err) {
      console.error(`[shop-mail] ${err.message}`);
      return null;
    } finally {
      if (conn) await this.releaseReadConnection(conn);
    }
  }

  welcome(org_id, c) {
    return this._run(org_id, (conn, shop) => mailer.send({
      to: c.email, replyTo: shop.email || undefined,
      subject: `Welcome to ${shop.name}`,
      html: page(shop, 'Welcome!', `Hello ${e(c.full_name)}, your account is ready. Choose your plan and this week's meals - we cook them fresh and deliver to your door.`,
        '', { href: `${appUrl()}/meals/account`, text: 'Go to my account' }),
    }));
  }

  /** Week paid. Restaurant gets a copy for a customer's first paid order (new subscriber). */
  orderConfirmed(org_id, order_id) {
    return this._run(org_id, async (conn, shop) => {
      const [o] = await conn.query(`SELECT o.*, c.email, c.full_name, p.plan_name FROM sub_order o JOIN sub_customer c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
                                     LEFT JOIN sub_plan p ON p.org_id = o.org_id AND p.plan_id = o.plan_id WHERE o.org_id = ? AND o.order_id = ?`, [org_id, order_id]);
      if (!o) return null;
      // oi.* carries added_via / unit_price once migration 020 has run (top-up lines are marked)
      const items = await conn.query(`SELECT oi.*, (SELECT MAX(p.product_name) FROM product_master p WHERE p.org_id = oi.org_id AND p.product_id = oi.product_id) AS name
                                        FROM sub_order_item oi WHERE oi.org_id = ? AND oi.order_id = ? ORDER BY name`, [org_id, order_id]);
      const when = niceDate(o.delivery_date);
      const body = `<p style="margin:0 0 12px"><b>${e(o.plan_name || '')}</b> · Order ${e(o.order_id)} · delivery ${e(when)}</p>${billHtml(o, items)}
        <p style="font-size:13px;color:#666;margin-top:14px">Delivering to ${e(o.ship_name)}, ${e(o.ship_address)} ${e(o.ship_postal)}.</p>`;
      const out = {};
      out.customer = await mailer.send({
        to: o.email, replyTo: shop.email || undefined,
        subject: `Order confirmed - ${moment(ymd(o.delivery_date)).format('ddd D MMM')} - ${shop.name}`,
        html: page(shop, 'Your meals are confirmed', `Hello ${e(o.full_name)}, thank you - your payment of <b>${cad(o.total)}</b> is received.`, body,
          { href: `${appUrl()}/meals/account?tab=orders`, text: 'View my orders' }),
      });
      const [prev] = await conn.query(`SELECT COUNT(*) AS n FROM sub_order WHERE org_id = ? AND customer_id = ? AND status IN ('C','K','D') AND order_id <> ?`, [org_id, o.customer_id, order_id]);
      if (shop.staff && !Number(prev.n)) {
        out.restaurant = await mailer.send({
          to: shop.staff, replyTo: o.email,
          subject: `New meals subscriber - ${o.full_name} - ${o.plan_name || ''} - ${cad(o.total)}`,
          html: page(shop, 'New subscriber', `${e(o.full_name)} (${e(o.email)}, ${e(o.ship_phone || '')}) paid their first week.`, body,
            { href: `${appUrl()}/meals/admin/orders?date=${ymd(o.delivery_date)}`, text: 'Open in Meals admin' }),
        });
      }
      return out;
    });
  }

  paymentFailed(org_id, order_id, reason) {
    return this._run(org_id, async (conn, shop) => {
      const [o] = await conn.query(`SELECT o.order_id, o.delivery_date, o.total, c.email, c.full_name FROM sub_order o JOIN sub_customer c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
                                     WHERE o.org_id = ? AND o.order_id = ?`, [org_id, order_id]);
      if (!o) return null;
      return mailer.send({
        to: o.email, replyTo: shop.email || undefined,
        subject: `Payment did not go through - ${moment(ymd(o.delivery_date)).format('ddd D MMM')} - ${shop.name}`,
        html: page(shop, 'We could not charge your card', `Hello ${e(o.full_name)}, the payment of <b>${cad(o.total)}</b> for your delivery on ${e(niceDate(o.delivery_date))} (order ${e(o.order_id)}) did not go through${reason ? `: ${e(reason)}` : ''}. Please update your card so we can send your meals, or contact us.`,
          '', { href: `${appUrl()}/meals/account?tab=plan`, text: 'Update my card' }),
      });
    });
  }

  cancelled(org_id, customer_id, reason) {
    return this._run(org_id, async (conn, shop) => {
      const [c] = await conn.query(`SELECT c.email, c.full_name, c.phone, p.plan_name FROM sub_customer c
        LEFT JOIN sub_subscription s ON s.org_id = c.org_id AND s.customer_id = c.customer_id
        LEFT JOIN sub_plan p ON p.org_id = s.org_id AND p.plan_id = s.plan_id
        WHERE c.org_id = ? AND c.customer_id = ? ORDER BY s.updated_date DESC LIMIT 1`, [org_id, customer_id]);
      if (!c) return null;
      const out = {};
      out.customer = await mailer.send({
        to: c.email, replyTo: shop.email || undefined, subject: `Your plan is cancelled - ${shop.name}`,
        html: page(shop, 'Your plan is cancelled', `Hello ${e(c.full_name)}, your ${e(c.plan_name || 'meal plan')} is cancelled. Deliveries already paid will still arrive. You can start again any time.`,
          '', { href: `${appUrl()}/meals`, text: 'See this week\'s menu' }),
      });
      if (shop.staff) {
        out.restaurant = await mailer.send({
          to: shop.staff, replyTo: c.email, subject: `Plan cancelled - ${c.full_name} - ${c.plan_name || ''}`,
          html: page(shop, 'Plan cancelled by the customer', `${e(c.full_name)} (${e(c.email)}, ${e(c.phone || '')}) cancelled ${e(c.plan_name || 'their plan')}${reason ? `. Reason: ${e(reason)}` : ''}.`,
            '', { href: `${appUrl()}/meals/admin/customers`, text: 'Open Subscribers' }),
        });
      }
      return out;
    });
  }
}

module.exports = { subMail: new SubMail() };
