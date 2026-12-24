// Holiday Packages (/holiday): public ordering with online payment, and the staff side used by /holiday/admin.html.
const crypto = require('crypto');
const moment = require('moment-timezone');
const BaseDao = require('../dao/base_dao');
const pay = require('./holiday_pay');
const mail = require('./holiday_mail');
const whatsapp = require('../../common/whatsapp');
const mailer = require('../../common/mailer');

const ORG = process.env.SHOP_ORG_ID || 'TR';
const TZ = process.env.INVOICE_TZ || 'America/Toronto';
const HOLD_MINUTES = 35;                 // an unpaid order keeps its place in the day's limit this long (payment page lasts 31)
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;
const CATEGORIES = ['soup', 'appetizer', 'curry', 'rice', 'bread', 'dessert'];

const ok = (o = {}) => ({ status: 200, code: 200, message: 'Success', ...o });
const fail = (status, message, extra = {}) => ({ status, code: status * 10, message, ...extra });
const money = (n) => Math.round(Number((Number(n) * 100).toPrecision(12))) / 100; // exact half cents round up; same rule in holiday/assets/site.js
const str = (v, max) => String(v === null || v === undefined ? '' : v).trim().slice(0, max);
const pick = (lang) => (en, fr) => (lang === 'fr' ? fr : en); // message in the customer's language
const isDay = (d) => DATE.test(d || '') && moment(d, 'YYYY-MM-DD', true).isValid();
const days = (csv) => String(csv || '').split(/[\s,;]+/).filter((d) => DATE.test(d));
const at = (d, t) => moment.tz(`${d} ${t}`, 'YYYY-MM-DD HH:mm', TZ);
const D = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d') AS ${c}`;
const ORDER_COLS = `order_id, org_id, order_no, token, status, pay_status, pay_mode, pay_ref, pay_intent, card_brand, card_last4, receipt_url, full_name, phone, email, whatsapp_ok,
  ${D('event_date')}, event_time, ${D('pickup_date')}, pickup_time, lang, requests, staff_note, items, addons, regular_amount, discount_pct, subtotal,
  gst_amount, qst_amount, total, mail_status, staff_mail_status, wa_status, created_date, paid_date, updated_by, updated_date`;

/** What the customer pays for one package: its holiday price, else the regular price less the general discount. Same rule in holiday/assets/site.js */
const offerOf = (p, diet) => (diet === 'V' ? p.offer_veg : p.offer_nonveg);
const unitPrice = (p, diet, s) => (offerOf(p, diet) !== null ? offerOf(p, diet) : money((diet === 'V' ? p.price_veg : p.price_nonveg) * (1 - s.discount_pct / 100)));
const orNull = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

class HolidayModule extends BaseDao {
  async _with(fn) {
    const conn = await this.getWriteConnection();
    try { return await fn(conn); } finally { await this.releaseWriteConnection(conn); }
  }

  async _settings(conn, org) {
    const [s] = await conn.query(`SELECT *, DATE_FORMAT(first_pickup, '%Y-%m-%d') AS first_day, DATE_FORMAT(last_pickup, '%Y-%m-%d') AS last_day FROM hol_settings WHERE org_id = ?`, [org]);
    if (!s) throw new Error('Holiday packages are not set up: run node migrations/run.js');
    const { first_day, last_day, menu_version, updated_by, updated_date, org_id, ...rest } = s;
    ['discount_pct', 'gst_rate', 'qst_rate'].forEach((k) => { rest[k] = Number(rest[k]); });
    return { ...rest, first_pickup: first_day, last_pickup: last_day };
  }

  async _packages(conn, org, all) {
    const rows = await conn.query(`SELECT * FROM hol_package WHERE org_id = ? ${all ? '' : "AND status = 'A'"} ORDER BY sort_order, package_id`, [org]);
    return rows.map((p) => ({ package_id: p.package_id, name: p.name, name_fr: p.name_fr || p.name, tagline: p.tagline, price_veg: Number(p.price_veg), price_nonveg: Number(p.price_nonveg), offer_veg: orNull(p.offer_veg), offer_nonveg: orNull(p.offer_nonveg),
      serves: p.serves, quantities: p.quantities, quantities_fr: p.quantities_fr || p.quantities, included: p.included, included_fr: p.included_fr || p.included, max_costly_veg: p.max_costly_veg, max_costly_nonveg: p.max_costly_nonveg, menu: JSON.parse(p.menu), status: p.status, sort_order: p.sort_order }));
  }
  _dishes(conn, org) { return conn.query(`SELECT dish_id, dish_name, COALESCE(NULLIF(dish_name_fr, ''), dish_name) AS dish_name_fr, category, diet, costly, status FROM hol_dish WHERE org_id = ? ORDER BY sort_order, dish_name`, [org]); }
  async _addons(conn, org, all) {
    const rows = await conn.query(`SELECT addon_id, addon_name, COALESCE(NULLIF(addon_name_fr, ''), addon_name) AS addon_name_fr, category, size, COALESCE(NULLIF(size_fr, ''), size) AS size_fr, price, diet, status, sort_order
      FROM hol_addon WHERE org_id = ? ${all ? '' : "AND status = 'A' AND price > 0"} ORDER BY sort_order, addon_id`, [org]);
    return rows.map((a) => ({ ...a, price: Number(a.price) }));
  }

