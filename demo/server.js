// A tiny shop to try PulseView on: node demo/server.js, then open http://localhost:4173
import { createHash } from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const PAGE = `<!doctype html><meta charset="utf-8"><title>Demo shop</title>
<style>body{font:16px system-ui;max-width:560px;margin:40px auto}button,input{font:inherit;padding:8px 12px;margin:4px 4px 4px 0}pre{background:#8882;padding:12px}</style>
<h1>Demo shop</h1>
<p><button id="add">Add coffee</button><button id="save">Save cart</button><button id="coupon">Apply coupon</button><button id="late">Slow refresh</button><button id="idle">Do nothing</button></p>
<form id="login"><input name="user" placeholder="Email"><input name="password" type="password" placeholder="Password"><button>Sign in</button></form>
<input id="search" placeholder="Search products">
<pre id="out"></pre>
<script type="module">
const api = async (method, url, body) => {
  const r = await fetch(url, { method, headers: body && { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return r.json();
};
const cart = async () => { out.textContent = JSON.stringify(await api('GET', '/api/cart'), null, 2); };
add.onclick = async function addCoffee() { await api('POST', '/api/cart/items', { sku: 'coffee', qty: 1 }); await cart(); };
save.addEventListener('click', async function saveCart() { await api('PUT', '/api/cart', { note: 'gift' }); await Promise.all([cart(), api('GET', '/api/recommendations'), api('GET', '/api/recommendations')]); });
coupon.addEventListener('click', async () => { await api('POST', '/api/coupon', { code: 'SPRING' }); });
late.addEventListener('click', () => setTimeout(cart, 2500));
login.addEventListener('submit', async (e) => { e.preventDefault(); await api('POST', '/api/login', Object.fromEntries(new FormData(login))); });
let timer; search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => api('GET', '/api/products?q=' + search.value), 300); });
setInterval(() => api('GET', '/api/notifications'), 1500);
cart();
</script>`;

const STRICT = `<!doctype html><meta charset="utf-8"><title>Strict page</title>
<button id="prop">Prop</button><button id="removed">Removed</button><a id="link" href="/">Go to shop</a>
<script nonce="demo">
const prop = document.getElementById('prop'), gone = () => fetch('/api/cart');
prop.onclick = async () => { await fetch('/api/cart'); };
removed.addEventListener('click', gone); removed.removeEventListener('click', gone);
</script>`;

// Unusual requests, for testing capture. The iframe is cross-origin: localhost and 127.0.0.1 are different sites.
const LAB = `<!doctype html><meta charset="utf-8"><title>Capture lab</title><h1>Capture lab</h1>
<button id="slow">Slow</button><button id="big">Big upload</button><button id="broken">Server error</button>
<button id="hop">Redirect</button><button id="work">Worker</button><button id="query">Query</button>
<p><iframe id="frame" width="400" height="80"></iframe></p>
<script>
frame.src = location.href.replace(location.hostname, location.hostname === 'localhost' ? '127.0.0.1' : 'localhost').replace('/lab', '/frame');
const json = { 'content-type': 'application/json' };
const worker = new Worker('/worker.js');
slow.onclick = () => fetch('/api/slow');
big.onclick = () => fetch('/api/upload', { method: 'POST', headers: json, body: JSON.stringify({ marker: 'big-body', fill: 'x'.repeat(400000) }) });
broken.onclick = () => fetch('/api/broken', { method: 'PUT', headers: json, body: '{"a":1}' });
hop.onclick = () => fetch('/api/old');
work.onclick = () => worker.postMessage(1);
query.onclick = () => fetch('/api/products?q=tea&page=2');
</script>`;
const FRAME = `<!doctype html><meta charset="utf-8"><title>Widget</title><button id="pay">Pay in iframe</button>
<script>pay.onclick = async () => { await fetch('/api/pay', { method: 'POST', body: '{"amount":5}' }); };</script>`;

// JSON in the forms real servers send it. The profile changes on every read.
const DATA = `<!doctype html><meta charset="utf-8"><title>Data lab</title><h1>Data lab</h1>
<button id="read">Read profile</button><button id="save1">Save blue</button><button id="save2">Save green</button>
<button id="lines">JSON lines</button><button id="guard">Guarded JSON</button><button id="bad">Broken JSON</button>
<script>
const put = (theme, extra) => fetch('/api/v1/profile/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ theme, ...extra }) });
read.onclick = () => fetch('/api/v1/profile');
save1.onclick = () => put('blue', { beta: true });
save2.onclick = () => put('green', { size: 12 });
for (const id of ['lines', 'guard', 'bad']) document.getElementById(id).onclick = () => fetch('/api/' + id);
</script>`;
const PROFILES = [
  '{"id":9007199254740993,"name":"Ada","city":"London","tags":["b","c"]}',
  '{"id":9007199254740992,"name":"Ada L","tags":["a","b","c"],"plan":{"tier":"pro"}}',
];
const RAW = {
  '/api/lines': ['application/x-ndjson', '{"n":1}\n{"n":2}\n'],
  '/api/guard': ['application/json', ")]}',\n{\"safe\":true}"],
  '/api/bad': ['application/json', '{"password":"leak-me","open":'],
};

