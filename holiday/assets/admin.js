(function () {
  const $ = (id) => document.getElementById(id); const view = $('view'); const dlg = $('dlg');
  const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const cad = (n) => `$${Number(n || 0).toFixed(2)}`;
  const day = (s) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
  const clock = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
  const stamp = (d) => (d ? new Date(d).toLocaleString('en-CA', { timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short' }) : '');
  const diet = (d) => (d === 'V' ? 'Vegetarian' : 'Non-Vegetarian');
  const STATUS = { C: 'Confirmed', K: 'Preparing', D: 'Picked up', X: 'Cancelled', P: 'Awaiting payment', E: 'Not paid' };
  const CAT = { soup: 'Soup', appetizer: 'Appetizers', curry: 'Curries', rice: 'Main course (rice, biryani, noodles)', bread: 'Bread', dessert: 'Desserts' };
  const CAT_FR = { soup: 'Soupe', appetizer: 'Entrées', curry: 'Caris', rice: 'Plat principal', bread: 'Pain', dessert: 'Desserts' };
  const TOKEN = 'thanjai-holiday-admin';
  let token = null; let me = {}; let data = null; let setup = null; let tab = 'orders'; const flt = { show: 'open', date: '', q: '' }; let kitDate = '';
  try { const s = JSON.parse(sessionStorage.getItem(TOKEN)); if (s) { token = s.token; me = s.me; } } catch (e) { /* none */ }

  // popover = shown above an open dialog too
  const toast = (t) => { const b = $('toast'); b.textContent = t; if (b.showPopover) { if (b.matches(':popover-open')) b.hidePopover(); b.showPopover(); } clearTimeout(toast.t); toast.t = setTimeout(() => { b.textContent = ''; if (b.hidePopover) b.hidePopover(); }, 4000); };
  const api = async (url, body) => {
    let r;
    try { r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); } catch (e) { throw new Error('No connection. Check your internet and try again.'); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && token) { signOut(); throw new Error('Please sign in again.'); }
    if (!r.ok) throw new Error(j.message || 'Something went wrong. Please try again.');
    return j;
  };
  const can = (c, edit) => me.user_type === 'A' || (me.screens && me.screens[c] && (!edit || me.screens[c] === 'E'));
  function signOut() { token = null; data = null; setup = null; try { sessionStorage.removeItem(TOKEN); } catch (e) { /* */ } if (dlg.open) dlg.close(); $('app').hidden = true; $('login').hidden = false; $('who').innerHTML = ''; }

  // ---- orders ----
  const items = (o) => o.items.map((l) => `${l.qty} × ${esc(l.name)}, ${diet(l.diet).toLowerCase()}`).join('<br>');
  const tops = (o) => (o.addons || []).map((a) => `${a.qty} × ${a.name}, ${a.size}`);
  const toSend = (o) => o.wa_status === 'to send' && 'CK'.includes(o.status);
  const filtered = () => data.orders.filter((o) => {
    if (flt.date && o.pickup_date !== flt.date) return false;
    if (flt.q && !`${o.order_no} ${o.full_name} ${o.phone} ${o.email}`.toLowerCase().includes(flt.q.toLowerCase())) return false;
    return flt.show === 'all' || (flt.show === 'open' ? 'CK'.includes(o.status) : flt.show === 'wa' ? toSend(o) : flt.show === 'unpaid' ? 'PE'.includes(o.status) : o.status === flt.show);
  });
  function drawOrders() {
    // once real payments are on, earlier test orders no longer count
    const paid = data.orders.filter((o) => 'CKD'.includes(o.status) && (data.payment_mode !== 'live' || o.pay_mode === 'live')); const list = filtered(); const today = paid.filter((o) => o.pickup_date === data.today);
    view.innerHTML = `<div class="stats"><span><b>${paid.filter((o) => 'CK'.includes(o.status)).length}</b>to prepare</span><span><b>${today.length}</b>today</span><span><b>${data.orders.filter(toSend).length}</b>WhatsApp to send</span><span><b>${paid.length}</b>paid orders</span><span><b>${cad(paid.reduce((t, o) => t + Number(o.total), 0))}</b>received</span></div>
      <div class="row"><div class="f"><label>Show<select id="f-show">${[['open', 'To prepare'], ['wa', 'WhatsApp to send'], ['C', 'Confirmed'], ['K', 'Preparing'], ['D', 'Picked up'], ['X', 'Cancelled'], ['unpaid', 'Not paid'], ['all', 'All orders']].map(([v, t]) => `<option value="${v}"${flt.show === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>Pickup date<input type="date" id="f-date" value="${flt.date}"></label><label>Search<input id="f-q" type="search" placeholder="Name, phone or order number" value="${esc(flt.q)}"></label></div>
      <div class="f"><button class="btn line" data-a="refresh">Refresh</button><button class="btn line" data-a="csv">Download for Excel</button></div></div><div id="list"></div>`;
    drawList(list);
  }
  function drawList(list) {
    $('list').innerHTML = list.length ? `<table class="tbl o"><thead><tr><th>Pickup</th><th>Order</th><th>Packages</th><th class="n">Total</th><th>Status</th></tr></thead><tbody>${list.map((o) => `<tr data-no="${esc(o.order_no)}" tabindex="0"><td><b>${day(o.pickup_date)}</b><small>${clock(o.pickup_time)}</small></td><td><b>${esc(o.full_name)}</b><small>${esc(o.order_no)}, ${esc(o.phone)}</small>${o.requests ? '<small><b>Has special requests</b></small>' : ''}${toSend(o) ? '<small><b class="wa">WhatsApp to send</b></small>' : ''}</td><td>${items(o)}${tops(o).length ? `<small>+ ${esc(tops(o).join('; '))}</small>` : ''}</td><td class="n">${cad(o.total)}</td><td><span class="pill ${o.status}">${STATUS[o.status]}</span>${o.pay_status === 'R' ? '<small>Refunded</small>' : ''}${o.pay_mode !== 'live' && o.pay_status === 'S' ? '<small>Test order</small>' : ''}</td></tr>`).join('')}</tbody></table>`
      : `<p class="empty">${data.orders.length ? 'No orders match. Change the filters above to see more.' : 'No orders yet. New paid orders appear here and are e-mailed to you.'}</p>`;
  }
  function openOrder(no) {
    const o = data.orders.find((x) => x.order_no === no); if (!o) return; const ed = can('HOL_ORDERS', true); const f = (a, b) => (b ? `<dt>${a}</dt><dd>${b}</dd>` : '');
    const paid = o.pay_status !== 'P';
    dlg.innerHTML = `<div class="dh"><h2>${esc(o.order_no)}</h2><span class="pill ${o.status}">${STATUS[o.status]}</span><button class="btn line" data-a="close">Close</button></div><div class="db">
      ${o.status === 'X' && o.pay_status === 'S' && o.pay_mode === 'live' ? '<p class="warnbox"><b>This order is cancelled but the money is not returned yet.</b> Refund it in the Stripe dashboard, then press “Mark as refunded”.</p>' : ''}
      ${o.requests ? `<p class="warnbox"><b>Special requests:</b> ${esc(o.requests).replace(/\n/g, '<br>')}</p>` : ''}
      <dl class="facts">${f('Pickup', `${day(o.pickup_date)}, ${clock(o.pickup_time)}`)}${f('Party', `${day(o.event_date)}, ${clock(o.event_time)}`)}${f('Customer', esc(o.full_name))}${f('Phone', `<a href="tel:${esc(o.phone.replace(/[^\d+]/g, ''))}">${esc(o.phone)}</a>`)}${f('E-mail', `<a href="mailto:${esc(o.email)}">${esc(o.email)}</a>`)}${f('Language', o.lang === 'fr' ? 'French' : 'English')}${f('Ordered', stamp(o.created_date))}</dl>
      ${o.items.map((l) => `<div class="card"><h3>${l.qty} × ${esc(l.name)}</h3><p>${diet(l.diet)}${l.serves ? `, serves ${esc(l.serves)}` : ''}</p><dl class="facts" style="margin:10px 0 0">${l.picks.map((g) => f(esc(g.label), esc(g.dishes.join(', ')))).join('')}${f('Quantity', esc(l.quantities))}</dl></div>`).join('')}
      ${tops(o).length ? `<div class="card"><h3>Top-ups</h3><p>${tops(o).map(esc).join('<br>')}</p></div>` : ''}
      <table class="sums">${[[tops(o).length ? 'Packages and top-ups' : 'Packages', cad(o.regular_amount)], Number(o.regular_amount) > Number(o.subtotal) && [Number(o.discount_pct) ? `${Number(o.discount_pct)}% off` : 'Special Holiday Offer', `−${cad(o.regular_amount - o.subtotal)}`], ['GST', cad(o.gst_amount)], ['QST', cad(o.qst_amount)], ['Total', cad(o.total)]].filter(Boolean).map(([a, b]) => `<tr class="${a === 'Total' ? 'tot' : ''}"><td>${a}</td><td>${b}</td></tr>`).join('')}</table>
      <dl class="facts">${f('Payment', o.pay_status === 'P' ? 'Not paid' : `${o.pay_status === 'R' ? 'Refunded' : 'Paid'}${o.pay_mode !== 'live' ? ' (test, no real money)' : ''}, ${stamp(o.paid_date)}${o.card_last4 ? `, ${esc(o.card_brand)} ending ${esc(o.card_last4)}` : ''}`)}${f('Stripe number', esc(o.pay_intent))}${paid ? f('Customer e-mail', esc(o.mail_status || 'sending')) + f('Restaurant e-mail', esc(o.staff_mail_status || 'sending')) + f('WhatsApp', esc(o.wa_status || 'sending')) : ''}</dl>
      ${ed && paid ? `<div class="acts2">${o.status === 'C' ? '<button class="btn" data-a="st" data-v="K">Start preparing</button>' : ''}${'CK'.includes(o.status) ? '<button class="btn" data-a="st" data-v="D">Mark picked up</button>' : ''}${o.whatsapp_link ? `<a class="btn${toSend(o) ? '' : ' line'}" data-a="wa" target="_blank" rel="noopener" href="${esc(o.whatsapp_link)}">Send on WhatsApp</a>` : ''}${data.whatsapp_ready && o.whatsapp_ok === 'Y' ? '<button class="btn line" data-a="send" data-v="whatsapp">Send WhatsApp again</button>' : ''}<button class="btn line" data-a="send" data-v="email">Send e-mail again</button>${'CK'.includes(o.status) ? '<button class="btn line" data-a="st" data-v="X">Cancel order</button>' : ''}${'DX'.includes(o.status) && o.pay_status === 'S' ? '<button class="btn line" data-a="st" data-v="C">Back to confirmed</button>' : ''}${o.status === 'X' && o.pay_status === 'S' ? '<button class="btn" data-a="refund">Mark as refunded</button>' : ''}</div>
      <h3>Change pickup or add a note</h3><div class="grid"><label>Pickup date<input type="date" id="o-date" value="${o.pickup_date}"></label><label>Pickup time<input type="time" id="o-time" value="${o.pickup_time}"></label><label class="wide">Staff note (customers do not see this)<textarea id="o-note" rows="2" maxlength="1000">${esc(o.staff_note)}</textarea></label></div><p class="hint">The customer is not told automatically about a new time. Please call or message them.</p><div class="acts2"><button class="btn" data-a="saveOrder">Save changes</button></div>` : ''}</div>`;
    dlg.dataset.no = no; if (!dlg.open) dlg.showModal();
  }
  async function change(body, msg) { await api('api/admin/order', { order_no: dlg.dataset.no, ...body }); data = await api('api/admin/orders'); toast(msg); draw(); openOrder(dlg.dataset.no); }
  function csv() {
    const cell = (v) => { let s = String(v === null || v === undefined ? '' : v); if (/^[=+\-@\t]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
    const rows = [['Order', 'Status', 'Pickup date', 'Pickup time', 'Party date', 'Party time', 'Customer', 'Phone', 'E-mail', 'Language', 'Packages', 'Dishes', 'Top-ups', 'Special requests', 'Before discount', 'After discount', 'GST', 'QST', 'Total', 'Payment', 'Staff note'],
      ...filtered().map((o) => [o.order_no, STATUS[o.status], o.pickup_date, o.pickup_time, o.event_date, o.event_time, o.full_name, o.phone, o.email, o.lang === 'fr' ? 'French' : 'English', o.items.map((l) => `${l.qty} x ${l.name} (${diet(l.diet)})`).join('; '), o.items.map((l) => l.picks.map((g) => `${g.label}: ${g.dishes.join(', ')}`).join('; ')).join(' | '), tops(o).join('; '), o.requests, o.regular_amount, o.subtotal, o.gst_amount, o.qst_amount, o.total, o.pay_status === 'S' ? (o.pay_mode === 'live' ? 'Paid' : 'Test') : o.pay_status === 'R' ? 'Refunded' : 'Not paid', o.staff_note])];
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv' })); a.download = `holiday-orders-${data.today}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ---- kitchen sheet ----
  function drawKitchen() {
    const open = data.orders.filter((o) => 'CK'.includes(o.status)); const dates = [...new Set(open.map((o) => o.pickup_date))];
    if (!dates.includes(kitDate)) kitDate = dates.find((d) => d >= data.today) || dates[0] || '';
    if (!dates.length) { view.innerHTML = '<p class="empty">Nothing to cook yet. Paid orders appear here, grouped by pickup date.</p>'; return; }
    const list = open.filter((o) => o.pickup_date === kitDate); const sum = {};
    list.forEach((o) => o.items.forEach((l) => l.picks.forEach((g) => { const c = (sum[g.key] = sum[g.key] || {}); if (g.pieces) g.pieces.forEach(([x, n]) => { const d = typeof c[x] === 'object' ? `${x} (pieces)` : x; c[d] = (c[d] || 0) + n * l.qty; }); else g.dishes.forEach((x) => { const d = typeof c[x] === 'number' ? `${x} (portions)` : x; const e = (c[d] = c[d] || {}); e[l.name] = (e[l.name] || 0) + l.qty; }); })));
    const extra = {}; list.forEach((o) => (o.addons || []).forEach((a) => { const k = `${a.name}, ${a.size}`; extra[k] = (extra[k] || 0) + a.qty; }));
    view.innerHTML = `<div class="row"><div class="f"><label>Pickup date<select id="k-date">${dates.map((d) => `<option value="${d}"${d === kitDate ? ' selected' : ''}>${day(d)}</option>`).join('')}</select></label></div><button class="btn" data-a="print">Print kitchen sheet</button></div>
      <h2>${day(kitDate)}: ${list.length} order${list.length > 1 ? 's' : ''}</h2>
      <div class="card" style="margin-top:16px"><h3>Dishes to cook</h3><p class="hint">Total to prepare for this date. Curry portions are 500 g and main course portions 900 g.</p>${Object.keys(CAT).filter((k) => sum[k]).map((k) => `<p style="margin-top:12px"><b>${CAT[k]}</b></p><table class="tbl" style="border:0">${Object.entries(sum[k]).sort().map(([d, e]) => `<tr><td style="padding:5px 12px 5px 0;width:45%">${esc(d)}</td><td style="padding:5px 0">${typeof e === 'number' ? `<b>${e} ${k === 'curry' || k === 'rice' ? `portion${e === 1 ? '' : 's'}` : `piece${e === 1 ? '' : 's'}`}</b>` : Object.entries(e).map(([n, q]) => `${q} × ${esc(n)}`).join(', ')}</td></tr>`).join('')}</table>`).join('')}${Object.keys(extra).length ? `<p style="margin-top:12px"><b>Top-ups</b></p><table class="tbl" style="border:0">${Object.entries(extra).sort().map(([k, q]) => `<tr><td style="padding:5px 12px 5px 0;width:45%">${esc(k)}</td><td style="padding:5px 0"><b>${q}</b></td></tr>`).join('')}</table>` : ''}</div>
      ${list.map((o) => `<div class="card"><h3>${clock(o.pickup_time)}, ${esc(o.order_no)}, ${esc(o.full_name)}</h3>${o.requests ? `<p class="warnbox" style="margin:10px 0"><b>Special requests:</b> ${esc(o.requests)}</p>` : ''}${o.items.map((l) => `<p style="margin-top:10px"><b>${l.qty} × ${esc(l.name)}, ${diet(l.diet)}</b><br>${l.picks.map((g) => `${esc(g.label)}: ${esc(g.dishes.join(', '))}`).join('<br>')}<br><span class="hint">Quantity${l.qty > 1 ? ' for each' : ''}: ${esc(l.quantities)}</span></p>`).join('')}${tops(o).length ? `<p style="margin-top:10px"><b>Top-ups</b><br>${tops(o).map(esc).join('<br>')}</p>` : ''}</div>`).join('')}`;
  }

  // ---- packages ----
  const price = (reg, own) => { const n = own === null ? reg * (1 - setup.settings.discount_pct / 100) : own; return `${n < reg ? `<s>${cad(reg)}</s> ` : ''}<b>${cad(n)}</b>`; };
  function drawPackages() {
    view.innerHTML = `<div class="row"><h2>Packages</h2><button class="btn" data-a="editPack" data-id="">New package</button></div><div class="scroll"><table class="tbl"><thead><tr><th>Package</th><th>Serves</th><th class="n">Vegetarian</th><th class="n">Non-Vegetarian</th><th>Costly dishes per course</th><th>On the website</th><th></th></tr></thead><tbody>${setup.packages.map((p) => `<tr><td><b>${esc(p.name)}</b></td><td>${esc(p.serves)}</td><td class="n">${price(p.price_veg, p.offer_veg)}</td><td class="n">${price(p.price_nonveg, p.offer_nonveg)}</td><td>Veg ${p.max_costly_veg ?? 'no limit'}, Non-Veg ${p.max_costly_nonveg ?? 'no limit'}</td><td>${p.status === 'A' ? 'Yes' : 'Hidden'}</td><td class="n"><button class="btn line" data-a="editPack" data-id="${esc(p.package_id)}">Edit</button></td></tr>`).join('')}</tbody></table></div><p class="hint">The price in bold is what customers pay, before tax. The crossed-out price is the regular price.</p>`;
  }
  function editPack(id) {
    const last = setup.packages[setup.packages.length - 1];
    const p = setup.packages.find((x) => x.package_id === id) || { ...(last || {}), package_id: '', name: '', name_fr: '', tagline: '', serves: '', price_veg: '', price_nonveg: '', offer_veg: null, offer_nonveg: null, quantities: '', quantities_fr: '', status: 'I', sort_order: setup.packages.length + 1, menu: (last && last.menu) || { V: [], N: [] } };
    dlg.innerHTML = `<div class="dh"><h2>${id ? esc(p.name) : 'New package'}</h2><button class="btn line" data-a="close">Close</button></div><form class="db" id="packForm" data-id="${esc(p.package_id)}">
      <div class="grid"><label>Name (English)<input name="name" maxlength="100" value="${esc(p.name)}" required></label><label>Name (French)<input name="name_fr" maxlength="100" value="${esc(p.name_fr)}" required></label><label>Serves (people, for example 5–6)<input name="serves" maxlength="20" value="${esc(p.serves)}"></label><label>Position on the page<input name="sort_order" type="number" value="${p.sort_order}"></label>
      <label>Vegetarian regular price ($)<input name="price_veg" type="number" step="0.01" min="0.01" value="${p.price_veg}" required></label><label>Non-Vegetarian regular price ($)<input name="price_nonveg" type="number" step="0.01" min="0.01" value="${p.price_nonveg}" required></label>
      <label>Vegetarian holiday price ($)<input name="offer_veg" type="number" step="0.01" min="0.01" value="${esc(p.offer_veg)}"></label><label>Non-Vegetarian holiday price ($)<input name="offer_nonveg" type="number" step="0.01" min="0.01" value="${esc(p.offer_nonveg)}"></label><p class="hint wide" style="margin:0">Customers pay the holiday price and see the regular price crossed out. Empty = regular price less the general discount (${setup.settings.discount_pct}% now).</p>
      <label class="wide">What’s included (English)<textarea name="quantities" rows="2" maxlength="500">${esc(p.quantities)}</textarea></label><label class="wide">What’s included (French)<textarea name="quantities_fr" rows="2" maxlength="500">${esc(p.quantities_fr)}</textarea></label><label class="wide">Also included (English)<input name="included" maxlength="300" value="${esc(p.included)}"></label><label class="wide">Also included (French)<input name="included_fr" maxlength="300" value="${esc(p.included_fr)}"></label></div>
      <div class="grid"><label>Costly dishes in each course, Vegetarian<input name="max_costly_veg" type="number" min="0" max="100" value="${esc(p.max_costly_veg)}"></label><label>Costly dishes in each course, Non-Vegetarian<input name="max_costly_nonveg" type="number" min="0" max="100" value="${esc(p.max_costly_nonveg)}"></label></div><p class="hint">How many dishes marked Costly (Dishes tab) a customer may choose in each course (for example 1 in Curries and 1 in Desserts). Every portion and every piece counts. Empty = no limit.</p>
      <label class="tick"><input type="checkbox" name="status"${p.status === 'A' ? ' checked' : ''}>Show on the website</label>
      ${['V', 'N'].map((d) => `<h3 style="margin-top:24px">${diet(d)} menu</h3><p class="hint">Set “Customers choose” to 0 to leave a course out. “Pieces” lets customers mix dishes up to that number, as for appetizers, breads and desserts. “Portions” is for curries and main courses: customers choose exactly that number and can take the same dish twice.</p>${Object.keys(CAT).map((k) => { const g = p.menu[d].find((x) => x.key === k) || { label: CAT[k], label_fr: CAT_FR[k], choose: 0, dishes: [] };
        return `<div class="course" data-diet="${d}" data-key="${k}"><div class="h"><label>Course name (English)<input data-f="label" maxlength="40" value="${esc(g.label)}"></label><label>Course name (French)<input data-f="label_fr" maxlength="40" value="${esc(g.label_fr)}"></label><label>Customers choose<input data-f="choose" type="number" min="0" max="500" value="${g.choose}"></label><label>Counted in<select data-f="mode"><option value="">Dishes</option><option value="qty"${g.mode === 'qty' ? ' selected' : ''}>Pieces</option><option value="box"${g.mode === 'box' ? ' selected' : ''}>Portions</option></select></label></div><div class="ticks">${setup.dishes.filter((x) => x.category === k && (d === 'N' || x.diet === 'V')).map((x) => `<label class="tick"><input type="checkbox" value="${esc(x.dish_id)}"${g.dishes.includes(x.dish_id) ? ' checked' : ''}>${esc(x.dish_name)}</label>`).join('')}</div></div>`; }).join('')}`).join('')}
      <p class="err" id="packErr" role="alert" style="margin-top:16px"></p><div class="acts2"><button class="btn">Save package</button></div></form>`;
    if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0;
  }

  // ---- dishes ----
  function drawDishes() {
    const used = new Set(setup.packages.filter((p) => p.status === 'A').flatMap((p) => [...p.menu.V, ...p.menu.N].flatMap((g) => g.dishes)));
    view.innerHTML = `<div class="row"><h2>Dishes</h2></div><p class="hint" style="margin-bottom:18px">Press “Available” to mark a dish as sold out. Customers then cannot choose it in any package. Press again to bring it back.<br>Press “Mark costly” for expensive dishes. Customers see them as Premium and can choose only as many as each package allows in each course (Packages tab, “Costly dishes per course”).</p>
      <form class="card" id="dishForm"><h3>Add a dish</h3><div class="grid"><label>Dish name (English)<input name="dish_name" maxlength="100" required></label><label>Dish name (French)<input name="dish_name_fr" maxlength="100" required></label><label>Course<select name="category">${Object.entries(CAT).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label><label>Type<select name="diet"><option value="V">Vegetarian</option><option value="N">Non-Vegetarian</option></select></label></div><p class="hint">After adding it, open Packages and tick the dish in each package that offers it.</p><div class="acts2"><button class="btn">Add dish</button></div></form>
      <div class="dishes">${Object.entries(CAT).map(([k, v]) => `<section><h3>${v}</h3>${setup.dishes.filter((d) => d.category === k).sort((a, b) => used.has(b.dish_id) - used.has(a.dish_id)).map((d) => `<div class="dishrow"><span><i class="mark ${d.diet === 'V' ? 'veg' : 'non'}"></i>${esc(d.dish_name)}${d.dish_name_fr !== d.dish_name ? `<small class="fr">${esc(d.dish_name_fr)}</small>` : ''}${used.has(d.dish_id) ? '' : '<small class="fr">Not in any package on the website</small>'}</span><button class="link" data-a="rename" data-id="${esc(d.dish_id)}">Rename</button><button class="sw cost${d.costly === 'Y' ? ' yes' : ''}" data-a="costly" data-id="${esc(d.dish_id)}" aria-pressed="${d.costly === 'Y'}">${d.costly === 'Y' ? 'Costly' : 'Mark costly'}</button><button class="sw${d.status === 'A' ? '' : ' off'}" data-a="sold" data-id="${esc(d.dish_id)}">${d.status === 'A' ? 'Available' : 'Sold out'}</button></div>`).join('')}</section>`).join('')}</div>`;
  }

  // ---- top-ups ----
  // ---- visitors ----
  let visit = null; let visitDays = 7;
  const SRC = { direct: 'Direct link, QR code or WhatsApp', facebook: 'Facebook', instagram: 'Instagram', google: 'Google', whatsapp: 'WhatsApp', youtube: 'YouTube', bing: 'Bing', 'thanjai-website': 'Thanjai website' };
  async function loadVisitors() { const back = (n) => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' }); visit = await api(`api/admin/stats?from=${visitDays ? back(visitDays - 1) : '2026-12-01'}`); if (tab === 'visitors') drawVisitors(); }
  function drawVisitors() {
    if (!visit) { view.innerHTML = '<h2>Visitors</h2><p class="hint">Loading…</p>'; loadVisitors().catch((e) => { view.innerHTML = `<h2>Visitors</h2><p class="err">${esc(e.message)}</p>`; }); return; }
    const COL = [['visits', 'Visits'], ['visitors', 'Visitors'], ['choose', 'Chose a package'], ['added', 'Added to order'], ['pay', 'Went to payment'], ['orders', 'Paid orders']];
    const sum = (k) => visit.days.reduce((x, r) => x + (r[k] || 0), 0); const name = (k) => { const [id, d] = k.split('-'); const p = setup && setup.packages.find((x) => x.package_id === id); return `${p ? p.name : id}, ${diet(d)}`; };
    const list = (title, rows, label) => `<div class="card"><h3>${title}</h3><table class="tbl" style="margin-top:10px"><tbody>${rows.map((r) => `<tr><td>${esc(label(r.k))}</td><td class="n">${r.n}</td></tr>`).join('') || '<tr><td>Nothing yet</td></tr>'}</tbody></table></div>`;
    view.innerHTML = `<div class="row"><h2>Visitors</h2><label>Show <select id="visitDays">${[[1, 'Today'], [7, 'Last 7 days'], [0, 'All']].map(([v, l]) => `<option value="${v}"${v === visitDays ? ' selected' : ''}>${l}</option>`).join('')}</select></label><button class="btn line" data-a="visitRefresh">Refresh</button></div>
      <p class="hint">${visit.since ? `Counting since ${day(visit.since)}. ` : 'No visits counted yet. '}Days are Montreal days. “Visits” counts each time the page is opened in a new tab; “Visitors” counts a person once a day, and so do the next columns. Paid orders come from the orders, without test and cancelled ones.</p>
      <div class="scroll"><table class="tbl"><thead><tr><th>Day</th>${COL.map(([, l]) => `<th class="n">${l}</th>`).join('')}<th class="n">Sales with tax</th></tr></thead><tbody>${visit.days.map((r) => `<tr><td>${day(r.d)}</td>${COL.map(([k]) => `<td class="n">${r[k] || 0}</td>`).join('')}<td class="n">${cad(r.sales)}</td></tr>`).join('') || '<tr><td colspan="8">Nothing in these days.</td></tr>'}</tbody>${visit.days.length > 1 ? `<tfoot><tr><td><b>Total</b></td>${COL.map(([k]) => `<td class="n"><b>${sum(k)}</b></td>`).join('')}<td class="n"><b>${cad(sum('sales'))}</b></td></tr></tfoot>` : ''}</table></div>
      <h3 style="margin:26px 0 12px">Visitors by</h3><div class="grid">${list('Where they came from', visit.source, (k) => SRC[k] || k)}${list('Device', visit.device, (k) => ({ P: 'Phone', T: 'Tablet', C: 'Computer' }[k]))}${list('Language of the page', visit.lang, (k) => (k === 'fr' ? 'French' : 'English'))}${list('Package they looked at', visit.detail, name)}</div>`;
  }

  function drawTopups() {
    const need = setup.addons.filter((a) => !(a.price > 0));
    view.innerHTML = `<div class="row"><h2>Top-ups</h2><button class="btn" data-a="editTop" data-id="">New top-up</button></div><p class="hint" style="margin-bottom:14px">Extra items customers can add to any package. The holiday offer is for packages only, so customers pay the price shown here.</p>${need.length ? `<form class="card" id="priceForm"><h3>Waiting for a price (${need.length})</h3><p class="hint">These dishes are not on the website yet. Type the prices you have and press Save prices. Each dish appears on the website as soon as it has a price.</p><div class="scroll"><table class="tbl" style="margin-top:14px"><thead><tr><th>Item</th><th>Course</th><th>Size</th><th>Price ($)</th><th></th></tr></thead><tbody>${need.map((a) => `<tr><td><i class="mark ${a.diet === 'V' ? 'veg' : 'non'}"></i> <b>${esc(a.addon_name)}</b></td><td>${TOPCAT[a.category] || 'Others'}</td><td>${esc(a.size)}</td><td><input name="${a.addon_id}" type="number" step="0.01" min="0.01" max="9999" style="width:110px;margin:0" aria-label="Price of ${esc(a.addon_name)}"></td><td class="n"><button type="button" class="btn line" data-a="editTop" data-id="${a.addon_id}">Edit</button></td></tr>`).join('')}</tbody></table></div><div class="acts2"><button class="btn">Save prices</button></div></form><h3 style="margin:26px 0 12px">Top-ups with a price</h3>` : ''}<div class="scroll"><table class="tbl"><thead><tr><th>Item</th><th>Course</th><th>Size</th><th class="n">Price</th><th>On the website</th><th></th></tr></thead><tbody>${setup.addons.filter((a) => a.price > 0).map((a) => `<tr><td><i class="mark ${a.diet === 'V' ? 'veg' : 'non'}"></i> <b>${esc(a.addon_name)}</b>${a.addon_name_fr !== a.addon_name ? `<small>${esc(a.addon_name_fr)}</small>` : ''}</td><td>${TOPCAT[a.category] || 'Others'}</td><td>${esc(a.size)}</td><td class="n">${cad(a.price)}</td><td>${a.status === 'A' ? 'Yes' : 'Hidden'}</td><td class="n"><button class="btn line" data-a="editTop" data-id="${a.addon_id}">Edit</button></td></tr>`).join('')}</tbody></table></div>`;
  }
  const TOPCAT = { appetizer: 'Appetizers', curry: 'Curries', rice: 'Main Course', bread: 'Breads', dessert: 'Desserts', soup: 'Soups', other: 'Others' };
  function editTop(id) {
    const a = setup.addons.find((x) => String(x.addon_id) === id) || { addon_id: '', addon_name: '', addon_name_fr: '', category: 'appetizer', size: '', size_fr: '', price: '', diet: 'V', status: 'A', sort_order: setup.addons.length + 1 }; const i = (k, l, x = '') => `<label>${l}<input name="${k}" value="${esc(k === 'price' && !a[k] ? '' : a[k])}" ${x}></label>`;
    dlg.innerHTML = `<div class="dh"><h2>${id ? esc(a.addon_name) : 'New top-up'}</h2><button class="btn line" data-a="close">Close</button></div><form class="db" id="topForm" data-id="${a.addon_id}"><div class="grid">${i('addon_name', 'Name (English)', 'maxlength="100" required')}${i('addon_name_fr', 'Name (French)', 'maxlength="100"')}${i('size', 'Size (English)', 'maxlength="40" placeholder="500 g" required')}${i('size_fr', 'Size (French)', 'maxlength="40"')}${i('price', 'Price ($)', 'type="number" step="0.01" min="0.01" required')}<label>Course<select name="category">${Object.entries(TOPCAT).map(([k, v]) => `<option value="${k}"${a.category === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label><label>Type<select name="diet"><option value="V">Vegetarian</option><option value="N"${a.diet === 'N' ? ' selected' : ''}>Non-Vegetarian</option></select></label>${i('sort_order', 'Position on the page', 'type="number"')}</div><label class="tick"><input type="checkbox" name="status"${a.status === 'A' ? ' checked' : ''}>Show on the website</label><p class="err" id="topErr" role="alert"></p><div class="acts2"><button class="btn">Save top-up</button></div></form>`;
    dlg.showModal();
  }

  // ---- settings ----
  function drawSettings() {
    const s = setup.settings; const i = (k, t, type = 'text', x = '') => `<label>${t}<input name="${k}" type="${type}" value="${esc(s[k])}" ${x}></label>`; const c = (k, t) => `<label class="tick"><input type="checkbox" name="${k}"${s[k] === 'Y' ? ' checked' : ''}>${t}</label>`;
    view.innerHTML = `<form id="setForm"><div class="card"><h2>Ordering</h2>${c('ordering_open', 'Website is taking orders')}
        <div class="grid c3">${i('first_pickup', 'First pickup date', 'date')}${i('last_pickup', 'Last pickup date', 'date')}${i('max_orders_per_day', 'Most orders per day (0 = no limit)', 'number', 'min="0"')}${i('day_start', 'Pickup from', 'time')}${i('day_end', 'Pickup until', 'time')}${i('slot_minutes', 'Time step (minutes)', 'number', 'min="15"')}${i('notice_hours', 'Hours of notice needed', 'number', 'min="1"')}</div>
        <label style="margin-top:16px">Dates with no pickup<input name="closed_dates" value="${esc(s.closed_dates)}" placeholder="2026-12-25, 2027-01-01"></label><label style="margin-top:16px">Pickup address<input name="pickup_address" maxlength="300" value="${esc(s.pickup_address)}"></label></div>
      <div class="card"><h2>Offer and tax</h2><div class="grid c3">${i('offer_name', 'Offer name (English)')}${i('offer_name_fr', 'Offer name (French)')}${i('discount_pct', 'General discount (%), for packages with no holiday price', 'number', 'step="0.01" min="0" max="90"')}${i('gst_rate', 'GST (%)', 'number', 'step="0.001"')}${i('qst_rate', 'QST (%)', 'number', 'step="0.001"')}</div>${c('taxable', 'Add GST and QST on top of the prices')}</div>
      <div class="card"><h2>Contact</h2><div class="grid">${i('notify_email', 'New orders are e-mailed to')}${i('contact_email', 'E-mail shown to customers')}${i('phone', 'Phone shown to customers')}${i('whatsapp_number', 'WhatsApp number customers can write to (optional)')}</div></div>
      <p class="err" id="setErr" role="alert"></p><div class="acts2"><button class="btn">Save settings</button></div></form>`;
  }
  // ---- shell ----
  const TABS = [['orders', 'Orders', 'HOL_ORDERS'], ['kitchen', 'Kitchen sheet', 'HOL_ORDERS'], ['visitors', 'Visitors', 'HOL_ORDERS'], ['packages', 'Packages', 'HOL_SETUP'], ['dishes', 'Dishes', 'HOL_SETUP'], ['topups', 'Top-ups', 'HOL_SETUP'], ['settings', 'Pickup, offer and contact', 'HOL_SETUP']];
  function draw() {
    $('tabs').innerHTML = TABS.filter((t) => can(t[2])).map(([k, t]) => `<button data-tab="${k}"${k === tab ? ' aria-current="page"' : ''}>${t}</button>`).join('');
    const w = []; const go = 'Ask your website team to finish the setup.';
    if (data) {
      if (data.payment_mode === 'off') w.push(`Online payment is not set up, so customers cannot order yet. ${go}`); else if (data.payment_mode !== 'live') w.push('Test mode: payments are practice only and no real money is received.');
      if (!data.email_ready) w.push(`E-mails are not being sent. ${go}`);
    }
    $('status').innerHTML = w.map((x) => `<p>${x}</p>`).join('');
    ({ orders: drawOrders, kitchen: drawKitchen, visitors: drawVisitors, packages: drawPackages, dishes: drawDishes, topups: drawTopups, settings: drawSettings })[tab]();
  }
  async function start() {
    $('login').hidden = true; $('app').hidden = false; $('who').innerHTML = `<span>${esc(me.user_name || me.user_id)}</span><a href="./" target="_blank">See website</a><button data-a="out">Sign out</button>`;
    const first = TABS.find((t) => can(t[2]));
    if (!first) { signOut(); $('loginErr').textContent = 'Your login has no access to holiday orders. Ask an admin to add it in Role Master.'; return; }
    if (!can(TABS.find((t) => t[0] === tab)[2])) tab = first[0];
    view.innerHTML = '<p class="empty">Loading…</p>';
    if (can('HOL_ORDERS')) data = await api('api/admin/orders');
    if (can('HOL_SETUP')) setup = await api('api/admin/setup');
    draw();
  }
  const reloadSetup = async (msg) => { setup = await api('api/admin/setup'); if (dlg.open) dlg.close(); toast(msg); draw(); };
  const acts = {
    visitRefresh: () => loadVisitors(),
    out: signOut, close: () => dlg.close(), print: () => window.print(), csv, refresh: async () => { data = await api('api/admin/orders'); draw(); toast('Orders are up to date'); },
    st: (b) => { if (b.dataset.v === 'X' && !window.confirm('Cancel this order? The customer is not told automatically, and the money has to be refunded in Stripe.')) return null; return change({ status: b.dataset.v }, `Order is now ${STATUS[b.dataset.v].toLowerCase()}`); },
    refund: () => change({ refunded: true }, 'Marked as refunded'),
    saveOrder: () => change({ pickup_date: $('o-date').value, pickup_time: $('o-time').value, staff_note: $('o-note').value }, 'Changes saved'),
    wa: () => change({ whatsapp_opened: true }, 'WhatsApp is open. Press send there.'),
    send: async (b) => { const r = await api('api/admin/resend', { order_no: dlg.dataset.no, channel: b.dataset.v }); data = await api('api/admin/orders'); openOrder(dlg.dataset.no); toast(r.result === 'sent' ? 'Sent' : `Could not send (${r.result.replace(/^not sent: /, '')})`); },
    editPack: (b) => editPack(b.dataset.id),
    sold: async (b) => { const d = setup.dishes.find((x) => x.dish_id === b.dataset.id); await api('api/admin/dish', { ...d, status: d.status === 'A' ? 'S' : 'A' }); await reloadSetup(d.status === 'A' ? `${d.dish_name} is sold out` : `${d.dish_name} is available`); },
    costly: async (b) => { const d = setup.dishes.find((x) => x.dish_id === b.dataset.id); const y = window.scrollY; await api('api/admin/dish', { ...d, costly: d.costly === 'Y' ? 'N' : 'Y' }); await reloadSetup(d.costly === 'Y' ? `${d.dish_name} is a normal dish` : `${d.dish_name} is marked costly`); window.scrollTo(0, y); },
    editTop: (b) => editTop(b.dataset.id),
    rename: (b) => { const d = setup.dishes.find((x) => x.dish_id === b.dataset.id); dlg.innerHTML = `<div class="dh"><h2>Rename dish</h2><button class="btn line" data-a="close">Close</button></div><form class="db" id="nameForm" data-id="${esc(d.dish_id)}"><label>Name (English)<input name="dish_name" maxlength="100" value="${esc(d.dish_name)}" required></label><label style="margin-top:14px">Name (French)<input name="dish_name_fr" maxlength="100" value="${esc(d.dish_name_fr)}" required></label><p class="err" id="nameErr" role="alert"></p><div class="acts2"><button class="btn">Save names</button></div></form>`; dlg.showModal(); },
  };
  document.addEventListener('click', async (ev) => {
    const t = ev.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; if (tab === 'visitors') visit = null; if (data && 'orders kitchen'.includes(tab)) api('api/admin/orders').then((d) => { data = d; draw(); }).catch((e) => toast(e.message)); return draw(); }
    const b = ev.target.closest('[data-a]');
    if (b) { b.disabled = true; try { await acts[b.dataset.a](b); } catch (e) { toast(e.message); } finally { b.disabled = false; } return null; }
    const o = ev.target.closest('tr[data-no]'); if (o) openOrder(o.dataset.no); return null;
  });
  document.addEventListener('keydown', (ev) => { const o = ev.target.closest && ev.target.closest('tr[data-no]'); if (o && ev.key === 'Enter') openOrder(o.dataset.no); });
  document.addEventListener('input', (ev) => { if (ev.target.id === 'f-q') { flt.q = ev.target.value; drawList(filtered()); } });
  document.addEventListener('change', (ev) => { const { id, value } = ev.target; if (id === 'f-show') { flt.show = value; drawList(filtered()); } if (id === 'f-date') { flt.date = value; drawList(filtered()); } if (id === 'visitDays') { visitDays = Number(value); loadVisitors().catch((e) => toast(e.message)); } if (id === 'k-date') { kitDate = value; drawKitchen(); } });
  document.addEventListener('submit', async (ev) => {
    ev.preventDefault(); const f = ev.target; const v = Object.fromEntries(new FormData(f)); const btn = f.querySelector('.acts2 .btn, .btn:last-of-type'); btn.disabled = true;
    const box = { loginForm: 'loginErr', packForm: 'packErr', setForm: 'setErr', nameForm: 'nameErr', topForm: 'topErr' }[f.id]; if (box) $(box).textContent = '';
    try {
      if (f.id === 'loginForm') {
        const r = await api('../login', { user: { user_id: $('uid').value.trim(), pwd: $('pwd').value } });
        if (r.user.must_change_pwd) throw new Error('You have a temporary password. Sign in to the staff app and choose a new one first.');
        token = r.token; me = { user_id: r.user.user_id, user_name: r.user.user_name, user_type: r.user.user_type, screens: r.user.screens }; try { sessionStorage.setItem(TOKEN, JSON.stringify({ token, me })); } catch (e) { /* */ }
        $('pwd').value = ''; await start();
      } else if (f.id === 'packForm') {
        const menu = { V: [], N: [] }; f.querySelectorAll('.course').forEach((c) => { const choose = Number(c.querySelector('[data-f=choose]').value); if (choose > 0) menu[c.dataset.diet].push({ key: c.dataset.key, label: c.querySelector('[data-f=label]').value, label_fr: c.querySelector('[data-f=label_fr]').value, choose, dishes: [...c.querySelectorAll('.ticks input:checked')].map((x) => x.value), mode: c.querySelector('[data-f=mode]').value }); });
        const old = setup.packages.find((x) => x.package_id === f.dataset.id);
        await api('api/admin/package', { ...v, tagline: old ? old.tagline : '', package_id: f.dataset.id, status: v.status ? 'A' : 'I', menu }); await reloadSetup('Package saved');
      } else if (f.id === 'dishForm') { await api('api/admin/dish', { ...v, status: 'A' }); await reloadSetup('Dish added');
      } else if (f.id === 'priceForm') {
        const list = Object.entries(v).filter(([, p]) => p !== ''); if (!list.length) throw new Error('Type at least one price first.');
        let n = 0;
        try { for (const [id, p] of list) { await api('api/admin/addon', { ...setup.addons.find((x) => String(x.addon_id) === id), price: p }); n += 1; } } finally { if (n) await reloadSetup(n === 1 ? '1 top-up is now on the website' : `${n} top-ups are now on the website`); }
      } else if (f.id === 'topForm') { await api('api/admin/addon', { ...v, addon_id: f.dataset.id, status: v.status ? 'A' : 'I' }); await reloadSetup('Top-up saved');
      } else if (f.id === 'nameForm') { await api('api/admin/dish', { ...setup.dishes.find((x) => x.dish_id === f.dataset.id), ...v }); await reloadSetup('Dish renamed');
      } else if (f.id === 'setForm') { ['ordering_open', 'taxable'].forEach((k) => { v[k] = v[k] ? 'Y' : 'N'; }); await api('api/admin/settings', v); await reloadSetup('Settings saved'); }
    } catch (e) { if (box) { $(box).textContent = e.message; $(box).scrollIntoView({ block: 'center' }); } else toast(e.message); } finally { btn.disabled = false; }
  });
  setInterval(() => { if (token && data && !dlg.open && tab === 'orders' && document.visibilityState === 'visible' && !/^(INPUT|SELECT)$/.test(document.activeElement.tagName)) api('api/admin/orders').then((d) => { data = d; draw(); }).catch(() => {}); }, 60000);
  if (token) start().catch((e) => { toast(e.message); }); else $('login').hidden = false;
})();
