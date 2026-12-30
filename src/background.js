// Each recording panel holds a port naming its tab. This worker makes sure a tab has one
// recorder at a time, and stops debugging when the panel that owned the recording goes away.
const owners = new Map(); // port -> tabId

chrome.runtime.onConnect.addListener((port) => {
  port.onMessage.addListener(({ tabId }) => {
    if (tabId === null) { owners.delete(port); return; }
    for (const [other, id] of owners) {
      if (other !== port && id === tabId) { owners.delete(other); other.postMessage({ taken: tabId }); }
    }
    owners.set(port, tabId);
  });
  port.onDisconnect.addListener(() => {
    const tabId = owners.get(port);
    owners.delete(port);
    if (tabId === undefined) return;
    chrome.debugger.detach({ tabId }).catch(() => {});
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {}); // the tab may be gone
  });
});
