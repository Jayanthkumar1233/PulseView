import { useMemo } from 'react';

const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
const MAX = 30000; // colouring more than this would make scrolling slow

function colour(text) {
  const out = [];
  let end = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > end) out.push(text.slice(end, m.index));
    const kind = m[1] ? (m[2] ? 'k' : 's') : /[tfn]/.test(m[0][0]) ? 'b' : 'n';
    out.push(<span key={m.index} className={kind}>{m[1] ?? m[0]}</span>, m[2] ?? '');
    end = m.index + m[0].length;
  }
  out.push(text.slice(end));
  return out;
}

export function Json({ text }) {
  const parts = useMemo(() => (text.length > MAX ? text : colour(text)), [text]);
  return <pre className="json" tabIndex={0}>{parts}</pre>;
}
