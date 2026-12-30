import { createRoot } from 'react-dom/client';
import '../shared/base.css';
import './popup.css';
import { Logo } from '../shared/Logo.jsx';
import { useSettings } from '../shared/settings.js';
import { TabCard } from '../shared/TabCard.jsx';
import { canInspect, useInspectedTab } from '../shared/useInspectedTab.js';

const isMac = /Mac/.test(navigator.platform);

function Popup() {
  const tab = useInspectedTab();
  useSettings(); // applies the chosen theme
  const open = async () => {
    await chrome.sidePanel.open({ windowId: tab.windowId });
    window.close();
  };
  return (
    <main className="popup">
      <h1><Logo size={22} />PulseView</h1>
      <p className="pitch">See which click caused each API request, and what it changed.</p>
      <TabCard tab={tab} />
      <button className="btn primary" disabled={!canInspect(tab)} onClick={open}>Open beside the page</button>
      <p className="hint">Or open DevTools with <kbd>{isMac ? 'Cmd+Option+I' : 'F12'}</kbd> and choose the PulseView tab. It may be under the » menu.</p>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<Popup />);