  /** Orders already taken per pickup date (paid, plus the ones on the payment page right now) */
  async _taken(conn, org) {
    const rows = await conn.query(`SELECT ${D('pickup_date')}, COUNT(*) AS n FROM hol_order WHERE org_id = ? AND (status IN ('C','K','D') OR (status = 'P' AND created_date > ?)) GROUP BY hol_order.pickup_date`,
      [org, moment().subtract(HOLD_MINUTES, 'minutes').toDate()]);
    return Object.fromEntries(rows.map((r) => [r.pickup_date, Number(r.n)]));
  }
  async _fullDays(conn, org, s) {
    if (!s.max_orders_per_day) return [];
    return Object.entries(await this._taken(conn, org)).filter(([, n]) => n >= s.max_orders_per_day).map(([d]) => d);
  }

  // ---- public ----------------------------------------------------------------------------------------------------
  info() {
    return this._with(async (conn) => {
      const s = await this._settings(conn, ORG);
      const { notify_email, max_orders_per_day, ...pub } = s;
      return ok({ settings: { ...pub, closed_dates: days(s.closed_dates), full_dates: await this._fullDays(conn, ORG, s) },
        packages: await this._packages(conn, ORG), dishes: await this._dishes(conn, ORG), addons: await this._addons(conn, ORG), payment_mode: pay.mode(), page_url: mail.pageUrl(), timezone: TZ, now: moment().tz(TZ).format('YYYY-MM-DDTHH:mm') });
    });
  }

