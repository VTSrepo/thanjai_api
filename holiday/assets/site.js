(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const T = window.HOLIDAY_TEXT; const LANG = 'thanjai-holiday-lang'; // texts: i18n.js
  // language: ?lang= in the address, else the visitor's last choice, else the browser's language
  let lang = new URLSearchParams(window.location.search).get('lang');
  if (!T[lang]) { try { lang = localStorage.getItem(LANG); } catch (e) { lang = null; } }
  if (!T[lang]) lang = /^fr/i.test(navigator.language || '') ? 'fr' : 'en';
  let t = T[lang];
  const nm = (x, k) => (lang === 'fr' && x[`${k}_fr`]) || x[k]; // French name when there is one
  const num = (n) => (lang === 'fr' ? String(n).replace('.', ',') : String(n));
  const cad = (n) => (lang === 'fr' ? `${Number(n).toFixed(2).replace('.', ',')}\u00a0$` : `$${Number(n).toFixed(2)}`);
  const cents = (n) => Math.round(Number((Number(n) * 100).toPrecision(12))) / 100; // same rule as the server
  const dietName = (d) => t[d];
  const pad = (n) => String(n).padStart(2, '0');
  // dates are plain Montreal calendar dates, so they are handled in UTC to stay clear of the visitor's own time zone
  const D = (s) => new Date(`${s}:00Z`.replace(/^(\d{4}-\d\d-\d\d):00Z$/, '$1T00:00:00Z'));
  const iso = (d) => d.toISOString().slice(0, 16);
  const day = (s, o) => D(s.slice(0, 10)).toLocaleDateString(`${lang}-CA`, { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', ...o });
  const clock = (v) => { const [h, m] = v.split(':').map(Number); return lang === 'fr' ? `${h}\u00a0h${m ? `\u00a0${pad(m)}` : ''}` : `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`; };
  const mins = (v) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
  const hm = (n) => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;
  const KEY = 'thanjai-holiday';
  const FIELDS = ['event_date', 'event_time', 'pickup_date', 'pickup_time', 'full_name', 'phone', 'email', 'requests'];

  const API = document.querySelector('meta[name=holiday-api]').content;
  let info; let dish = {}; let S; let loadedAt;
  const st = { diet: 'V', pkg: null, picks: {}, lines: [], editing: -1, sameDay: true };

  const api = async (url, body) => {
    let r;
    try { r = await fetch(API + url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); } catch (e) { throw new Error(t.offline); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.message || t.wrong), j);
    return j;
  };
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify({ diet: st.diet, pkg: st.pkg, picks: st.picks, lines: st.lines, editing: st.editing, sameDay: st.sameDay, wa: $('whatsapp_ok').checked, f: Object.fromEntries(FIELDS.map((k) => [k, $(k).value])) })); } catch (e) { /* private mode */ } };
  const say = (x) => { $('live').textContent = x; };
  const pkg = (id) => info.packages.find((p) => p.package_id === id);
  const regular = (p, d) => (d === 'V' ? p.price_veg : p.price_nonveg);
  const offer = (n) => cents(n * (1 - S.discount_pct / 100));
  const priceHtml = (p, d) => `${S.discount_pct ? `<s><span class="sr">${t.regular} </span>${cad(regular(p, d))}</s>` : ''}${cad(offer(regular(p, d)))}`;
  const groups = () => pkg(st.pkg).menu[st.diet];
  const missing = () => groups().filter((g) => (st.picks[g.key] || []).length < g.choose);

  // ---- packages ----
  function drawPackages() {
    document.querySelectorAll('[data-diet]').forEach((b) => { const on = b.dataset.diet === st.diet; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; });
    $('tiffins').innerHTML = info.packages.map((p, i) => { const on = p.package_id === st.pkg; return `<button type="button" class="tif" role="radio" aria-checked="${on}" data-pkg="${esc(p.package_id)}">
      <span class="pic" aria-hidden="true">${tiffin(Math.min(7, 2 + i))}</span><span class="plank"></span>
      <span class="txt"><b>${esc(nm(p, 'name'))}</b><span>${esc(t.serves(p.serves))}</span><span class="price">${priceHtml(p, st.diet)}</span></span><span class="pick">${on ? t.chosen : t.choose}</span></button>`; }).join('') || `<p class="loading">${t.noPacks}</p>`;
  }
  function choose(id, picks, scroll) {
    st.pkg = id; st.picks = {};
    // keep dishes that also exist in the new package or side; tick courses that have only one possible dish
    groups().forEach((g) => {
      const can = g.dishes.filter((d) => dish[d] && dish[d].status === 'A');
      st.picks[g.key] = can.length === g.choose ? can : ((picks || {})[g.key] || []).filter((d) => can.includes(d)).slice(0, g.choose);
    });
    drawPackages(); drawBuild(); save();
    if (scroll) { $('dishes').scrollIntoView(); $('h-build').focus({ preventScroll: true }); }
  }

  // ---- dishes ----
  function drawBuild() {
    $('dishes').hidden = !st.pkg;
    if (!st.pkg) return drawBar();
    const p = pkg(st.pkg);
    $('h-build').textContent = `${nm(p, 'name')}, ${dietName(st.diet).toLowerCase()}`;
    $('buildIntro').innerHTML = `${esc(t.serves(p.serves))}. ${p.quantities ? `<b>${t.quantity}</b> ${esc(nm(p, 'quantities'))}.` : ''}`;
    $('courses').innerHTML = groups().map((g) => `<fieldset id="c-${g.key}" data-key="${g.key}"><legend><h3>${esc(nm(g, 'label'))}</h3><span class="count"></span></legend>
      <div class="opts">${g.dishes.filter((d) => dish[d]).map((d) => `<label class="opt"><input type="${g.choose === 1 ? 'radio' : 'checkbox'}" name="d-${g.key}" value="${esc(d)}"${dish[d].status === 'A' ? '' : ' data-out'}><span>${esc(nm(dish[d], 'dish_name'))}</span>${dish[d].status === 'A' ? '' : `<em>${t.soldOut}</em>`}</label>`).join('')}</div></fieldset>`).join('')
      + (p.included ? `<p class="fixed"><b>${t.also}</b> ${esc(nm(p, 'included'))}.</p>` : '');
    syncBuild();
  }
  function syncBuild() {
    groups().forEach((g) => {
      const mine = st.picks[g.key] || []; const full = mine.length >= g.choose; const box = $(`c-${g.key}`);
      const c = box.querySelector('.count'); c.textContent = full ? t.allChosen(g.choose) : mine.length ? t.toGo(g.choose, g.choose - mine.length) : t.chooseN(g.choose); c.classList.toggle('full', full);
      box.querySelectorAll('input').forEach((i) => { i.checked = mine.includes(i.value); i.disabled = 'out' in i.dataset || (g.choose > 1 && full && !i.checked); });
    });
    const p = pkg(st.pkg);
    $('menuCard').innerHTML = `<h3>${esc(nm(p, 'name'))}</h3><p>${esc(t.servesIn(dietName(st.diet), p.serves))}</p><dl>${groups().map((g) => { const m = st.picks[g.key] || []; const left = g.choose - m.length;
      return `<div><dt>${esc(nm(g, 'label'))}</dt>${m.map((d) => `<dd>${esc(nm(dish[d], 'dish_name'))}</dd>`).join('')}${left ? `<dd class="todo">${t.still(left)}</dd>` : ''}</div>`; }).join('')}</dl>
      <p class="sum">${priceHtml(p, st.diet)}</p><button type="button" class="btn" data-act="add">${st.editing >= 0 ? t.update : t.add}</button><p class="err" id="e-build" role="alert"></p>`;
    drawBar();
  }
  function add() {
    const m = missing();
    if (m.length) {
      $('e-build').textContent = t.first(m.map((g) => nm(g, 'label').toLowerCase()).join(', '));
      $(`c-${m[0].key}`).scrollIntoView(); const f = $(`c-${m[0].key}`).querySelector('input:not(:disabled)'); if (f) f.focus({ preventScroll: true });
      return;
    }
    const line = { package_id: st.pkg, diet: st.diet, qty: st.editing >= 0 ? st.lines[st.editing].qty : 1, picks: JSON.parse(JSON.stringify(st.picks)) };
    if (st.editing >= 0) st.lines[st.editing] = line; else st.lines.push(line);
    const name = nm(pkg(st.pkg), 'name');
    st.editing = -1; st.pkg = null; st.picks = {};
    drawPackages(); drawBuild(); drawBill(); save();
    say(t.added(name)); $('order').scrollIntoView();
  }

  // ---- bill ----
  function price() {
    const reg = cents(st.lines.reduce((x, l) => x + regular(pkg(l.package_id), l.diet) * l.qty, 0));
    const sub = cents(st.lines.reduce((x, l) => x + offer(regular(pkg(l.package_id), l.diet)) * l.qty, 0));
    const tax = (x) => (S.taxable === 'Y' ? cents(sub * x / 100) : 0);
    const gst = tax(S.gst_rate); const qst = tax(S.qst_rate);
    return { reg, sub, gst, qst, total: cents(sub + gst + qst) };
  }
  function drawBill(error) {
    const n = st.lines.reduce((x, l) => x + l.qty, 0); $('cartCount').textContent = n;
    if (!n) { $('bill').innerHTML = `<p class="hint">${t.empty}</p><p style="margin-top:18px"><a class="btn line" href="#packages">${t.see}</a></p>`; return drawBar(); }
    const p = price(); const row = (a, b, c = '') => `<tr class="${c}"><td>${a}</td><td>${b}</td></tr>`;
    const off = info.payment_mode === 'off' || S.ordering_open !== 'Y';
    $('bill').innerHTML = st.lines.map((l, i) => { const k = pkg(l.package_id); return `<div class="line-item"><div class="t"><span>${esc(nm(k, 'name'))}</span><span>${cad(regular(k, l.diet) * l.qty)}</span></div>
      <p>${esc(t.servesIn(dietName(l.diet), k.serves, l.qty))}</p><p>${k.menu[l.diet].map((g) => l.picks[g.key].map((d) => esc(nm(dish[d], 'dish_name'))).join(', ')).join(', ')}</p>
      <div class="acts"><div class="qty"><button type="button" data-act="less" data-i="${i}" aria-label="${t.less}: ${esc(nm(k, 'name'))}">−</button><span>${l.qty}</span><button type="button" data-act="more" data-i="${i}" aria-label="${t.more}: ${esc(nm(k, 'name'))}">+</button></div>
      <button type="button" class="link" data-act="edit" data-i="${i}">${t.change}</button><button type="button" class="link" data-act="del" data-i="${i}">${t.remove}</button></div></div>`; }).join('')
      + `<table class="sums">${p.reg > p.sub ? row(t.off(num(S.discount_pct)), `−${cad(p.reg - p.sub)}`, 'off') : ''}${p.gst ? row(t.gst(num(S.gst_rate)), cad(p.gst)) : ''}${p.qst ? row(t.qst(num(S.qst_rate)), cad(p.qst)) : ''}${row(t.total, cad(p.total), 'tot')}</table>
      <a class="link" href="#packages">${t.another}</a><p class="err" id="e-pay" role="alert">${esc(error || '')}</p>
      <button type="button" class="btn" data-act="pay"${off ? ' disabled' : ''}>${t.pay(cad(p.total))}</button>
      <p class="small">${off ? `${t.payOff}${S.phone ? t.callOrder(esc(S.phone)) : ''}` : t.secure}</p>`;
    drawBar();
  }
  function drawBar() {
    const bar = $('bar'); bar.hidden = !(st.pkg || st.lines.length);
    if (bar.hidden) return;
    if (st.pkg) {
      const g = groups(); const need = g.reduce((n, x) => n + x.choose, 0); const have = g.reduce((n, x) => n + (st.picks[x.key] || []).length, 0);
      $('barText').innerHTML = `<b>${cad(offer(regular(pkg(st.pkg), st.diet)))}</b>${t.of(have, need)}`;
      $('barBtn').textContent = have < need ? t.next : st.editing >= 0 ? t.update : t.add; $('barBtn').dataset.act = 'add';
    } else { $('barText').innerHTML = `<b>${cad(price().total)}</b>${t.withTax}`; $('barBtn').textContent = t.goPay; $('barBtn').dataset.act = 'tobill'; }
  }

  // ---- dates ----
  const nowLocal = () => new Date(D(info.now).getTime() + (Date.now() - loadedAt));
  const earliest = () => iso(new Date(nowLocal().getTime() + S.notice_hours * 3600000));
  const nice = (v) => t.at(day(v), clock(v.slice(11)));
  const slots = () => { const a = []; for (let m = mins(S.day_start); m <= mins(S.day_end); m += S.slot_minutes) a.push(hm(m)); return a; };
  const eventTimes = () => { const a = []; for (let m = 480; m < 1440; m += 30) a.push(hm(m)); return a; };
  const fill = (id, first, opts) => { const el = $(id); const v = el.value; el.innerHTML = `<option value="">${first}</option>${opts.map((o) => `<option value="${o.v}"${o.off ? ' disabled' : ''}>${o.t}${o.off ? ` (${o.off})` : ''}</option>`).join('')}`; const o = opts.find((x) => x.v === v); el.value = o && !o.off ? v : ''; };
  const pickupOff = (d) => (S.closed_dates.includes(d) ? t.closed : S.full_dates.includes(d) ? t.full : !slots().some((x) => `${d}T${x}` >= earliest()) ? t.hoursAway(S.notice_hours) : '');
  function drawDates() {
    const e = earliest(); const all = [];
    for (let d = D(S.first_pickup); iso(d).slice(0, 10) <= S.last_pickup && all.length < 120; d = new Date(d.getTime() + 86400000)) all.push(iso(d).slice(0, 10));
    const list = all.filter((d) => d >= info.now.slice(0, 10)); const opt = (d, off) => ({ v: d, t: day(d, { weekday: 'short' }), off });
    fill('event_date', t.pickDate, list.map((d) => opt(d, eventTimes().some((x) => `${d}T${x}` >= e) ? '' : t.hoursAway(S.notice_hours))));
    const ed = $('event_date').value;
    fill('event_time', t.pickTime, eventTimes().map((x) => ({ v: x, t: clock(x), off: ed && `${ed}T${x}` < e ? t.tooSoon : '' })));
    const ev = ed ? `${ed}T${$('event_time').value || '23:59'}` : '';
    fill('pickup_date', t.pickDate, list.map((d) => opt(d, pickupOff(d) || (ed && d > ed ? t.afterParty : ''))));
    if (st.sameDay && ed && !pickupOff(ed)) $('pickup_date').value = ed;
    const pd = $('pickup_date').value;
    fill('pickup_time', t.pickTime, slots().map((x) => ({ v: x, t: clock(x), off: pd && `${pd}T${x}` < e ? t.tooSoon : pd && ev && `${pd}T${x}` > ev ? t.afterStart : '' })));
    const short = (d) => day(d, { weekday: undefined });
    $('noticeRule').textContent = e.slice(0, 10) > S.last_pickup ? t.over : t.rule(S.notice_hours, nice(e), short(S.first_pickup), short(S.last_pickup), clock(S.day_start), clock(S.day_end));
  }
  const dateError = () => {
    const v = (k) => $(k).value; const e = earliest();
    if (!v('event_date') || !v('event_time')) return ['event_date', t.eEvent];
    if (!v('pickup_date') || !v('pickup_time')) return ['pickup_date', t.ePickup];
    if (`${v('event_date')}T${v('event_time')}` < e || `${v('pickup_date')}T${v('pickup_time')}` < e) return ['event_date', t.eNotice(S.notice_hours, nice(e))];
    return null;
  };

  // ---- form ----
  const setErr = (k, x) => { const e = $(`e-${k}`); if (e) e.textContent = x || ''; if ($(k)) { $(k).setAttribute('aria-invalid', !!x); if (x && e) $(k).setAttribute('aria-describedby', e.id); } };
  const RULES = {
    full_name: (v) => v.length >= 2 || t.eName, phone: (v) => v.replace(/\D/g, '').length >= 10 || t.ePhone, email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) || t.eEmail,
  };
  async function payNow(btn) {
    let first = null;
    drawDates();
    const de = dateError(); $('e-dates').textContent = de ? de[1] : ''; if (de) first = de[0];
    Object.keys(RULES).forEach((k) => { const r = RULES[k]($(k).value.trim()); setErr(k, r === true ? '' : r); if (r !== true && !first) first = k; });
    if (first) { $('e-pay').textContent = t.check; $(first).scrollIntoView({ block: 'center' }); $(first).focus({ preventScroll: true }); return; }
    if (st.pkg && !window.confirm(t.unsaved(nm(pkg(st.pkg), 'name')))) { $('dishes').scrollIntoView(); return; }
    btn = $('bill').querySelector('[data-act=pay]'); btn.disabled = true; btn.textContent = t.opening;
    try {
      save();
      const r = await api('api/order', { ...Object.fromEntries(FIELDS.map((k) => [k, $(k).value])), lang, whatsapp_ok: $('whatsapp_ok').checked, lines: st.lines, expected_total: price().total });
      window.location.href = r.url;
    } catch (e) {
      if (e.reload) await load().catch(() => {});
      drawDates(); drawBill(e.message);
      if (e.field === 'dates') { $('e-dates').textContent = e.message; $('event_date').scrollIntoView({ block: 'center' }); } else if (e.field) { setErr(e.field, e.message); $(e.field).focus(); }
    }
  }

  // ---- confirmation ----
  async function confirmation(no, key, tries = 0) {
    reopen = () => confirmation(no, key, 9);
    $('shop').hidden = true; $('done').hidden = false; $('cartLink').hidden = true; document.querySelector('.top nav').hidden = true;
    try {
      const { order: o } = await api(`api/order/${encodeURIComponent(no)}?t=${encodeURIComponent(key)}`);
      if (o.pay_status === 'P') {
        if (o.status === 'P' && tries < 8) { $('done').innerHTML = `<h1 style="font-size:40px">${t.checking}</h1><p class="lead">${t.wait}</p>`; setTimeout(() => confirmation(no, key, tries + 1), 3000); return; }
        $('done').innerHTML = `<h1 style="font-size:40px">${t.notYet}</h1><p class="lead">${t.notYetText(esc(no))}</p><p style="margin-top:24px"><a class="btn" href="./#order">${t.back}</a></p>`; return;
      }
      try { sessionStorage.removeItem(KEY); } catch (e) { /* private mode */ }
      const row = (a, b, c = '') => `<tr class="${c}"><td>${a}</td><td>${b}</td></tr>`; const f = (a, b) => (b ? `<dt>${a}</dt><dd>${b}</dd>` : '');
      const wa = String(S.whatsapp_number || '').replace(/\D/g, '');
      $('done').innerHTML = `<h1 style="font-size:clamp(36px,6vw,56px)" tabindex="-1">${t.done(esc(o.full_name.split(' ')[0]))}</h1><p class="lead">${t.thanks(esc(o.email), o.whatsapp_ok === 'Y')}</p>
        <div class="slip"><dl class="facts">${f(t.orderNo, esc(o.order_no))}${f(t.pickup, `${day(o.pickup_date)}, ${clock(o.pickup_time)}`)}${f(t.where, esc(S.pickup_address))}${f(t.party, `${day(o.event_date)}, ${clock(o.event_time)}`)}${f(t.reqShort, esc(o.requests))}${f(t.payment, o.pay_mode === 'mock' ? t.testPaid : t.paid(esc(o.card_brand), esc(o.card_last4)))}</dl>
        ${o.items.map((l) => `<div class="line-item"><div class="t"><span>${l.qty > 1 ? `${l.qty} × ` : ''}${esc(nm(l, 'name'))}</span><span>${cad(l.regular_price * l.qty)}</span></div><p>${esc(t.servesIn(dietName(l.diet), l.serves, l.qty))}</p>${l.picks.map((g) => `<p><b>${esc(nm(g, 'label'))}${t.colon}</b> ${esc(nm(g, 'dishes').join(', '))}</p>`).join('')}</div>`).join('')}
        <table class="sums">${o.regular_amount > o.subtotal ? row(t.off(num(o.discount_pct)), `−${cad(o.regular_amount - o.subtotal)}`, 'off') : ''}${o.gst_amount ? row(t.gst(), cad(o.gst_amount)) : ''}${o.qst_amount ? row(t.qst(), cad(o.qst_amount)) : ''}${row(t.totalPaid, cad(o.total), 'tot')}</table></div>
        <div class="acts"><button type="button" class="btn" data-act="print">${t.print}</button>${o.receipt_url && /^https:/.test(o.receipt_url) ? `<a class="btn line" href="${esc(o.receipt_url)}" target="_blank" rel="noopener">${t.receipt}</a>` : ''}${wa ? `<a class="btn line" href="https://wa.me/${wa}?text=${encodeURIComponent(t.waHello(o.order_no))}" target="_blank" rel="noopener">${t.askWa}</a>` : ''}<a class="btn line" href="./">${t.newOrder}</a></div>`;
      $('done').querySelector('h1').focus();
    } catch (e) { $('done').innerHTML = `<h1 style="font-size:40px">${t.noOrder}</h1><p class="lead">${esc(e.message)}</p><p style="margin-top:24px"><button type="button" class="btn" onclick="location.reload()">${t.retry}</button></p>`; }
  }

  // ---- language ----
  let reopen = null; // set on the confirmation page: redraws it after a language change
  function drawStatic() {
    document.documentElement.lang = `${lang}-CA`; document.title = t.title; $('lang').textContent = t.other; $('lang').lang = lang === 'fr' ? 'en' : 'fr';
    document.querySelectorAll('[data-t]').forEach((e) => { e.textContent = t[e.dataset.t]; }); document.querySelectorAll('[data-tl]').forEach((e) => e.setAttribute('aria-label', t[e.dataset.tl])); document.querySelectorAll('[data-tp]').forEach((e) => { e.placeholder = t[e.dataset.tp]; });
    // the list is there twice so that the line can run without a gap
    const run = t.occasions.map((o) => `<span>${esc(o)}</span>`).join(''); $('ticker').innerHTML = `<p>${run}</p><p aria-hidden="true">${run}</p>`;
  }
  function drawText() {
    if (S.discount_pct) $('offer').textContent = t.offer(nm(S, 'offer_name') || t.packages, num(S.discount_pct));
    $('offer').hidden = !S.discount_pct;
    const tel = S.phone && `<a href="tel:${esc(S.phone.replace(/[^\d+]/g, ''))}">${esc(S.phone)}</a>`; const mail = S.contact_email && `<a href="mailto:${esc(S.contact_email)}">${esc(S.contact_email)}</a>`;
    $('contactText').innerHTML = [tel && t.call(tel), mail && t.write(mail)].filter(Boolean).join(t.or);
    $('place').innerHTML = `${S.pickup_address ? `${t.place(esc(S.pickup_address))} ` : ''}${t.delivery([tel, mail].filter(Boolean).join(t.or))}`;
    const n = info.payment_mode === 'mock' || info.payment_mode === 'test' ? t.testSite : S.ordering_open !== 'Y' ? t.closedNow : '';
    $('notice').textContent = n; $('notice').hidden = !n;
  }
  function setLang(l) {
    lang = l; t = T[l]; try { localStorage.setItem(LANG, l); } catch (e) { /* private mode */ }
    drawStatic(); if (!info) return;
    Object.keys(RULES).forEach((k) => { if ($(`e-${k}`).textContent) { const x = RULES[k]($(k).value.trim()); setErr(k, x === true ? '' : x); } }); $('e-dates').textContent = '';
    drawText(); if (reopen) { reopen(); return; }
    drawPackages(); drawBuild(); drawDates(); drawBill();
  }

  // ---- start ----
  async function load() {
    info = await api('api/info'); S = info.settings;
    // one official address (e.g. www. -> without): the order kept in this browser must be there when the customer returns from Stripe
    if (API && info.page_url && new URL(info.page_url).origin !== window.location.origin) { window.location.replace(`${info.page_url}/${window.location.search}${window.location.hash}`); await new Promise(() => {}); } loadedAt = Date.now(); dish = Object.fromEntries(info.dishes.map((d) => [d.dish_id, d]));
    // drop anything saved earlier that is no longer sold
    const good = (l) => { const p = pkg(l.package_id); return p && p.menu[l.diet] && p.menu[l.diet].every((g) => { const m = (l.picks || {})[g.key] || []; return m.length === g.choose && m.every((d) => g.dishes.includes(d) && dish[d] && dish[d].status === 'A'); }); };
    const before = st.lines.length; st.lines = st.lines.filter(good);
    if (before !== st.lines.length) { st.editing = -1; say(t.changed); }
    if (st.pkg && !pkg(st.pkg)) st.pkg = null;
    if (st.pkg) choose(st.pkg, st.picks); else { drawPackages(); drawBuild(); }
    drawText();
    drawDates(); drawBill();
  }
  const actions = {
    lang: () => setLang(lang === 'fr' ? 'en' : 'fr'), add, print: () => window.print(), pay: (b) => payNow(b), tobill: () => $('bill').scrollIntoView({ block: 'end' }),
    more: (b) => { const l = st.lines[b.dataset.i]; l.qty = Math.min(10, l.qty + 1); drawBill(); save(); },
    less: (b) => { const l = st.lines[b.dataset.i]; if (l.qty > 1) { l.qty -= 1; drawBill(); save(); } },
    del: (b) => { st.lines.splice(b.dataset.i, 1); if (st.editing >= 0) { st.editing = -1; if (st.pkg) syncBuild(); } drawBill(); save(); },
    edit: (b) => { st.editing = Number(b.dataset.i); const l = st.lines[st.editing]; st.diet = l.diet; choose(l.package_id, l.picks, true); },
  };
  document.addEventListener('click', (ev) => {
    const a = ev.target.closest('[data-act]'); if (a) return actions[a.dataset.act](a);
    const p = ev.target.closest('[data-pkg]'); if (p) return choose(p.dataset.pkg, st.picks, true);
    const d = ev.target.closest('[data-diet]'); if (d && info && d.dataset.diet !== st.diet) { st.diet = d.dataset.diet; if (st.pkg) choose(st.pkg, st.picks); else drawPackages(); save(); }
  });
  document.addEventListener('keydown', (ev) => { // arrow keys inside the radio groups
    const g = ev.target.closest('[role=radiogroup]'); const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
    if (!g || !step) return; ev.preventDefault(); const b = [...g.querySelectorAll('[role=radio]')]; const i = (b.indexOf(ev.target) + step + b.length) % b.length;
    if (b[i].dataset.diet) { b[i].click(); g.querySelector(`[data-diet=${st.diet}]`).focus(); } else b[i].focus();
  });
  $('courses').addEventListener('change', (ev) => {
    const key = ev.target.closest('fieldset').dataset.key; const g = groups().find((x) => x.key === key); const v = ev.target.value; const m = st.picks[key] || [];
    st.picks[key] = g.choose === 1 ? [v] : ev.target.checked ? [...m, v].slice(0, g.choose) : m.filter((x) => x !== v);
    syncBuild(); save();
  });
  $('form').addEventListener('submit', (ev) => ev.preventDefault());
  $('form').addEventListener('change', (ev) => {
    const k = ev.target.id;
    if (k === 'pickup_date') st.sameDay = $('pickup_date').value === $('event_date').value;
    if (/_(date|time)$/.test(k)) { drawDates(); $('e-dates').textContent = ''; }
    save();
  });
  // errors clear while typing (not on leaving the field, which would move the page under the next click)
  $('form').addEventListener('input', (ev) => { const k = ev.target.id; if (RULES[k] && $(`e-${k}`).textContent && RULES[k](ev.target.value.trim()) === true) setErr(k, ''); });

  (async () => {
    drawStatic(); $('kolam').innerHTML = kolam(); $('ticker').addEventListener('click', () => $('ticker').classList.toggle('still'));
    if (new URLSearchParams(window.location.search).get('lang') === lang) { try { localStorage.setItem(LANG, lang); } catch (e) { /* private mode */ } }
    const q = new URLSearchParams(window.location.search); let old = null;
    try { old = JSON.parse(sessionStorage.getItem(KEY)); } catch (e) { /* none */ }
    if (old) Object.assign(st, { diet: old.diet || 'V', pkg: old.pkg, picks: old.picks || {}, lines: old.lines || [], editing: old.editing >= 0 ? old.editing : -1, sameDay: old.sameDay !== false });
    try { await load(); } catch (e) { $('tiffins').innerHTML = `<p class="loading">${esc(e.message)} <button type="button" class="btn gold" onclick="location.reload()">${t.retry}</button></p>`; return; }
    if (q.get('order')) return confirmation(q.get('order'), q.get('t') || '');
    if (old && old.f) {
      FIELDS.filter((k) => !/_(date|time)$/.test(k)).forEach((k) => { $(k).value = old.f[k] || ''; }); $('whatsapp_ok').checked = !!old.wa;
      ['event_date', 'event_time', 'pickup_date', 'pickup_time'].forEach((k) => { const same = st.sameDay; if (k === 'pickup_date') st.sameDay = false; $(k).value = old.f[k] || ''; drawDates(); st.sameDay = same; });
    }
    if (q.get('payment') === 'cancelled') { window.history.replaceState(null, '', './'); drawBill(t.cancelled); $('order').scrollIntoView(); }
  })();
})();
