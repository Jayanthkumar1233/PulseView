/** Requests in formats other tools understand. Masked values stay masked. Pure functions. */
import { stringify } from './api.js';
import { actionTitle, endpointName, ms } from './explain.js';
import { failureHelp, failureText, reasonOf } from './failure.js';
import { flowOf, whyNow } from './flow.js';
import { narrate } from './narrate.js';

const AUTOMATIC = /^(:|host$|connection$|content-length$|accept-encoding$|cookie$|origin$|referer$|user-agent$|sec-|dnt$|upgrade-insecure|pragma$|cache-control$|accept-language$|x-devtools)/i;
/** Headers the page chose, without those a browser adds by itself. */
export const ownHeaders = (headers = {}) => Object.entries(headers).filter(([k]) => !AUTOMATIC.test(k));
const typeOf = (headers = {}) => Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';

/** The body as it was sent, apart from masked values and spacing. */
export function bodyText(r) {
  if (!r.reqBody) return null;
  if (!('json' in r.reqBody)) return r.reqBody.text;
  if (/x-www-form-urlencoded/i.test(typeOf(r.reqHeaders))) {
    return new URLSearchParams(Object.entries(r.reqBody.json).flatMap(([k, v]) => [].concat(v).map((x) => [k, String(x)]))).toString();
  }
  return stringify(r.reqBody.json);
}

const sh = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
export function curl(r) {
  const body = bodyText(r);
  return [`curl ${sh(r.url)}`, ...(r.method === 'GET' ? [] : [`-X ${r.method}`]), ...ownHeaders(r.reqHeaders).map(([k, v]) => `-H ${sh(`${k}: ${v}`)}`),
    ...(body !== null ? [`--data-raw ${sh(body)}`] : [])].join(' \\\n  ');
}

const js = (v) => JSON.stringify(v).replace(/\u2028|\u2029/g, (c) => (c === '\u2028' ? '\\u2028' : '\\u2029'));
export function fetchCode(r) {
  const headers = ownHeaders(r.reqHeaders), body = bodyText(r);
  const options = [...(r.method === 'GET' ? [] : [`  method: '${r.method}',`]),
    ...(headers.length ? [`  headers: {\n${headers.map(([k, v]) => `    ${js(k)}: ${js(v)},`).join('\n')}\n  },`] : []), ...(body !== null ? [`  body: ${js(body)},`] : [])];
  return `const response = await fetch(${js(r.url)}${options.length ? `, {\n${options.join('\n')}\n}` : ''});\n`;
}