  /** null when the dates are fine, else the message for the customer */
  _dateProblem(s, b, full, t) {
    const lang = t('en', 'fr');
    if (!isDay(b.event_date) || !TIME.test(b.event_time || '')) return t('Choose the date and time of your party.', 'Choisissez la date et l’heure de votre fête.');
    if (!isDay(b.pickup_date) || !TIME.test(b.pickup_time || '')) return t('Choose a pickup date and time.', 'Choisissez la date et l’heure du ramassage.');
    const earliest = moment().add(s.notice_hours, 'hours');
    const event = at(b.event_date, b.event_time); const pickup = at(b.pickup_date, b.pickup_time);
    if (event.isBefore(earliest) || pickup.isBefore(earliest)) {
      const e = earliest.tz(TZ); const when = [mail.day(e.format('YYYY-MM-DD'), lang), mail.clock(e.format('HH:mm'), lang)];
      return t(`Holiday packages must be booked and paid at least ${s.notice_hours} hours in advance. The earliest time is ${when[0]} at ${when[1]}.`,
        `Les forfaits des Fêtes doivent être réservés et payés au moins ${s.notice_hours} heures à l’avance. Le premier moment possible est le ${when[0]} à ${when[1]}.`);
    }
    if (pickup.isAfter(event)) return t('The pickup has to be before your party starts.', 'Le ramassage doit avoir lieu avant le début de votre fête.');
    if (b.pickup_date < s.first_pickup || b.pickup_date > s.last_pickup) return t(`Holiday packages can be picked up from ${mail.day(s.first_pickup, 'en')} to ${mail.day(s.last_pickup, 'en')}.`, `Les forfaits des Fêtes peuvent être ramassés du ${mail.day(s.first_pickup, 'fr')} au ${mail.day(s.last_pickup, 'fr')}.`);
    if (days(s.closed_dates).includes(b.pickup_date)) return t('We are closed for pickup on that date. Please choose another one.', 'Le ramassage n’est pas offert à cette date. Veuillez en choisir une autre.');
    if (full.includes(b.pickup_date)) return t('That pickup date is fully booked. Please choose another one.', 'Cette date de ramassage est complète. Veuillez en choisir une autre.');
    const mins = (x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3));
    if (b.pickup_time < s.day_start || b.pickup_time > s.day_end || (mins(b.pickup_time) - mins(s.day_start)) % s.slot_minutes) return t(`Choose a pickup time between ${mail.clock(s.day_start, 'en')} and ${mail.clock(s.day_end, 'en')}.`, `Choisissez une heure de ramassage entre ${mail.clock(s.day_start, 'fr')} et ${mail.clock(s.day_end, 'fr')}.`);
    return null;
  }

  /** Checks every selection rule and returns the priced lines, or { error } */
  _lines(reqLines, packages, dishes, s, t) {
    if (!Array.isArray(reqLines) || !reqLines.length) return { error: t('Add a package to your order first.', 'Ajoutez d’abord un forfait à votre commande.') };
    if (reqLines.length > 10) return { error: t('For more than 10 packages, please call us.', 'Pour plus de 10 forfaits, veuillez nous appeler.') };
    const dish = Object.fromEntries(dishes.map((d) => [d.dish_id, d]));
    const lines = [];
    for (const l of reqLines) {
      const p = packages.find((x) => x.package_id === (l && l.package_id));
      if (!p || !['V', 'N'].includes(l.diet)) return { error: t('One of the packages is no longer available. Please remove it and choose again.', 'Un des forfaits n’est plus offert. Veuillez le retirer et choisir de nouveau.') };
      const pname = t(p.name, p.name_fr);
      const qty = Number(l.qty);
      if (!Number.isInteger(qty) || qty < 1 || qty > 10) return { error: t('Choose a quantity from 1 to 10.', 'Choisissez une quantité de 1 à 10.') };
      const picks = []; const cap = l.diet === 'V' ? p.max_costly_veg : p.max_costly_nonveg;
      for (const g of p.menu[l.diet]) {
        const label = t(g.label, g.label_fr || g.label).toLowerCase();
        const sent = (l.picks && l.picks[g.key]) || [];
        let ids; let pieces = null;
        const box = g.mode === 'box';
        if (box || g.mode === 'qty') { // { dish_id: number }; qty: up to the number included, box: exactly that number
          const m = Object.entries(Array.isArray(sent) ? {} : sent).map(([id, n]) => [id, Number(n)]).filter(([, n]) => n !== 0);
          if (m.some(([, n]) => !Number.isInteger(n) || n < 0)) return { error: t(`${pname}: check the quantities in ${label}.`, `${pname} : vérifiez les quantités dans ${label}.`) };
          const total = m.reduce((x, [, n]) => x + n, 0);
          if (box && total !== g.choose) return { error: t(`${pname}: choose ${g.choose} from ${label}.`, `${pname} : faites ${g.choose} choix dans ${label}.`) };
          if (!total) return { error: t(`${pname}: choose from ${label}.`, `${pname} : faites votre choix dans ${label}.`) };
          if (total > g.choose) return { error: t(`${pname}: ${label} includes ${g.choose} picks, you chose ${total}.`, `${pname} : ${label} comprend ${g.choose} choix, vous en avez fait ${total}.`) };
          ids = m.map(([id]) => id); pieces = m.map(([, n]) => n);
        } else ids = (Array.isArray(sent) ? sent : []).map(String);
        if (!pieces && (ids.length !== g.choose || new Set(ids).size !== ids.length)) return { error: t(`${pname}: choose ${g.choose} from ${label}.`, `${pname} : faites ${g.choose} choix dans ${label}.`) };
        for (const id of ids) {
          if (!g.dishes.includes(id) || !dish[id]) return { error: t(`${pname}: one of the dishes is not part of this package. Please choose again.`, `${pname} : un des plats ne fait pas partie de ce forfait. Veuillez choisir de nouveau.`) };
          if (dish[id].status !== 'A') return { error: t(`${dish[id].dish_name} has just sold out. Please choose another dish in ${pname}.`, `${dish[id].dish_name_fr} vient d’être épuisé. Veuillez choisir un autre plat dans ${pname}.`) };
        }
        // costly dishes: the limit is for each course, and every portion or piece counts
        const costly = ids.reduce((x, id, i) => x + (dish[id].costly === 'Y' ? (pieces ? pieces[i] : 1) : 0), 0);
        if (cap !== null && cap !== undefined && costly > cap) return { error: t(`${pname}: you can choose up to ${cap} premium dish${cap === 1 ? '' : 'es'} in ${label}, you have ${costly}.`, `${pname} : vous pouvez choisir jusqu’à ${cap} plat${cap > 1 ? 's' : ''} premium dans ${label}, vous en avez ${costly}.`) };
        const named = (k) => ids.map((id, i) => (pieces && !(box && pieces[i] === 1) ? `${pieces[i]} × ${dish[id][k]}` : dish[id][k]));
        picks.push({ key: g.key, label: g.label, label_fr: g.label_fr || g.label, dishes: named('dish_name'), dishes_fr: named('dish_name_fr'), ...(pieces ? { pieces: ids.map((id, i) => [dish[id].dish_name, pieces[i]]) } : {}) });
      }
      const regular = l.diet === 'V' ? p.price_veg : p.price_nonveg;
      lines.push({ package_id: p.package_id, name: p.name, name_fr: p.name_fr, serves: p.serves, diet: l.diet, qty, regular_price: regular, unit_price: unitPrice(p, l.diet, s), own_offer: offerOf(p, l.diet) !== null, picks,
        included: p.included, included_fr: p.included_fr, quantities: p.quantities });
    }
    return { lines };
  }

  /** Top-ups { addon_id: qty } -> priced list, or { error } */
  _topups(sent, list, t) {
    const out = [];
    for (const [id, n] of Object.entries(sent && typeof sent === 'object' ? sent : {})) {
      const qty = Number(n); if (qty === 0) continue;
      if (!Number.isInteger(qty) || qty < 1 || qty > 100) return { error: t('Choose up to 100 of each top-up.', 'Choisissez au plus 100 de chaque supplément.') };
      const a = list.find((x) => String(x.addon_id) === id);
      if (!a) return { error: t('One of the top-ups is no longer available. Please check your order.', 'Un des suppléments n’est plus offert. Veuillez vérifier votre commande.') };
      out.push({ addon_id: a.addon_id, name: a.addon_name, name_fr: a.addon_name_fr, size: a.size, size_fr: a.size_fr, diet: a.diet, qty, price: a.price });
    }
    return { addons: out };
  }

  /** The holiday offer is for packages only; top-ups are added at their own price */
  _price(lines, s, addons) {
    const extra = addons.reduce((x, a) => x + a.price * a.qty, 0);
    const regular_amount = money(lines.reduce((x, l) => x + l.regular_price * l.qty, 0) + extra);
    const subtotal = money(lines.reduce((x, l) => x + l.unit_price * l.qty, 0) + extra);
    const gst_amount = s.taxable === 'Y' ? money(subtotal * s.gst_rate / 100) : 0;
    const qst_amount = s.taxable === 'Y' ? money(subtotal * s.qst_rate / 100) : 0;
    return { regular_amount, discount_pct: lines.some((l) => l.own_offer) ? 0 : s.discount_pct, subtotal, gst_amount, qst_amount, total: money(subtotal + gst_amount + qst_amount) };
  }

  /** Saves the order as "awaiting payment" and returns the address of the payment page */
  placeOrder(b, base) {
    const lang = b.lang === 'fr' ? 'fr' : 'en'; const t = pick(lang);
    const mode = pay.mode();
    if (mode === 'off') return fail(503, t('Online payment is not open yet. Please call us to order.', 'Le paiement en ligne n’est pas encore ouvert. Veuillez nous appeler pour commander.'));
    const c = { full_name: str(b.full_name, 150), phone: str(b.phone, 30), email: str(b.email, 150).toLowerCase() };
    if (c.full_name.length < 2) return fail(400, t('Enter your full name.', 'Entrez votre nom complet.'), { field: 'full_name' });
    if (!whatsapp.normalise(c.phone)) return fail(400, t('Enter a phone number with area code.', 'Entrez un numéro de téléphone avec l’indicatif régional.'), { field: 'phone' });
    if (!EMAIL.test(c.email)) return fail(400, t('Enter a valid e-mail address.', 'Entrez une adresse courriel valide.'), { field: 'email' });
    return this._with(async (conn) => {
      const s = await this._settings(conn, ORG);
      if (s.ordering_open !== 'Y') return fail(403, t('Holiday ordering is closed right now.', 'Les commandes des Fêtes sont fermées en ce moment.'));
      const r = this._lines(b.lines, await this._packages(conn, ORG), await this._dishes(conn, ORG), s, t);
      if (r.error) return fail(400, r.error, { reload: true });
      const top = this._topups(b.addons, await this._addons(conn, ORG), t);
      if (top.error) return fail(400, top.error, { reload: true });
      const price = this._price(r.lines, s, top.addons);
      if (Math.abs(price.total - Number(b.expected_total)) > 0.005 || !Number.isFinite(Number(b.expected_total))) return fail(409, t(`Prices have been updated. Your new total is ${mail.cad(price.total, 'en')}. Please check your order and pay again.`, `Les prix ont été mis à jour. Votre nouveau total est de ${mail.cad(price.total, 'fr')}. Veuillez vérifier votre commande et payer de nouveau.`), { reload: true });

      // one at a time from here, so two customers cannot both take a day's last place
      const [lock] = await conn.query(`SELECT GET_LOCK('hol_order', 10) AS ok`);
      if (!Number(lock.ok)) return fail(503, t('We are busy taking orders. Please press Pay again.', 'Nous recevons beaucoup de commandes. Veuillez appuyer de nouveau sur Payer.'));
      let o;
      try {
        const problem = this._dateProblem(s, b, await this._fullDays(conn, ORG, s), t);
        if (problem) return fail(400, problem, { field: 'dates' });
        o = {
          org_id: ORG, token: crypto.randomBytes(16).toString('hex'), status: 'P', pay_status: 'P', pay_mode: mode, lang, ...c, whatsapp_ok: b.whatsapp_ok ? 'Y' : 'N',
          event_date: b.event_date, event_time: b.event_time, pickup_date: b.pickup_date, pickup_time: b.pickup_time, requests: str(b.requests, 2000) || null, items: JSON.stringify(r.lines), addons: JSON.stringify(top.addons), ...price, created_date: new Date(),
        };
        const ins = await conn.query(`INSERT INTO hol_order SET ?`, [o]);
        o.order_no = `HOL-${ins.insertId}`;
        await conn.query(`UPDATE hol_order SET order_no = ? WHERE order_id = ?`, [o.order_no, ins.insertId]);
      } finally {
        await conn.query(`SELECT RELEASE_LOCK('hol_order')`);
      }
      try {
        const session = mode === 'mock'
          ? { id: `mock_${crypto.randomBytes(8).toString('hex')}`, url: `${base}/test-pay.html?order=${o.order_no}&t=${o.token}&total=${price.total.toFixed(2)}&lang=${lang}` }
          : await pay.createSession(o, r.lines, top.addons, base);
        await conn.query(`UPDATE hol_order SET pay_ref = ? WHERE org_id = ? AND order_no = ?`, [session.id, ORG, o.order_no]);
        return ok({ order_no: o.order_no, url: session.url });
      } catch (err) {
        console.error(`[holiday] payment page for ${o.order_no}: ${err.message}`);
        await conn.query(`UPDATE hol_order SET status = 'E' WHERE org_id = ? AND order_no = ?`, [ORG, o.order_no]);
        return fail(502, t('The payment page could not be opened. You have not been charged. Please try again in a minute.', 'La page de paiement n’a pas pu s’ouvrir. Votre carte n’a pas été débitée. Veuillez réessayer dans une minute.'));
      }
    });
  }

  async _get(conn, where, params) {
    const [o] = await conn.query(`SELECT ${ORDER_COLS} FROM hol_order WHERE ${where} LIMIT 1`, params);
    if (!o) return null;
    ['regular_amount', 'discount_pct', 'subtotal', 'gst_amount', 'qst_amount', 'total'].forEach((k) => { o[k] = Number(o[k]); });
    o.items = JSON.parse(o.items); o.addons = JSON.parse(o.addons || '[]');
    return o;
  }

  /** Records a payment exactly once (return page, webhook and the 2-minute check can all report the same one). */
  async _markPaid(conn, o, p) {
    if (o.pay_mode !== 'mock' && (p.amount !== pay.cents(o.total) || p.order_no !== o.order_no || p.currency !== 'cad')) {
      console.error(`[holiday] payment ${p.ref} does not match order ${o.order_no}: check it in Stripe`);
      return false;
    }
    const r = await conn.query(`UPDATE hol_order SET status = 'C', pay_status = 'S', pay_intent = ?, card_brand = ?, card_last4 = ?, receipt_url = ?, paid_date = ? WHERE order_id = ? AND pay_status = 'P'`,
      [p.intent || null, p.brand || null, p.last4 || null, p.receipt_url || null, new Date(), o.order_id]);
    if (r.affectedRows) this._notify(o.order_id).catch((err) => console.error(`[holiday] messages for ${o.order_no}: ${err.message}`));
    return true;
  }

  /** E-mail + WhatsApp. Runs after the customer's page is answered; results are kept on the order. */
  _notify(order_id, only) {
    return this._with(async (conn) => {
      const o = await this._get(conn, 'order_id = ?', [order_id]);
      const s = await this._settings(conn, o.org_id);
      const jobs = { mail_status: () => mail.customerMail(s, o), staff_mail_status: () => mail.staffMail(s, o), wa_status: () => mail.customerWhatsapp(s, o) };
      const v = {};
      await Promise.all(Object.keys(jobs).filter((k) => !only || only.includes(k)).map(async (k) => { v[k] = await jobs[k](); }));
      await conn.query(`UPDATE hol_order SET ? WHERE order_id = ?`, [v, order_id]);
      return v;
    });
  }

  /** Customer comes back from the payment page. Returns the query string for the confirmation view. */
  payReturn(q) {
    return this._with(async (conn) => {
      const o = await this._get(conn, 'org_id = ? AND order_no = ? AND token = ?', [ORG, str(q.order, 20), str(q.t, 40)]);
      if (!o) return '';
      if (o.pay_status === 'P') {
        if (q.cancelled) {
          // release the day's place and close the payment page, so an old tab cannot pay an order the customer has left
          if (o.pay_mode !== 'mock') {
            const p = await pay.check(o.pay_ref).catch(() => null);
            if (p && p.paid) { await this._markPaid(conn, o, p); return `?order=${o.order_no}&t=${o.token}&lang=${o.lang}`; }
            await pay.expire(o.pay_ref).catch(() => {});
          }
          await conn.query(`UPDATE hol_order SET status = 'E' WHERE order_id = ? AND pay_status = 'P'`, [o.order_id]);
          return `?payment=cancelled&lang=${o.lang}`;
        }
        if (o.pay_mode === 'mock') {
          if (pay.mode() === 'mock' && q.mock === '1') await this._markPaid(conn, o, { brand: 'test', last4: '4242' });
        } else {
          // the session comes from our own record, never from the address bar
          const p = await pay.check(o.pay_ref).catch((err) => { console.error(`[holiday] ${o.order_no}: ${err.message}`); return null; });
          if (p && p.paid) await this._markPaid(conn, o, p);
        }
      }
      return `?order=${o.order_no}&t=${o.token}&lang=${o.lang}`;
    });
  }

  orderForCustomer(order_no, token) {
    return this._with(async (conn) => {
      const o = await this._get(conn, 'org_id = ? AND order_no = ? AND token = ?', [ORG, str(order_no, 20), str(token, 40)]);
      if (!o) return fail(404, 'Order not found.');
      const { token: t, staff_note, pay_ref, pay_intent, updated_by, updated_date, org_id, order_id, mail_status, staff_mail_status, wa_status, ...pub } = o;
      return ok({ order: { ...pub, email_sent: mail_status === 'sent', whatsapp_sent: wa_status === 'sent' } });
    });
  }

  async webhook(rawBody, signature) {
    const ev = pay.webhookEvent(rawBody, signature);
    const obj = ev.data.object;
    if (!ev.type.startsWith('checkout.session.') || !obj.metadata || obj.metadata.shop !== 'thanjai-holiday') return { received: true };
    await this._with(async (conn) => {
      const o = await this._get(conn, 'pay_ref = ?', [obj.id]);
      if (!o) return;
      if (ev.type === 'checkout.session.expired') await conn.query(`UPDATE hol_order SET status = 'E' WHERE order_id = ? AND pay_status = 'P'`, [o.order_id]);
      else { const p = await pay.check(obj.id); if (p.paid) await this._markPaid(conn, o, p); }
    });
    return { received: true };
  }

  /** Every 2 minutes: asks Stripe about orders still waiting, so a paid order is found even without the webhook. */
  sweep() {
    return this._with(async (conn) => {
      const rows = await conn.query(`SELECT order_id FROM hol_order WHERE status = 'P' AND pay_status = 'P' AND created_date < ? ORDER BY order_id LIMIT 50`, [moment().subtract(2, 'minutes').toDate()]);
      for (const { order_id } of rows) {
        const o = await this._get(conn, 'order_id = ?', [order_id]);
        const old = moment(o.created_date).isBefore(moment().subtract(HOLD_MINUTES, 'minutes'));
        if (o.pay_mode === 'mock' || !o.pay_ref) { if (old) await conn.query(`UPDATE hol_order SET status = 'E' WHERE order_id = ? AND pay_status = 'P'`, [order_id]); continue; }
        try {
          const p = await pay.check(o.pay_ref);
          if (p.paid) await this._markPaid(conn, o, p);
          else if (p.expired) await conn.query(`UPDATE hol_order SET status = 'E' WHERE order_id = ? AND pay_status = 'P'`, [order_id]);
        } catch (err) { console.error(`[holiday] checking ${o.order_no}: ${err.message}`); }
      }
    });
  }
  startBackground() {
    if (this._timer) return;
    this._timer = setInterval(() => this.sweep().catch((err) => console.error(`[holiday] payment check: ${err.message}`)), 120000);
    this._timer.unref();
  }

  // ---- staff -----------------------------------------------------------------------------------------------------
  orders(org) {
    return this._with(async (conn) => {
      const s = await this._settings(conn, org);
      const rows = await conn.query(`SELECT ${ORDER_COLS} FROM hol_order WHERE org_id = ? ORDER BY hol_order.pickup_date, pickup_time, order_id`, [org]);
      return ok({ today: moment().tz(TZ).format('YYYY-MM-DD'), payment_mode: pay.mode(), email_ready: mail.ready(), whatsapp_ready: whatsapp.configured(), webhook_ready: !!process.env.HOLIDAY_STRIPE_WEBHOOK_SECRET,
        orders: rows.map(({ token, ...o }) => { const x = { ...o, items: JSON.parse(o.items), addons: JSON.parse(o.addons || '[]') }; return { ...x, whatsapp_link: whatsapp.normalise(o.phone) ? `https://wa.me/${whatsapp.normalise(o.phone)}?text=${encodeURIComponent(mail.whatsappText(s, x))}` : null }; }) });
    });
  }

  updateOrder(user, b) {
    return this._with(async (conn) => {
      const o = await this._get(conn, 'org_id = ? AND order_no = ?', [user.org_id, str(b.order_no, 20)]);
      if (!o) return fail(404, 'Order not found.');
      const v = { updated_by: user.user_id, updated_date: new Date() };
      if (b.status !== undefined && b.status !== o.status) {
        if (o.pay_status === 'P') return fail(400, 'This order is not paid, so its status cannot be changed.');
        if (!['C', 'K', 'D', 'X'].includes(b.status)) return fail(400, 'Unknown status.');
        v.status = b.status;
      }
      if (b.refunded) {
        if (o.status !== 'X' || o.pay_status !== 'S') return fail(400, 'Only a paid, cancelled order can be marked as refunded.');
        v.pay_status = 'R';
      }
      if (b.pickup_date !== undefined) {
        if (!isDay(b.pickup_date) || !TIME.test(b.pickup_time || '')) return fail(400, 'Enter a pickup date and time.');
        Object.assign(v, { pickup_date: b.pickup_date, pickup_time: b.pickup_time });
      }
      if (b.whatsapp_opened && o.pay_status === 'S') v.wa_status = `opened by ${user.user_name || user.user_id}, ${moment().tz(TZ).format('MMM D, h:mm A')}`.slice(0, 190);
      if (b.staff_note !== undefined) v.staff_note = str(b.staff_note, 1000) || null;
      await conn.query(`UPDATE hol_order SET ? WHERE order_id = ?`, [v, o.order_id]);
      return ok();
    });
  }

  /** Visitors of the page (stats/app.js) next to the paid orders of the same days, Montreal dates */
  async visitors(org, q) {
    const today = moment.tz(TZ).format('YYYY-MM-DD'); const to = isDay(q.to) ? q.to : today; const from = isDay(q.from) ? q.from : moment.tz(TZ).subtract(6, 'days').format('YYYY-MM-DD');
    const { stats } = require('../../stats/app');
    const r = await stats.report('holiday', from, to);
    const paid = await this._with((conn) => conn.query("SELECT paid_date, total FROM hol_order WHERE org_id = ? AND pay_mode = 'live' AND status IN ('C','K','D') AND paid_date IS NOT NULL", [org]));
    paid.forEach((o) => { const d = moment(o.paid_date).tz(TZ).format('YYYY-MM-DD'); if (d < from || d > to) return;
      let row = r.days.find((x) => x.d === d); if (!row) { row = { d, visits: 0, visitors: 0, choose: 0, added: 0, pay: 0 }; r.days.push(row); }
      row.orders = (row.orders || 0) + 1; row.sales = money((row.sales || 0) + Number(o.total)); });
    r.days.sort((a, b) => (a.d < b.d ? 1 : -1));
    return ok({ ...r, from, to, today });
  }

  async resend(user, b) {
    const o = await this._with((conn) => this._get(conn, 'org_id = ? AND order_no = ?', [user.org_id, str(b.order_no, 20)]));
    if (!o || o.pay_status !== 'S') return fail(400, 'Only paid orders have a confirmation to send.');
    const r = await this._notify(o.order_id, [b.channel === 'whatsapp' ? 'wa_status' : 'mail_status']);
    return ok({ result: Object.values(r)[0] });
  }

  setup(org) {
    return this._with(async (conn) => ok({ settings: await this._settings(conn, org), packages: await this._packages(conn, org, true), dishes: await this._dishes(conn, org), addons: await this._addons(conn, org, true) }));
  }

  saveSettings(user, b) {
    const num = (v, lo, hi) => (v !== '' && v !== null && Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : null);
    const yn = (v) => (v === 'Y' ? 'Y' : 'N');
    const v = { ordering_open: yn(b.ordering_open), taxable: yn(b.taxable), offer_name: str(b.offer_name, 60) || null, offer_name_fr: str(b.offer_name_fr, 60) || null, pickup_address: str(b.pickup_address, 300) || null,
      discount_pct: num(b.discount_pct, 0, 90), gst_rate: num(b.gst_rate, 0, 30), qst_rate: num(b.qst_rate, 0, 30), notice_hours: num(b.notice_hours, 1, 336), max_orders_per_day: num(b.max_orders_per_day, 0, 10000), slot_minutes: num(b.slot_minutes, 15, 240),
      phone: str(b.phone, 30) || null, whatsapp_number: str(b.whatsapp_number, 30) || null, contact_email: str(b.contact_email, 150) || null, notify_email: str(b.notify_email, 300) || null };
    if (['discount_pct', 'gst_rate', 'qst_rate', 'notice_hours', 'max_orders_per_day', 'slot_minutes'].some((k) => v[k] === null)) return fail(400, 'Check the numbers: discount 0 to 90, notice at least 1 hour, time step 15 to 240 minutes.');
    if (!v.pickup_address) return fail(400, 'Enter the pickup address.');
    if (!v.notify_email) return fail(400, 'Enter the e-mail address that receives new orders.');
    if (!isDay(b.first_pickup) || !isDay(b.last_pickup) || b.first_pickup > b.last_pickup) return fail(400, 'Check the first and last pickup dates.');
    if (!TIME.test(b.day_start || '') || !TIME.test(b.day_end || '') || b.day_start >= b.day_end) return fail(400, 'Check the pickup hours.');
    const typed = String(b.closed_dates || '').split(/[\s,;]+/).filter(Boolean);
    if (typed.some((d) => !isDay(d))) return fail(400, 'Write closed dates as YYYY-MM-DD, separated by commas.');
    Object.assign(v, { first_pickup: b.first_pickup, last_pickup: b.last_pickup, day_start: b.day_start, day_end: b.day_end, closed_dates: typed.join(','), updated_by: user.user_id, updated_date: new Date() });
    return this._with(async (conn) => { await conn.query(`UPDATE hol_settings SET ? WHERE org_id = ?`, [v, user.org_id]); return ok(); });
  }

  savePackage(user, b) {
    return this._with(async (conn) => {
      const price = [b.price_veg, b.price_nonveg].map((x) => money(x));
      if (!str(b.name, 100)) return fail(400, 'Enter the package name.');
      if (price.some((p) => !(p > 0 && p < 100000))) return fail(400, 'Enter both prices.');
      const offer = [b.offer_veg, b.offer_nonveg].map((x) => (orNull(x) === null ? null : money(x)));
      if (offer.some((o, i) => o !== null && !(o > 0 && o <= price[i]))) return fail(400, 'The holiday price cannot be higher than the regular price. Leave it empty to use the general discount.');
      const known = Object.fromEntries((await this._dishes(conn, user.org_id)).map((d) => [d.dish_id, d]));
      const menu = {};
      for (const diet of ['V', 'N']) {
        menu[diet] = [];
        for (const g of (b.menu && b.menu[diet]) || []) {
          const choose = Number(g.choose); const dishes = [...new Set((g.dishes || []).map(String))];
          if (!CATEGORIES.includes(g.key) || !str(g.label, 40)) return fail(400, 'Every course needs a name.');
          if (dishes.some((d) => !known[d] || known[d].category !== g.key || (diet === 'V' && known[d].diet !== 'V'))) return fail(400, `${g.label}: a dish does not belong in this course.`);
          if (!Number.isInteger(choose) || choose < 1 || choose > 500) return fail(400, `${g.label}: customers must choose at least 1.`);
          const byNumber = ['qty', 'box'].includes(g.mode);
          if (byNumber ? !dishes.length : dishes.length < choose) return fail(400, `${diet === 'V' ? 'Vegetarian' : 'Non-Vegetarian'} ${g.label}: customers choose ${choose}, but only ${dishes.length} dishes are ticked.`);
          menu[diet].push({ key: g.key, label: str(g.label, 40), label_fr: str(g.label_fr, 40) || str(g.label, 40), choose, ...(byNumber ? { mode: g.mode } : {}), dishes });
        }
        if (!menu[diet].length || new Set(menu[diet].map((g) => g.key)).size !== menu[diet].length) return fail(400, 'Each side needs at least one course, and each course only once.');
      }
      const cap = (x) => (x === '' || x === null || x === undefined ? null : Number(x));
      const caps = [cap(b.max_costly_veg), cap(b.max_costly_nonveg)];
      if (caps.some((x) => x !== null && (!Number.isInteger(x) || x < 0 || x > 100))) return fail(400, 'Costly dishes allowed: enter a whole number, or leave it empty for no limit.');
      const v = { max_costly_veg: caps[0], max_costly_nonveg: caps[1], name: str(b.name, 100), name_fr: str(b.name_fr, 100) || null, quantities_fr: str(b.quantities_fr, 500) || null, included_fr: str(b.included_fr, 300) || null, tagline: str(b.tagline, 150) || null, serves: str(b.serves, 20), price_veg: price[0], price_nonveg: price[1], offer_veg: offer[0], offer_nonveg: offer[1], quantities: str(b.quantities, 500) || null, included: str(b.included, 300) || null,
        menu: JSON.stringify(menu), status: b.status === 'A' ? 'A' : 'I', sort_order: Number.parseInt(b.sort_order, 10) || 0, updated_by: user.user_id, updated_date: new Date() };
      const id = str(b.package_id, 20) || `P${Date.now().toString(36).toUpperCase()}`;
      await conn.query(`INSERT INTO hol_package SET ? ON DUPLICATE KEY UPDATE ?`, [{ org_id: user.org_id, package_id: id, ...v }, v]);
      return ok({ package_id: id });
    });
  }

  saveDish(user, b) {
    return this._with(async (conn) => {
      const name = str(b.dish_name, 100);
      if (!name || !CATEGORIES.includes(b.category)) return fail(400, 'Enter the dish name and course.');
      const v = { dish_name: name, dish_name_fr: str(b.dish_name_fr, 100) || null, costly: b.costly === 'Y' ? 'Y' : 'N', status: b.status === 'S' ? 'S' : 'A', updated_by: user.user_id, updated_date: new Date() };
      if (b.dish_id) { // course and veg/non-veg stay fixed, because packages already use the dish
        const r = await conn.query(`UPDATE hol_dish SET ? WHERE org_id = ? AND dish_id = ?`, [v, user.org_id, b.dish_id]);
        return r.affectedRows ? ok() : fail(404, 'Dish not found.');
      }
      const dish_id = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48)}-${Date.now().toString(36).slice(-5)}`;
      await conn.query(`INSERT INTO hol_dish SET ?`, [{ org_id: user.org_id, dish_id, category: b.category, diet: b.diet === 'N' ? 'N' : 'V', sort_order: 999, ...v }]);
      return ok({ dish_id });
    });
  }

  saveAddon(user, b) {
    const price = money(b.price);
    if (!str(b.addon_name, 100) || !str(b.size, 40)) return fail(400, 'Enter the name and the size, for example "500 g" or "1 piece".');
    if (!(price > 0 && price < 10000)) return fail(400, 'Enter the price.');
    const v = { addon_name: str(b.addon_name, 100), addon_name_fr: str(b.addon_name_fr, 100) || null, category: CATEGORIES.includes(b.category) ? b.category : 'other', size: str(b.size, 40), size_fr: str(b.size_fr, 40) || null, price, diet: b.diet === 'N' ? 'N' : 'V', status: b.status === 'A' ? 'A' : 'I',
      sort_order: Number.parseInt(b.sort_order, 10) || 0, updated_by: user.user_id, updated_date: new Date() };
    return this._with(async (conn) => {
      if (b.addon_id) await conn.query(`UPDATE hol_addon SET ? WHERE org_id = ? AND addon_id = ?`, [v, user.org_id, b.addon_id]);
      else await conn.query(`INSERT INTO hol_addon SET ?`, [{ org_id: user.org_id, ...v }]);
      return ok();
    });
  }
}
module.exports = { holidayModule: new HolidayModule() };
