import { useEffect, useState } from 'react';
import { keepKey } from '../core/ai.js';
import { deleteEverything } from '../core/store.js';

function Words({ id, title, hint, value, placeholder, onSave }) {
  const [text, setText] = useState(value);
  return (
    <div className="setting">
      <label htmlFor={id}>{title}</label>
      <p className="dim" id={`${id}-hint`}>{hint}</p>
      <textarea id={id} rows={2} value={text} placeholder={placeholder} aria-describedby={`${id}-hint`} spellCheck={false}
        onChange={(e) => { setText(e.target.value); onSave(e.target.value); }} />
    </div>
  );
}

const Check = ({ title, hint, checked, onChange }) => (
  <div className="setting">
    <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{title}</label>
    <p className="dim">{hint}</p>
  </div>
);

function Saving({ settings, save }) {
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);
  const wipe = async () => { setAsking(false); try { await deleteEverything(); setNote('Deleted.'); } catch (e) { setNote(`Could not delete: ${e.message}`); } };
  return (
    <>
      <Check title="Save recordings on this computer" checked={settings.save} onChange={(v) => save({ save: v })}
        hint="The latest 5,000 requests, already masked, in this browser profile. Private windows are never saved. Turning this off keeps what is already saved until you delete it." />
      <p>{asking ? <><b>Delete every saved recording and known response shape?</b> <button className="btn small" onClick={wipe}>Yes, delete</button> <button className="btn small" onClick={() => setAsking(false)}>Cancel</button></>
        : <button className="btn small" onClick={() => { setAsking(true); setNote(''); }}>Delete all saved recordings…</button>} <span className="dim" role="status">{note}</span></p>
    </>
  );
}

/** The sites Chrome lets PulseView see for light recordings. */
function Allowed() {
  const [sites, setSites] = useState([]);
  useEffect(() => {
    let alive = true;
    const load = () => chrome.permissions.getAll().then(({ origins = [] }) => { if (alive) setSites(origins); }).catch(() => {});
    load();
    chrome.permissions.onAdded.addListener(load); chrome.permissions.onRemoved.addListener(load);
    return () => { alive = false; chrome.permissions.onAdded.removeListener(load); chrome.permissions.onRemoved.removeListener(load); };
  }, []);
  if (!sites.length) return <p className="dim">No site is allowed yet.</p>;
  return <ul id="allowed">{sites.map((s) => <li key={s}><span>{s.replace(/^\*:\/\/|\/\*$/g, '')}</span> <button className="more" onClick={() => chrome.permissions.remove({ origins: [s] }).catch(() => {})}>Remove access</button></li>)}</ul>;
}

export function Settings({ settings, save, onClose }) {
  return (
    <main id="settings">
      <div className="title"><button className="btn" onClick={onClose}>Back</button><h1>Settings</h1></div>
      <section>
      <h2>Privacy</h2>
      <p className="promise">Recordings stay on this computer. PulseView sends nothing anywhere, unless you turn on explanations by Claude below and press Send. Passwords and tokens are hidden before anything is stored.</p>
      <Saving settings={settings} save={save} />
      <Check title="Record request and response bodies" checked={settings.bodies} onChange={(bodies) => save({ bodies })}
        hint="Without bodies you still see addresses, methods, status, timing and causes, but not what changed." />
      <Check title="Hide email addresses and card numbers" checked={settings.personal} onChange={(personal) => save({ personal })}
        hint="Wherever they appear: bodies, addresses, headers, errors and button names." />
      <Words id="fields" title="Extra fields to hide" value={settings.hiddenFields} placeholder="phone, date_of_birth, iban" onSave={(hiddenFields) => save({ hiddenFields })}
        hint="Values of fields whose name contains one of these words. Passwords, tokens, keys, cookies and card numbers are always hidden." />
      <Words id="sites" title="Sites never to record" value={settings.blockedSites} placeholder="bank.example, mail.example" onSave={(blockedSites) => save({ blockedSites })}
        hint="Includes their subdomains." />
      <p className="dim">Privacy changes apply to requests made from now on. Use Clear to remove what is already recorded.</p>
      </section>
      <section>
      <h2>Recording</h2>
      <Check title="Follow the tab I am on" checked={settings.follow} onChange={(follow) => save({ follow })}
        hint="In the side panel, recording moves along when you change tabs. Off means it stays pinned to one tab. Sites you excluded are skipped." />
      </section>
      <section>
      <h2>Light recording</h2>
      <Words id="lighthosts" title="Other hosts of your API" value={settings.lightHosts} placeholder="api.example.com" onSave={(lightHosts) => save({ lightHosts })}
        hint="A light recording sees requests to the page’s own host. Add others here, and Chrome asks you to allow them when you start." />
      <p className="dim">Sites you allowed:</p>
      <Allowed />
      </section>
      <section>
      <h2>Explanations by Claude</h2>
      <Check title="Offer to ask Claude why a request failed" checked={settings.ai} onChange={(ai) => { save({ ai }); if (!ai) keepKey(''); }}
        hint="This sends data off this computer, to Anthropic. It is off by default. When on, a failed request gets a button that shows the exact masked text first and sends it only when you press Send. It needs your own Anthropic API key, and Anthropic keeps the data for up to 30 days." />
      </section>
      <section>
      <h2>Appearance</h2>
      <div className="themes" role="radiogroup" aria-label="Theme">
        {[['auto', 'Same as the system'], ['light', 'Light'], ['dark', 'Dark']].map(([id, name]) => (
          <label key={id}><input type="radio" name="theme" checked={settings.theme === id} onChange={() => save({ theme: id })} />{name}</label>
        ))}
      </div>
      </section>
    </main>
  );
}
