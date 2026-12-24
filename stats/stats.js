/* Visitor counter for Thanjai websites. Add one line before </body> (site = a key of SITES in stats/app.js):
     <script async src="https://pm.thanjaicaterers.com/v1/track/stats.js" data-site="holiday"></script>
   Counts one "visit" per browser tab. Pages can add steps: window.visitStats && visitStats('choose', 'MINI-V').
   No cookies, no names, nothing the visitor typed. Links can say where they were shared: ?src=video
   To leave your own phone or computer out: open the page once with ?nocount=1 (?nocount=0 counts it again). */
(function () {
  var me = document.currentScript; if (!me || window.visitStats) return;
  var site = me.getAttribute('data-site'); var url = new URL('.', me.src).href.replace(/\/$/, '');
  var q = new URLSearchParams(location.search); var seen = {};
  try { if (q.get('nocount') === '1') localStorage.setItem('thanjai-nocount', '1'); if (q.get('nocount') === '0') localStorage.removeItem('thanjai-nocount'); if (localStorage.getItem('thanjai-nocount')) { window.visitStats = function () {}; return; } } catch (e) { /* storage off: count */ }
  function once(k) { k = 'thanjai-stats-' + site + '-' + k; if (seen[k]) return false; seen[k] = 1; try { if (sessionStorage.getItem(k)) return false; sessionStorage.setItem(k, '1'); } catch (e) { /* storage off */ } return true; }
  function send(event, detail) {
    try {
      if (!once(event + (detail || ''))) return;
      var from = ''; try { from = new URL(document.referrer).host; } catch (e) { /* opened directly */ }
      var body = JSON.stringify({ site: site, event: event, detail: detail || '', lang: document.documentElement.lang || '', src: q.get('src') || '', from: from === location.host ? 'same:' + from : from });
      if (!(navigator.sendBeacon && navigator.sendBeacon(url, body))) fetch(url, { method: 'POST', body: body, keepalive: true, mode: 'no-cors' }).catch(function () {});
    } catch (e) { /* counting must never disturb the page */ }
  }
  window.visitStats = send;
  if (document.prerendering) document.addEventListener('prerenderingchange', function () { send('visit'); }, { once: true }); else send('visit');
}());
