import { useState } from 'react';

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

export function Settings({ settings, save, onClose }) {
  return (
    <main id="settings">
      <button className="btn" onClick={onClose}>Back</button>
      <h1>Settings</h1>
      <h2>Privacy</h2>
      <p className="promise">Recordings stay in this panel’s memory. PulseView sends nothing anywhere, and closing the panel deletes them. Only these settings are saved, on this computer.</p>
      <Check title="Record request and response bodies" checked={settings.bodies} onChange={(bodies) => save({ bodies })}
        hint="Without bodies you still see addresses, methods, status, timing and causes, but not what changed." />
      <Check title="Hide email addresses and card numbers" checked={settings.personal} onChange={(personal) => save({ personal })}
        hint="Wherever they appear: bodies, addresses, headers, errors and button names." />
      <Words id="fields" title="Extra fields to hide" value={settings.hiddenFields} placeholder="phone, date_of_birth, iban" onSave={(hiddenFields) => save({ hiddenFields })}
        hint="Values of fields whose name contains one of these words. Passwords, tokens, keys, cookies and card numbers are always hidden." />
      <Words id="sites" title="Sites never to record" value={settings.blockedSites} placeholder="bank.example, mail.example" onSave={(blockedSites) => save({ blockedSites })}
        hint="Includes their subdomains." />
      <p className="dim">Privacy changes apply to requests made from now on. Use Clear to remove what is already recorded.</p>
      <h2>Appearance</h2>
      <div className="setting" role="radiogroup" aria-label="Theme">
        {[['auto', 'Same as the system'], ['light', 'Light'], ['dark', 'Dark']].map(([id, name]) => (
          <label className="check" key={id}><input type="radio" name="theme" checked={settings.theme === id} onChange={() => save({ theme: id })} />{name}</label>
        ))}
      </div>
    </main>
  );
}
