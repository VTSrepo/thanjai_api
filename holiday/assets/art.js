// Drawings: the snowflake kolam (sikku kolam loops around dots, in six arms) and the brass tiffin carriers.
(function () {
  const P = (n) => n.toFixed(1);
  // a chain of loops between x0 and x1: two mirrored waves that cross between the dots
  const chain = (x0, cells, len, w, taper) => {
    const pts = (sign) => {
      const a = [];
      for (let i = 0; i <= cells * 24; i++) { const t = i / 24; const cell = Math.min(cells - 1, Math.floor(t)); a.push(`${P(x0 + t * len)} ${P(sign * (cell % 2 ? -1 : 1) * Math.sin((t - cell) * Math.PI) * w * (1 - taper * t / cells))}`); }
      return a;
    };
    return `M${pts(1).join('L')}L${pts(-1).reverse().join('L')}Z`;
  };
  const dots = (x0, cells, len, r) => Array.from({ length: cells }, (_, i) => `<circle cx="${P(x0 + (i + 0.5) * len)}" cy="0" r="${r}"/>`).join('');
  window.kolam = () => {
    const branch = (x, cells, len, w) => [60, -60].map((a) => `<g transform="translate(${x} 0) rotate(${a})"><path pathLength="1" d="${chain(0, cells, len, w, 0.25)}"/><g class="dots">${dots(0, cells, len, 3)}</g></g>`).join('');
    const arm = `<path pathLength="1" d="${chain(62, 5, 42, 17, 0.2)}"/><g class="dots">${dots(62, 5, 42, 3.6)}</g>${branch(146, 2, 32, 11)}${branch(188, 2, 25, 9)}${branch(104, 1, 34, 11)}`;
    let petals = 'M';
    for (let i = 0; i <= 360; i++) { const t = i * Math.PI / 180; const r = 41 + 21 * Math.cos(6 * t); petals += `${i ? 'L' : ''}${P(r * Math.cos(t))} ${P(r * Math.sin(t))}`; }
    let inner = 'M';
    for (let i = 0; i <= 360; i++) { const t = i * Math.PI / 180; const r = 41 - 21 * Math.cos(6 * t); inner += `${i ? 'L' : ''}${P(r * Math.cos(t))} ${P(r * Math.sin(t))}`; }
    return `<svg viewBox="-285 -285 570 570" class="kolam"><g class="line"><path pathLength="1" d="${petals}Z"/><path pathLength="1" d="${inner}Z"/>${[0, 60, 120, 180, 240, 300].map((a) => `<g transform="rotate(${a - 90})">${arm}</g>`).join('')}</g>
      <g class="dots">${[0, 60, 120, 180, 240, 300].map((a) => `<circle r="3.2" cx="${P(46 * Math.cos((a - 90) * Math.PI / 180))}" cy="${P(46 * Math.sin((a - 90) * Math.PI / 180))}"/><circle r="3.2" cx="${P(44 * Math.cos((a - 60) * Math.PI / 180))}" cy="${P(44 * Math.sin((a - 60) * Math.PI / 180))}"/>`).join('')}<circle r="5"/></g></svg>`;
  };

  let uid = 0;
  // tiers 2..7; w = half width of the carrier
  window.tiffin = (tiers) => {
    const id = `b${uid++}`; const h = 27; const w = 40 + tiers * 2.6; const H = tiers * h; const top = -H; const lid = 20;
    let s = '';
    for (let i = 0; i < tiers; i++) {
      const y = -H + i * h;
      s += `<path d="M${-w} ${y + 3}h${2 * w}v${h - 9}q0 6-7 6h${-2 * w + 14}q-7 0-7-6z" fill="url(#${id})"/><rect x="${-w - 3}" y="${y - 1}" width="${2 * w + 6}" height="5.5" rx="2.7" fill="#f6d995"/><path d="M${-w + 1} ${y + 5.5}h${2 * w - 2}" stroke="#6d4210" stroke-opacity=".45" stroke-width="1.6"/><path d="M${-w * 0.62} ${y + 8}v${h - 14}" stroke="#fff6da" stroke-width="4" stroke-linecap="round" opacity=".6"/>`;
    }
    const f = w + 8;
    return `<svg viewBox="${-f - 8} ${top - 62} ${2 * f + 16} ${H + 68}" style="--tiers:${tiers}"><defs><linearGradient id="${id}"><stop offset="0" stop-color="#8b5718"/><stop offset=".2" stop-color="#e9bd62"/><stop offset=".45" stop-color="#d29a3a"/><stop offset=".8" stop-color="#b57a25"/><stop offset="1" stop-color="#74450f"/></linearGradient></defs>
      <path d="M${-f} 1V${top - 22}Q${-f} ${top - 46} ${-f + 24} ${top - 46}H${f - 24}Q${f} ${top - 46} ${f} ${top - 22}V1" fill="none" stroke="#c08a30" stroke-width="5.5"/><rect x="-19" y="${top - 52}" width="38" height="11" rx="5.5" fill="#f0cb7c"/>
      ${s}<path d="M${-w} ${top}q0-${lid} ${w * 0.7}-${lid}h${w * 0.6}q${w * 0.7} 0 ${w * 0.7} ${lid}z" fill="url(#${id})"/><rect x="-7" y="${top - lid - 8}" width="14" height="9" rx="4" fill="#f0cb7c"/><rect x="${-f - 5}" y="-1" width="${2 * f + 10}" height="6" rx="3" fill="#e2b257"/></svg>`;
  };
})();