/** A Postman collection, format 2.1. */
export function postman(requests, name = 'PulseView') {
  return {
    info: { name, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    item: requests.map((r) => {
      const u = new URL(r.url), body = bodyText(r);
      return {
        name: `${r.method} ${endpointName(r)}`,
        request: {
          method: r.method, header: ownHeaders(r.reqHeaders).map(([key, value]) => ({ key, value })),
          url: { raw: r.url, protocol: u.protocol.slice(0, -1), host: u.hostname.split('.'), ...(u.port && { port: u.port }), path: u.pathname.split('/').slice(1), query: [...u.searchParams].map(([key, value]) => ({ key, value })) },
          ...(body !== null && { body: { mode: 'raw', raw: body, options: { raw: { language: 'json' in r.reqBody ? 'json' : 'text' } } } }),
        },
      };
    }),
  };
}

const pairs = (headers = {}) => Object.entries(headers).map(([name, value]) => ({ name, value: String(value) }));
/** HTTP Archive 1.2, which DevTools and most network tools can open. */
export function har(requests, title = 'PulseView') {
  const page = 'page_1';
  return { log: {
    version: '1.2', creator: { name: 'PulseView', version: '1' },
    pages: [{ id: page, title, startedDateTime: new Date(requests[0]?.at ?? 0).toISOString(), pageTimings: {} }],
    entries: requests.map((r) => {
      const sent = bodyText(r), t = r.timing;
      const text = r.resBody ? ('json' in r.resBody ? stringify(r.resBody.json) : r.resBody.text) : null;
      return {
        pageref: page, startedDateTime: new Date(r.at).toISOString(), time: r.duration ?? 0,
        request: {
          method: r.method, url: r.url, httpVersion: 'HTTP/1.1', cookies: [], headers: pairs(r.reqHeaders), headersSize: -1, bodySize: -1,
          queryString: [...new URL(r.url).searchParams].map(([name, value]) => ({ name, value })),
          ...(sent !== null && { postData: { mimeType: typeOf(r.reqHeaders), text: sent } }),
        },
        response: {
          status: r.status ?? 0, statusText: r.status ? reasonOf(r) : r.error ?? '', httpVersion: 'HTTP/1.1', cookies: [], headers: pairs(r.resHeaders), redirectURL: '', headersSize: -1, bodySize: r.size ?? -1,
          content: { size: text?.length ?? 0, mimeType: r.mime ?? '', ...(text !== null && { text }) },
        },
        cache: {}, timings: { send: t?.before ?? 0, wait: t?.waiting ?? r.duration ?? 0, receive: t?.download ?? 0 },
      };
    }),
  } };
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const block = (title, body) => (body ? `<details><summary>${title}</summary><pre>${esc(('json' in body ? stringify(body.json, 2) : body.text).slice(0, 20000))}</pre></details>` : '');

/** One action as a single web page that needs nothing else. Page data is always escaped, and scripts are not allowed. */
export function htmlReport(step, { title = '', origin = '' } = {}) {
  const { action, requests } = step, { nodes, total, insights } = flowOf(step);
  const from = action.at, span = Math.max(1, ...requests.map((r) => r.at + (r.duration ?? 0) - from));
  const failed = requests.filter((r) => r.state === 'failed');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${esc(actionTitle(action))}</title>
<style>:root{color-scheme:light dark}body{max-width:860px;margin:32px auto;padding:0 20px;font:15px/1.5 system-ui,sans-serif;background:light-dark(#fff,#14181f);color:light-dark(#151a21,#eceff4)}
h1{font-size:24px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px}.dim{color:light-dark(#5c6673,#98a3b1)}.bad{color:light-dark(#b3261e,#ff8f8a);font-weight:600}
.r{padding:10px 0;border-bottom:1px solid light-dark(#e4e8ed,#2a323d)}.r p{margin:2px 0}.t{height:8px;border-radius:4px;background:light-dark(#f3f5f8,#1d232c);margin:6px 0}.t i{display:block;height:8px;border-radius:4px;min-width:3px}
.GET{background:light-dark(#257de0,#338ced)}.POST{background:light-dark(#f47230,#e76624)}.PUT{background:light-dark(#00b894,#00a888)}.PATCH{background:light-dark(#742e7a,#8d43b1)}.DELETE{background:light-dark(#8a4c00,#995400)}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:10px;border-radius:6px;background:light-dark(#f3f5f8,#1d232c);font-size:12px}li{margin:4px 0}</style></head><body>
<h1>${esc(actionTitle(action))}</h1><p class="dim">${esc([title, origin + (action.page ?? ''), new Date(action.at).toLocaleString()].filter(Boolean).join(' · '))}</p>
${total !== null ? `<p>Finished after ${ms(total)}, with ${requests.length} request${requests.length === 1 ? '' : 's'}.</p>` : ''}
${failed.map((r) => `<p class="bad">${esc(`${r.method} ${endpointName(r)}: ${failureText(r)}`)}</p><p>${esc(failureHelp(r, origin) ?? '')}</p>`).join('')}
<h2>What happened</h2><ol>${narrate(step).map((l) => `<li>${l.at === null ? '' : `<span class="dim">+${ms(l.at)}</span> `}${esc(l.text)}</li>`).join('')}</ol>
<h2>Requests</h2>${nodes.map((n) => `<div class="r"><p><b>${esc(`${n.r.method} ${endpointName(n.r)}`)}</b> <span class="${n.r.state === 'failed' ? 'bad' : 'dim'}">${esc(n.r.status ?? n.r.error ?? n.r.state)}, ${ms(n.r.duration)}</span></p><p class="dim">${esc(whyNow(n))}</p>
<div class="t"><i class="${n.r.method}" style="margin-left:${Math.max(0, Math.min(97, ((n.r.at - from) / span) * 100)).toFixed(1)}%;width:${(((n.r.duration ?? 0) / span) * 100).toFixed(1)}%"></i></div>${block('Request body', n.r.reqBody)}${block('Response', n.r.resBody)}</div>`).join('')}
${insights.length ? `<h2>Could be better</h2><ul>${insights.map((i) => `<li>${esc(i.title)}. <span class="dim">${esc(i.detail)}</span></li>`).join('')}</ul>` : ''}
<p class="dim">Made with PulseView. Values of fields named like passwords and tokens were hidden before they were stored.</p></body></html>`;
}
