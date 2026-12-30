import { createRoot } from 'react-dom/client';
import '../shared/base.css';
import './popup.css';
import { TabCard } from '../shared/TabCard.jsx';
import { canInspect, useInspectedTab } from '../shared/useInspectedTab.js';

const isMac = /Mac/.test(navigator.platform);

function Popup() {
  const tab = useInspectedTab();
  const open = async () => {
    await chrome.sidePanel.open({ windowId: tab.windowId });
    window.close();
  };
  return (
    <main className="popup">
      <h1><img src="icons/48.png" width="20" height="20" alt="" />PulseView</h1>
      <TabCard tab={tab} />
      <button className="btn primary" disabled={!canInspect(tab)} onClick={open}>Open beside the page</button>
      <p className="hint">Or open DevTools with <kbd>{isMac ? 'Cmd+Option+I' : 'F12'}</kbd> and choose the PulseView tab. It may be under the » menu.</p>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<Popup />);
