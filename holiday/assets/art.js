// Drawings: the brass tiffin carriers and the Christmas tree with kolam garlands and snowflakes.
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

  // Christmas tree: green tiers with scalloped edges, kolam garlands, baubles, a star, and a tiffin among the gifts
  const swag = (half, y, sag, cells, w) => {
    const pt = (u, off) => { const x = -half + 2 * half * u; return `${P(x)} ${P(y + sag * (1 - (2 * u - 1) ** 2) + off)}`; };
    const side = (sign) => { const a = []; for (let i = 0; i <= cells * 14; i++) { const c = i / 14; const k = Math.min(cells - 1, Math.floor(c)); a.push(pt(c / cells, sign * (k % 2 ? -1 : 1) * Math.sin((c - k) * Math.PI) * w)); } return a; };
    const lights = Array.from({ length: cells }, (_, i) => { const u = (i + 0.5) / cells; const [x, yy] = pt(u, 0).split(' '); return `<circle class="light" cx="${x}" cy="${yy}" r="3.1" style="animation-delay:${-(i * 7 % 10) / 3}s"/>`; }).join('');
    return `<path class="garland" d="M${side(1).join('L')}L${side(-1).reverse().join('L')}Z"/>${lights}`;
  };
  const bauble = (x, y, r, c) => `<g transform="translate(${P(x)} ${P(y)})"><path d="M0 ${-r - 7}V${-r}" stroke="#f4d28a" stroke-width="2"/><rect x="-3.5" y="${-r - 3}" width="7" height="5" rx="1.5" fill="#f4d28a"/><circle r="${r}" fill="url(#bb-${c})"/><path d="M${-r + 1} ${r * 0.1}Q0 ${r * 0.62} ${r - 1} ${r * 0.1}" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="1.6"/></g>`;
  const gift = (x, w, h, c, d) => `<g transform="translate(${x} ${278 - h})"><rect width="${w}" height="${h}" fill="${c}"/><rect x="-4" y="-2" width="${w + 8}" height="${Math.round(h * 0.26)}" fill="${d}"/><rect x="${w / 2 - 6}" y="-2" width="12" height="${h + 2}" fill="#f4d28a"/><path d="M${w / 2} -3C${w / 2 - 30} -30 ${w / 2 - 34} 2 ${w / 2} -3C${w / 2 + 30} -30 ${w / 2 + 34} 2 ${w / 2} -3" fill="none" stroke="#f4d28a" stroke-width="5"/></g>`;
  window.xmasTree = () => {
    const tiers = [[-222, -92, 14, 92, 4], [-136, 8, 40, 136, 5], [-40, 112, 62, 180, 6], [60, 222, 84, 226, 7]]; // top y, bottom y, half width top / bottom, scallops
    const tier = ([y0, y1, a, b, n]) => {
      const s = 2 * b / n; let edge = '';
      for (let i = 0; i < n; i++) edge += `Q${P(b - s * (i + 0.5))} ${y1 + 24} ${P(b - s * (i + 1))} ${y1}`;
      return `<path d="M${-a} ${y0}Q0 ${y0 - 10} ${a} ${y0}Q${P(a + (b - a) * 0.42)} ${P(y0 + (y1 - y0) * 0.72)} ${b} ${y1}${edge}Q${P(-a - (b - a) * 0.42)} ${P(y0 + (y1 - y0) * 0.72)} ${-a} ${y0}Z" fill="url(#tr-g)" stroke="#e0ae4a" stroke-width="2.6" stroke-linejoin="round"/>`;
    };
    const hang = ([, y1, , b, n], k) => { const s = 2 * b / n; let o = ''; for (let i = 0; i <= n; i++) o += bauble(-b + s * i, y1 + 17, 9.5, ['r', 'g', 'w'][(i + k) % 3]); return o; };
    let star = ''; for (let i = 0; i < 10; i++) { const a = (i * 36 - 90) * Math.PI / 180; const r = i % 2 ? 15 : 37; star += `${i ? 'L' : 'M'}${P(r * Math.cos(a))} ${P(r * Math.sin(a))}`; }
    const flake = (x, y, s) => `<g class="flake" transform="translate(${x} ${y}) scale(${s})">${[0, 60, 120, 180, 240, 300].map((a) => `<g transform="rotate(${a})"><path d="${chain(16, 4, 34, 13, 0.25)}"/>${[60, -60].map((q) => `<path transform="translate(84 0) rotate(${q})" d="${chain(0, 1, 42, 11, 0)}"/>`).join('')}</g>`).join('')}</g>`;
    const ball = (id, a, b, c) => `<radialGradient id="bb-${id}" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="${a}"/><stop offset=".45" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></radialGradient>`;
    return `<svg viewBox="-290 -334 580 626" class="tree"><defs><linearGradient id="tr-g" x1="0" x2="1" y1="0" y2=".35"><stop offset="0" stop-color="#2c8a5c"/><stop offset=".5" stop-color="#12664a"/><stop offset="1" stop-color="#093f33"/></linearGradient>
      <radialGradient id="tr-h"><stop offset="0" stop-color="#f7d68c" stop-opacity=".5"/><stop offset="1" stop-color="#f7d68c" stop-opacity="0"/></radialGradient>${ball('r', '#ff9aa6', '#d2213f', '#7d0a20')}${ball('g', '#fff3cc', '#e6b04a', '#8d5a17')}${ball('w', '#fff', '#f3e6e9', '#b79aa2')}</defs>
      ${flake(-222, -186, 0.4)}${flake(226, -214, 0.31)}${flake(238, -40, 0.38)}${flake(-248, 22, 0.28)}
      <path d="M-24 215h48v44h-48z" fill="#6d4210"/><path d="M-52 246h104l-12 34h-80z" fill="#d29a3a"/><rect x="-58" y="240" width="116" height="10" rx="5" fill="#f4d28a"/>
      ${tiers.map((x, i) => [x, i]).reverse().map(([x, i]) => `${tier(x)}${hang(x, i)}`).join('')}
      ${swag(46, -140, 16, 5, 6)}${swag(82, -42, 24, 8, 7.5)}${swag(114, 58, 30, 11, 8)}${swag(150, 164, 34, 14, 8.5)}
      <circle cy="-250" r="78" fill="url(#tr-h)"/><path transform="translate(0 -250)" d="${star}Z" fill="#f4d28a" stroke="#fff3cc" stroke-width="2.5" stroke-linejoin="round"/>
      ${gift(-212, 74, 62, '#c3203c', '#e0445f')}${gift(-128, 54, 40, '#12664a', '#2c8a5c')}${gift(150, 78, 52, '#e6e0d2', '#fff')}<g transform="translate(103 279) scale(.62)">${tiffin(3).replace(/<svg[^>]*>/, '').replace('</svg>', '')}</g>
      <rect x="-250" y="278" width="500" height="5" rx="2.5" fill="#e0ae4a"/></svg>`;
  };
})();
