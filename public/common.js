const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$' + Number(n).toFixed(2);
const when = d => new Date(d).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const qs = k => new URLSearchParams(location.search).get(k);

async function api(method, url, body) {
  const res = await fetch(url, {
    method, credentials: 'same-origin',
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body || {})
  });
  let data = null;
  try { data = await res.json(); } catch (e) {  }
  if (!res.ok) { const err = new Error((data && data.error) || 'Something went wrong.'); err.status = res.status; throw err; }
  return data;
}
function flash(msg, kind = 'ok') {
  const box = document.getElementById('flash'); if (!box) return;
  box.innerHTML = `<div class="flash ${kind}" role="alert">${esc(msg)}</div>`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
async function run(fn) { try { await fn(); } catch (e) { flash(e.message, 'error'); } }
