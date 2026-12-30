import { useEffect, useRef, useState } from 'react';

/** The clipboard API is refused in some DevTools panels, where the old command still works. */
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* try the other way */ }
  const area = document.createElement('textarea');
  area.value = text;
  document.body.append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  return ok;
}

export function CopyButton({ text, title, children }) {
  const [state, setState] = useState('');
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onClick = async () => {
    setState(await copy(text()) ? 'Copied' : 'Could not copy');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(''), 1800);
  };
  return <button className="btn small" title={title} onClick={onClick}><span aria-live="polite">{state || children}</span></button>;
}
