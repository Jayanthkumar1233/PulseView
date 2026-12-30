import { canInspect } from './useInspectedTab.js';

const host = (url) => { try { const u = new URL(url); return u.host || u.protocol + '//' + u.pathname; } catch { return ''; } };

/** Names the tab being inspected. */
export function TabCard({ tab }) {
  if (tab === undefined) return <div className="tabcard" aria-busy="true" />;
  if (tab === null) return <div className="tabcard"><p>No tab found.</p></div>;
  return (
    <div className="tabcard">
      <p className="tabtitle">{tab.title || 'Untitled tab'}</p>
      <p className="dim tabhost">{host(tab.url)}</p>
      {!canInspect(tab) && <p className="blocked">Chrome does not let extensions inspect this page. Open a normal website.</p>}
    </div>
  );
}