// One click makes a known mix of traffic, so the dashboard's numbers can be checked.
const TRAFFIC = `<!doctype html><meta charset="utf-8"><title>Traffic lab</title><h1>Traffic lab</h1>
<button id="mix">Make traffic</button><button id="more">Read products</button>
<script>
const json = { 'content-type': 'application/json' };
let n = 0;
const products = () => fetch('/api/products?q=' + n++);
more.onclick = products;
mix.onclick = async () => {
  await Promise.all([products(), products(), products(), products(), products(), products()]);
  await fetch('/api/recommendations?a'); await fetch('/api/recommendations?b');
  for (let i = 0; i < 3; i++) await fetch('/api/coupon', { method: 'POST', headers: json, body: '{"code":"X"}' });
  await fetch('/api/broken', { method: 'PUT', headers: json, body: '{}' });
  await fetch('/api/dropped').catch(() => {});
};
</script>`;

// Interactions that are hard to explain from the network alone.
const ACTIONS = `<!doctype html><meta charset="utf-8"><title>Action lab</title><h1>Action lab</h1>
<form id="signup"><label>Email <input name="email" type="email" required></label> <label>Secret word <input name="secret" type="password"></label>
<input type="hidden" name="csrf" value="x"><button id="join">Join</button></form>
<button id="inline" onclick="fetch('/api/products?q=inline')">Inline handler</button><button id="boom">Crash</button>
<button id="late">Crash later</button><button id="route">Open orders</button><button id="chain">Checkout</button>
<form id="classic" method="post" action="/thanks"><input name="note" value="hello"><button id="post">Send note</button></form>
<script>
const send = (method, url, body) => fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
signup.addEventListener('submit', async (e) => { e.preventDefault(); await send('POST', '/api/login', { email: 'x' }); history.pushState({}, '', '/welcome'); });
boom.addEventListener('click', function showTotal() { undefined.total; });
late.addEventListener('click', async () => { const r = await fetch('/api/cart'); (await r.json()).missing.total; });
route.addEventListener('click', () => history.pushState({}, '', '/orders?page=2'));
chain.addEventListener('click', async () => {
  await send('PUT', '/api/cart', { note: String(Date.now()) });
  await Promise.all([fetch('/api/cart'), fetch('/api/recommendations')]);
  setTimeout(() => fetch('/api/products?q=after'), 400);
});
</script>`;
// One order: a value passed on, a wait nobody needs, one call per product. "New version" changes the behaviour.
const SHOP = `<!doctype html><meta charset="utf-8"><title>Shop lab</title><h1>Shop lab</h1>
<button id="order">Place order</button> <button id="stock">Check stock</button>
<label><input type="checkbox" id="version"> New version of the code</label>
<script>
const get = async (url) => (await fetch(url)).json();
version.checked = localStorage.version === 'new';
version.onchange = () => { localStorage.version = version.checked ? 'new' : ''; };
order.onclick = async () => {
  const r = await fetch('/api/shop/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"sku":"coffee"}' });
  const { id } = await r.json();
  const o = await get('/api/shop/orders/' + id);
  await get('/api/shop/rates');
  await Promise.all(o.lines.map((l) => get('/api/shop/products/' + l.productId)));
  if (!version.checked) fetch('/api/shop/audit', { method: 'POST', body: '{}' });
};
stock.onclick = () => get('/api/shop/stock' + (version.checked ? '?v=2' : ''));
</script>`;
// Twenty quick requests per click, for measuring speed.
const LOAD = `<!doctype html><meta charset="utf-8"><title>Load lab</title><h1>Load lab</h1><button id="burst">Burst</button> <span id="done">0</span>
<script>
let n = 0, finished = 0;
burst.onclick = async () => {
  await Promise.all(Array.from({ length: 20 }, () => fetch('/api/tick/' + (n++ % 40) + '?n=' + n).then((r) => r.json())));
  done.textContent = ++finished;
};
</script>`;
const ROWS = Array.from({ length: 20 }, (_, id) => ({ id, name: 'Row ' + id, tags: ['a', 'b'], nested: { ok: true } }));
const THANKS = '<!doctype html><meta charset="utf-8"><title>Thanks</title><h1>Thanks</h1>';

