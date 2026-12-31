/** A made-up recording for trying PulseView without a website. It uses the same code as a real one. */
import { Session } from './session.js';

export function sampleSession(now = Date.now()) {
  const s = new Session();
  const origin = 'https://shop.example';
  s.page = { actionId: null, origin, until: 0 };
  let n = 0, t = now - 52000;
  const act = (kind, label, where, more = {}) => {
    const id = (++n).toString(16).padStart(8, '0');
    s.addAction({ id, kind, label, where, at: t, last: t, page: '/', ...more });
    return id;
  };
  const call = (traceId, method, path, wait, duration, status, json, body, error) => {
    const headers = method === 'GET' ? {} : { 'Content-Type': 'application/json' };
    const r = s.addRequest({
      id: `demo${++n}`, method, url: origin + path, type: 'Fetch', at: t + wait, started: 0, status: null, duration: null, traceId, frames: [{ name: 'request', url: `${origin}/app.js`, line: 40 + n }],
      reqHeaders: { Accept: 'application/json', Authorization: '[hidden]', ...headers }, reqBody: body ? { json: body } : null, reqBodyNote: null,
    });
    if (status) Object.assign(r, { status, mime: 'application/json', resHeaders: { 'content-type': 'application/json' } });
    const before = Math.min(6, duration / 10), download = duration / 20;
    r.timing = { before, waiting: duration - before - download, download };
    s.finish(r, { duration, error });
    r.size = json ? JSON.stringify(json).length + 180 : 0;
    if (json) s.setResponse(r, { json });
    return r;
  };
  const products = (stock) => ({ items: [{ id: 41, name: 'Coffee', price: 12, stock }, { id: 42, name: 'Filter papers', price: 4, stock: 30 }], total: 2 });

  let a = act('load', '/', '');
  call(a, 'GET', '/api/me', 60, 90, 200, { id: 'user-5512', name: 'Demo', email: '[hidden]' });
  call(a, 'GET', '/api/products?page=1', 160, 340, 200, products(9));
  t += 7000; a = act('click', 'Add to cart', 'button#add');
  call(a, 'PUT', '/api/cart', 6, 180, 200, { id: 7741, items: 1, total: 12 }, { productId: 41, quantity: 1 });
  call(a, 'GET', '/api/products?page=1', 190, 150, 200, products(8));
  t += 2500; a = act('click', 'Change quantity', 'button#quantity');
  call(a, 'PATCH', '/api/cart/items/41', 5, 110, 200, { id: 41, quantity: 2 }, { quantity: 2 });
  t += 3500; a = act('click', 'Remove', 'button#remove');
  call(a, 'DELETE', '/api/cart/items/42', 5, 90, 204);
  t += 3000; a = act('click', 'Place order', 'button#order');
  call(a, 'POST', '/api/orders', 5, 420, 201, { id: 8123, status: 'new' }, { cartId: 7741 });
  call(a, 'GET', '/api/orders/8123', 430, 160, 200, { id: 8123, status: 'new', lines: [7001, 7002, 7003, 7004, 7005].map((productId) => ({ productId })) });
  call(a, 'GET', '/api/offers', 594, 610, 200, [{ code: 'TEA', percent: 10 }]);
  [7001, 7002, 7003, 7004, 7005].forEach((id, i) => call(a, 'GET', `/api/products/${id}`, 1208, 80 + i * 14, 200, { id, name: `Product ${id}`, price: i + 3 }));
  t += 9000; a = act('click', 'Apply coupon', 'button#coupon');
  call(a, 'POST', '/api/coupon', 4, 95, 422, { message: 'Coupon expired' }, { code: 'SPRING' });
  t += 5000; a = act('click', 'Monthly report', 'button#report');
  call(a, 'GET', '/api/report', 5, 1450, 500, { message: 'Report database is down' });
  t += 5000; a = act('click', 'Refresh stock', 'button#stock');
  call(a, 'GET', '/api/products?page=1', 4, 130, 200, { items: [{ id: 41, name: 'Coffee', price: '12.00', stock: 8 }, { id: 42, name: 'Filter papers', price: '4.00', stock: 30 }], total: 2 });
  t = now - 40000;
  for (let i = 0; i < 6; i++, t += 6000) call(null, 'GET', '/api/notifications', 0, i < 3 ? 35 + i : 150 + i * 20, 200, { unread: 0 });
  return { session: s, origin };
}
