import { useEffect, useRef, useState } from 'react';
import { explain, keepKey, question, readKey } from '../core/ai.js';
import { stringify } from '../core/api.js';
import { endpointName } from '../core/explain.js';
import { curl, fetchCode, postman } from '../core/share.js';
import { CopyButton } from './CopyButton.jsx';

/** Copy, send again, mock and delay, for one request. `recorder` is null when nothing is being recorded. */
export function Tools({ r, recorder, rules, setRules, onReplayed }) {
  const [open, setOpen] = useState('');
  const toggle = (id) => setOpen(open === id ? '' : id);
  const ready = recorder && !recorder.light && !recorder.paused && /^(XHR|Fetch)$/.test(r.type);
  const why = ready ? undefined : recorder?.light ? 'Not in a light recording' : recorder?.paused ? 'Resume the recording first' : recorder ? 'Only for requests sent by the page’s code' : 'Only while recording';
  return (
    <section className="tools">
      <p className="choices">
        <CopyButton title="For bash: macOS, Linux or Git Bash" text={() => curl(r)}>Copy cURL</CopyButton>
        <CopyButton text={() => fetchCode(r)}>Copy fetch</CopyButton>
        <CopyButton title="A collection. In Postman, choose Import and paste it" text={() => stringify(postman([r]), 2)}>Copy for Postman</CopyButton>
        <button className="btn small" disabled={!ready} title={why} aria-expanded={open === 'replay'} onClick={() => toggle('replay')}>Edit and send again</button>
        <button className="btn small" disabled={!ready} title={why} aria-expanded={open === 'mock'} onClick={() => toggle('mock')}>Mock or delay</button>
      </p>
      {open === 'replay' && ready && <Replay r={r} recorder={recorder} onDone={onReplayed} />}
      {open === 'mock' && ready && <Mock r={r} rules={rules} setRules={setRules} />}
    </section>
  );
}

const jsonOf = (body) => (body && 'json' in body && body.note !== 'Form fields.' ? stringify(body.json, 2) : null);

function Replay({ r, recorder, onDone }) {
  const before = r.method === 'GET' ? null : jsonOf(r.reqBody);
  const [url, setUrl] = useState(r.url);
  const [body, setBody] = useState(before);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const send = async () => {
    setAsking(false); setError('');
    try { onDone(await recorder.replay(r, { url, body: body === before ? null : body })); } catch (e) { setError(e.message); }
  };
  return (
    <form className="tool" onSubmit={(e) => { e.preventDefault(); setAsking(true); }}>
      <label>Address<input value={url} spellCheck={false} onChange={(e) => { setUrl(e.target.value); setAsking(false); }} /></label>
      {before !== null && <label>Body<textarea rows={Math.min(12, before.split('\n').length + 1)} value={body} spellCheck={false} onChange={(e) => { setBody(e.target.value); setAsking(false); }} /></label>}
      <p className="dim">Values shown as hidden are filled in when it is sent.{r.method !== 'GET' && before === null && ' This body is not JSON, so it is sent unchanged.'}</p>
      {error && <p className="bad" role="alert">{error}</p>}
      {!asking ? <button className="btn primary">Send again…</button> : (
        <div className="confirm" role="alertdialog" aria-label="Confirm">
          <p><b>Send a real {r.method} to {new URL(r.url).host}?</b> {r.method === 'GET' ? 'It uses your sign-in on this page.' : `It uses your sign-in on this page and can ${r.method === 'DELETE' ? 'delete' : 'change'} data on the server.`}</p>
          <button type="button" className="btn primary" autoFocus onClick={send}>Yes, send it</button> <button type="button" className="btn" onClick={() => setAsking(false)}>Cancel</button>
        </div>
      )}
    </form>
  );
}

function Mock({ r, rules, setRules }) {
  const u = new URL(r.url);
  const { key } = r.endpoint;
  const now = rules.find((x) => x.key === key);
  const [fake, setFake] = useState(now ? now.status !== null : true);
  const [status, setStatus] = useState(String(now?.status ?? r.status ?? 200));
  const [body, setBody] = useState(now?.body ?? jsonOf(r.resBody) ?? '{}');
  const [delay, setDelay] = useState(String(now?.delay ?? 0));
  const [note, setNote] = useState('');
  const apply = async (e) => {
    e.preventDefault();
    const code = Number(status);
    if (fake && !(code >= 200 && code <= 599)) { setNote('The status must be from 200 to 599.'); return; }
    const pattern = u.origin + r.endpoint.path.split(' · ')[0].replace(/:id/g, '*');
    const rule = { key, name: `${r.method} ${endpointName(r)}`, url: pattern, status: fake ? code : null, body, delay: Math.min(60000, Number(delay) || 0) };
    try { await setRules([...rules.filter((x) => x.key !== key), rule]); setNote('Active until the recording stops. Use the page to see the effect.'); } catch (x) { setNote(x.message); }
  };
  return (
    <form className="tool" onSubmit={apply}>
      <p>For every {r.method} {endpointName(r)} in this tab:</p>
      <label>Hold it back, in ms<input inputMode="numeric" value={delay} onChange={(e) => setDelay(e.target.value.replace(/\D/g, '').slice(0, 5))} /></label>
      <label className="check"><input type="checkbox" checked={fake} onChange={(e) => setFake(e.target.checked)} />Answer it here, without asking the server</label>
      {fake && <><label>Status<input inputMode="numeric" value={status} onChange={(e) => setStatus(e.target.value.replace(/\D/g, '').slice(0, 3))} /></label>
        <label>Response body<textarea rows={6} value={body} spellCheck={false} onChange={(e) => setBody(e.target.value)} /></label></>}
      <p role="status" className="dim">{note}</p>
      <button className="btn primary">Apply rule</button> {now && <button type="button" className="btn" onClick={() => { setRules(rules.filter((x) => x.key !== key)); setNote('Removed.'); }}>Remove rule</button>}
    </form>
  );
}

/** Shown only when turned on in Settings. The text above the button is all that leaves this computer. */
export function AskClaude({ r }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [state, setState] = useState({ text: '', error: '', busy: false });
  const abort = useRef(null);
  useEffect(() => { readKey().then(setKey); return () => abort.current?.abort(); }, []);
  if (!open) return <button className="btn small" onClick={() => setOpen(true)}>Ask Claude to explain…</button>;
  const text = question(r);
  const send = async () => {
    abort.current = new AbortController();
    setState({ text: '', error: '', busy: true });
    try { await keepKey(key.trim()); setState({ text: await explain(text, key.trim(), abort.current.signal), error: '', busy: false }); } catch (e) { if (!abort.current.signal.aborted) setState({ text: '', error: e.message, busy: false }); }
  };
  return (
    <form className="tool" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <p><b>This text is sent to Anthropic, and nothing else:</b></p>
      <pre tabIndex={0}>{text}</pre>
      <label>Your Anthropic API key<input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></label>
      <p className="dim">The key is kept until the browser closes. Each question is billed to your Anthropic account.</p>
      <button className="btn primary" disabled={!key.trim() || state.busy}>{state.busy ? 'Waiting for the answer…' : 'Send to Anthropic'}</button>
      {state.error && <p className="bad" role="alert">{state.error}</p>}
      {state.text && <div className="answer" role="status"><p>{state.text}</p><p className="dim">Written by Claude. It can be wrong.</p></div>}
    </form>
  );
}