// Patterns PulseView should flag, an API that changes, GraphQL and a WebSocket.
const WASTE = `<!doctype html><meta charset="utf-8"><title>Waste lab</title><h1>Waste lab</h1>
<button id="twice">Pay twice</button> <button id="list">Open the list</button> <button id="poll">Poll 5 times</button>
<button id="read">Read account</button> <button id="change">Change the API</button>
<button id="gql">GraphQL query</button> <button id="gqlbad">GraphQL error</button> <button id="chat">Chat</button> <button id="rename">Rename item</button> <button id="remove">Delete item</button> <button id="removetwice">Delete twice</button> <span id="out"></span>
<script>
const send = (method, url, body) => fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
twice.onclick = () => { send('POST', '/api/pay', { amount: 5 }); send('POST', '/api/pay', { amount: 5 }); };
list.onclick = async () => { const { ids } = await (await fetch('/api/items')).json(); await Promise.all(ids.map((id) => fetch('/api/items/' + id))); };
poll.onclick = () => { let n = 0; const ask = () => { fetch('/api/notifications'); if (++n < 5) setTimeout(ask, 600); }; ask(); };
read.onclick = async () => { const r = await fetch('/api/account'); out.textContent = r.status + ' ' + JSON.stringify(await r.json()); };
change.onclick = () => send('PUT', '/api/version', { version: 2 });
rename.onclick = () => send('PATCH', '/api/items/11', { name: 'Tea', password: 'patch-secret' });
remove.onclick = async () => { await send('DELETE', '/api/items/11'); await fetch('/api/items'); };
removetwice.onclick = () => { fetch('/api/items/11', { method: 'DELETE' }); fetch('/api/items/11', { method: 'DELETE' }); };
gql.onclick = () => send('POST', '/graphql', { query: 'query Cart { cart { total } }' });
gqlbad.onclick = () => send('POST', '/graphql', { operationName: 'Pay', query: 'mutation Pay { pay }' });
chat.onclick = () => { const s = new WebSocket('ws://' + location.host + '/chat'); s.onopen = () => s.send(JSON.stringify({ say: 'hello', token: 'socket-secret' })); s.onmessage = () => setTimeout(() => s.close(), 100); };
</script>`;

// APIs of known speed. "New release" makes one of them slower, as a careless change would.
const SPEED = `<!doctype html><meta charset="utf-8"><title>Speed lab</title><h1>Speed lab</h1>
<button id="visit">Use the shop</button><button id="release">New release: slower orders</button><p id="out"></p>
<script>
const get = (p) => fetch('/api/speed/' + p).then((r) => r.text());
let slow = false;
release.onclick = () => { slow = !slow; release.textContent = slow ? 'Undo the release' : 'New release: slower orders'; };
visit.onclick = async () => {
  out.textContent = 'Loading';
  await Promise.all([get('status'), get('search'), get('report'), get('export')]);
  for (let i = 0; i < 4; i++) await get('orders' + (slow ? '?release=2' : ''));
  out.textContent = 'Done';
};
</script>`;
const ACCOUNTS = { 1: { id: 7, name: 'Ada', plan: 'free' }, 2: { id: '7', name: 'Ada', role: 'admin' } };

/** Just enough of a WebSocket to answer short text messages with the same text. */
function echo(req, socket) {
  const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.on('error', () => {});
  socket.on('data', (d) => {
    if ((d[0] & 15) !== 1) { socket.end(Buffer.from([0x88, 0])); return; }
    const size = d[1] & 127, mask = d.subarray(2, 6), text = Buffer.from(d.subarray(6, 6 + size).map((b, i) => b ^ mask[i % 4]));
    socket.write(Buffer.concat([Buffer.from([0x81, size]), text]));
  });
}

