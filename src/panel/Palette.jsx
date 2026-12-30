import { useEffect, useRef, useState } from 'react';

/** Every command by name. Opened with Ctrl+K or ?. */
export function Palette({ commands, onClose }) {
  const [text, setText] = useState('');
  const [index, setIndex] = useState(0);
  const dialog = useRef(null);
  useEffect(() => { dialog.current.showModal(); }, []);
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const list = commands.filter((c) => !c.disabled && words.every((w) => c.name.toLowerCase().includes(w)));
  const chosen = Math.min(index, list.length - 1);
  const run = (c) => { if (!c) return; dialog.current.close(); c.run(); };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIndex(Math.min(list.length - 1, chosen + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex(Math.max(0, chosen - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(list[chosen]); }
  };
  return (
    <dialog id="palette" ref={dialog} aria-label="Commands" onClose={onClose} onClick={(e) => { if (e.target === dialog.current) dialog.current.close(); }}>
      <input autoFocus value={text} placeholder="What do you want to do?" role="combobox" aria-expanded="true" aria-controls="commands" aria-activedescendant={list[chosen] ? `command-${chosen}` : undefined}
        aria-label="Command" onChange={(e) => { setText(e.target.value); setIndex(0); }} onKeyDown={onKeyDown} />
      <ul id="commands" role="listbox">
        {list.map((c, i) => <li key={c.name} id={`command-${i}`} role="option" aria-selected={i === chosen} ref={(n) => { if (n && i === chosen) n.scrollIntoView({ block: 'nearest' }); }} onPointerMove={() => setIndex(i)} onClick={() => run(c)}><span>{c.name}</span>{c.keys && <kbd>{c.keys}</kbd>}</li>)}
        {!list.length && <li className="dim">No command matches.</li>}
      </ul>
    </dialog>
  );
}

/** Single keys, except while typing or when a dialog is open. */
export function useShortcuts(commands, openPalette) {
  const latest = useRef(null);
  useEffect(() => { latest.current = { commands, openPalette }; });
  useEffect(() => {
    const onKey = (e) => {
      const { commands: list, openPalette: open } = latest.current;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || document.querySelector('dialog[open]') || e.target.closest?.('input:not([type=checkbox]):not([type=radio]), textarea, select')) return;
      if (e.key === '?') { e.preventDefault(); open(); return; }
      const c = list.find((x) => x.keys === e.key && !x.disabled);
      if (c) { e.preventDefault(); c.run(); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
}
