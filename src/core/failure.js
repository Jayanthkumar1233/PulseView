/** Explains failed requests and unusual responses. Pure functions. */

// HTTP/2 and Spring Boot send no reason text, so supply it.
const REASONS = {
  400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable',
  408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 413: 'Content Too Large', 415: 'Unsupported Media Type', 422: 'Unprocessable Content',
  429: 'Too Many Requests', 500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
};
const OK = { 200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 206: 'Partial Content', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect' };
export const reasonOf = (r) => r.statusText || REASONS[r.status] || OK[r.status] || '';

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : '');

/** The server's own words, from the usual places: Spring, RFC 9457, GraphQL, OAuth and plain {error}. */
export function serverMessage(r) {
  const j = r.resBody?.json;
  if (!j || typeof j !== 'object') return '';
  const first = Array.isArray(j.errors) ? j.errors[0] : null;
  const detail = first && (text(first) || [text(first.field), text(first.defaultMessage) || text(first.message)].filter(Boolean).join(': '));
  const generic = new Set(['No message available', reasonOf(r)]);
  return [detail, j.detail, j.message, j.error_description, j.error?.message, j.title, j.error].map(text).find((m) => m && !generic.has(m)) || '';
}

/** GraphQL reports errors inside a normal 200 answer. */
export function graphqlError(r) {
  const errors = r.endpoint?.path.includes(' · ') && r.status === 200 && r.resBody?.json?.errors;
  return Array.isArray(errors) && errors.length ? text(errors[0]?.message) || 'no message' : '';
}

/** Short, for lists: "500 Internal Server Error: Report database is down". */
export function failureText(r) {
  if (r.error) return SHORT.find(([re]) => re.test(r.error))?.[1] ?? r.error;
  const message = serverMessage(r);
  return `${r.status} ${reasonOf(r)}`.trim() + (message ? `: ${message}` : '');
}
const SHORT = [
  [/CORS/, 'blocked by CORS'], [/cancelled|ERR_ABORTED/, 'cancelled by the page'], [/CONNECTION_REFUSED/, 'connection refused'],
  [/NAME_NOT_RESOLVED/, 'unknown host'], [/INTERNET_DISCONNECTED/, 'no network'], [/TIMED_OUT/, 'timed out'],
  [/CERT|SSL/, 'certificate problem'], [/BLOCKED_BY_CLIENT/, 'blocked by another extension'], [/mixed-content/, 'blocked, not secure'],
  [/csp/, 'blocked by the page’s security policy'], [/EMPTY_RESPONSE|CONNECTION_(RESET|CLOSED)/, 'connection dropped'],
];

/** What the failure means and where to look. Null when there is nothing useful to add. */
export function failureHelp(r, origin = '') {
  const { host } = new URL(r.url);
  const e = r.error || '';
  if (/CORS/.test(e)) {
    if (/Preflight/.test(e)) return `The browser first asked ${host} for permission (a preflight OPTIONS request) and did not get it, so the ${r.method} was never sent. Allow ${origin || 'this page’s origin'}, the method and its headers in the server’s CORS settings.`;
    return `The server may have answered, but the browser hid the response because ${host} did not allow ${origin || 'this page’s origin'}. Allow it in the server’s CORS settings. An error page without CORS headers looks the same, so check the server log too.`;
  }
  if (/CONNECTION_REFUSED/.test(e)) return `Nothing accepted the connection at ${host}. Is the server running, and is the port right?`;
  if (/NAME_NOT_RESOLVED/.test(e)) return `The host name ${host} could not be found. Check the spelling and your DNS or VPN.`;
  if (/cancelled|ERR_ABORTED/.test(e)) return 'The page stopped waiting: a timeout in its code, a newer request that replaced this one, or the user leaving the page.';
  if (/TIMED_OUT/.test(e)) return `${host} did not answer in time.`;
  if (/EMPTY_RESPONSE|CONNECTION_(RESET|CLOSED)/.test(e)) return 'The server closed the connection without a complete answer. It may have crashed or restarted.';
  if (/BLOCKED_BY_CLIENT/.test(e)) return 'A browser extension, often an ad blocker, stopped this request.';
  if (/mixed-content/.test(e)) return 'A secure (https) page may not call an insecure (http) address.';
  if (/csp/.test(e)) return 'The page’s Content-Security-Policy does not list this address in connect-src.';
  if (/CERT|SSL/.test(e)) return `The security certificate of ${host} was not accepted.`;
  if (e) return null;
  return {
    400: 'The server could not accept the input. Compare the request body with what it expects.',
    401: 'The server does not know who is asking. The sign-in is missing, wrong or expired.',
    403: 'The server knows the user or the request but does not allow this. Check roles, and CSRF protection if this is a write.',
    404: 'The server has no such address or item. Check the path, the id, and the server’s context path.',
    405: `This address exists, but does not accept ${r.method}.`,
    409: 'The request conflicts with the current data, for example a duplicate or an outdated version.',
    413: 'The request body is larger than the server allows.',
    415: 'The server does not accept this Content-Type. JSON needs “application/json”.',
    422: 'The input was readable but not valid. The response usually names the fields.',
    429: 'Too many requests in a short time.',
    500: 'The server’s code failed. The details are in the server log.',
    502: 'A proxy could not get a valid answer from the server behind it.',
    503: 'The server is overloaded, starting up or in maintenance.',
    504: 'A proxy waited too long for the server behind it.',
  }[r.status] ?? null;
}

/** Why there is no response body to show, or what is odd about it. */
export function bodyNote(r) {
  if (r.state === 'pending') return 'Waiting.';
  if (r.resBodyNote) return r.resBodyNote;
  if (r.error || r.status === null) return 'No response reached the page.';
  if (r.status === 204 || r.status === 205) return `None, as a ${r.status} promises.`;
  if (r.status === 304) return 'None. The browser reuses its stored copy.';
  if (r.status >= 300 && r.status < 400) return 'None. This was a redirect.';
  return 'The server sent an empty body.';
}

/** A fetch that got a web page usually hit the wrong address or a login redirect. */
export const isUnexpectedHtml = (r) => /^(XHR|Fetch)$/.test(r.type) && /html/i.test(r.mime || '') && !!r.resBody;