export function createDemo() {
  let version = 1;
  let reads = 0;
  const cart = { total: 0, items: [] };
  const routes = {
    'GET /api/cart': () => [60, cart],
    'POST /api/cart/items': () => {
      const item = cart.items[0];
      if (item) item.qty++; else cart.items.push({ id: 1, sku: 'coffee', qty: 1 });
      cart.total += 12;
      return [140, { ok: true }];
    },
    'PUT /api/cart': (b) => { cart.note = b.note; return [420, { ok: true }]; },
    'GET /api/recommendations': () => [700, [{ id: 7, name: 'Filter papers' }]],
    'POST /api/coupon': () => [90, { error: 'Coupon expired' }, 422],
    'POST /api/login': () => [200, { user: 'demo', token: 'super-secret-token' }],
    'GET /api/products': () => [110, [{ id: 1, name: 'Coffee' }]],
    'GET /api/slow': () => [2500, { ok: true }],
    'POST /api/upload': (b) => [50, { received: b.fill.length }],
    'PUT /api/broken': () => [40, { error: 'Something broke' }, 500],
    'GET /api/from-worker': () => [40, { ok: true }],
    'POST /api/pay': () => [120, { paid: 5 }],
    'PUT /api/v1/profile/settings': (b) => [40, { saved: b.theme }],
    'GET /api/items': () => [60, { ids: [11, 12, 13, 14, 15, 16] }],
    'GET /api/account': () => [40, ACCOUNTS[version]],
    'PATCH /api/items/11': (b) => [70, { id: 11, name: b.name }],
    'DELETE /api/items/11': () => [90, null, 204],
    'PUT /api/version': (b) => { version = b.version; return [20, { ok: true }]; },
    'POST /graphql': (b) => [40, b.operationName === 'Pay' ? { errors: [{ message: 'Card declined' }] } : { data: { cart: { total: 12 } } }],
    'GET /api/notifications': () => [25, { unread: 0 }],
  };
  const server = http.createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/') { res.setHeader('content-type', 'text/html'); res.end(PAGE); return; }
    const pages = { '/lab': LAB, '/frame': FRAME, '/data': DATA, '/traffic': TRAFFIC, '/actions': ACTIONS, '/thanks': THANKS, '/load': LOAD, '/shop': SHOP, '/waste': WASTE, '/speed': SPEED };
    if (path.startsWith('/api/tick/')) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ at: req.url, rows: ROWS })); return; }
    if (path === '/api/dropped') { req.socket.destroy(); return; }
    if (pages[path]) { res.setHeader('content-type', 'text/html'); res.end(pages[path]); return; }
    const raw = path === '/api/v1/profile' ? ['application/json', PROFILES[Math.min(reads++, 1)]] : RAW[path];
    if (raw) { res.writeHead(200, { 'content-type': raw[0] }).end(raw[1]); return; }
    if (req.method === 'GET' && /^\/api\/items\/\d+$/.test(path)) { setTimeout(() => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: Number(path.split('/')[3]), name: 'Item' })), 50); return; }
    if (path === '/worker.js') { res.setHeader('content-type', 'text/javascript'); res.end("onmessage = () => fetch('/api/from-worker');"); return; }
    if (path === '/api/old') { res.writeHead(302, { location: '/api/products' }).end(); return; }
    if (path === '/strict') { // no eval, no inline handlers allowed beyond the nonce
      res.setHeader('content-type', 'text/html');
      res.setHeader('content-security-policy', "default-src 'self'; script-src 'nonce-demo'");
      res.end(STRICT); return;
    }
    if (path.startsWith('/api/shop/')) {
      const [, , , what, id] = path.split('/');
      const answer = {
        orders: id ? [180, { id: Number(id), lines: [7001, 7002, 7003, 7004, 7005].map((productId) => ({ productId })) }] : [240, { id: 8123, state: 'new' }],
        rates: [220, { eur: 1.08 }], products: [70, { id: Number(id), name: `Product ${id}` }], audit: [20, { ok: true }],
        stock: req.url.includes('v=2') ? [40, { left: '12' }] : [40, { left: 12 }],
      }[what];
      setTimeout(() => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer[1])), answer[0]);
      return;
    }
    if (path === '/api/speed/export') { // answers at once, but takes long to download
      res.writeHead(200, { 'content-type': 'text/csv' });
      for (let i = 0; i < 6; i++) { res.write('row,value\n'.repeat(5000)); await new Promise((r) => setTimeout(r, 100)); }
      res.end(); return;
    }
    if (path.startsWith('/api/speed/')) {
      const delay = { status: 15, search: 400, report: 1300, orders: req.url.includes('release=2') ? 450 : 60 }[path.split('/')[3]];
      setTimeout(() => res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}'), delay ?? 0);
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const route = routes[`${req.method} ${path}`];
    if (!route) { res.writeHead(404).end(); return; }
    const [delay, json, status = 200] = route(body && JSON.parse(body));
    const text = status === 204 ? undefined : JSON.stringify(json);
    setTimeout(() => res.writeHead(status, { 'content-type': 'application/json' }).end(text), delay);
  });
  server.on('upgrade', echo);
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  createDemo().listen(4173, '127.0.0.1', () => console.log('Demo shop: http://localhost:4173'));
}
