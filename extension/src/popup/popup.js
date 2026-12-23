// popup.js: the small window behind the toolbar icon.

const state = document.getElementById('state');
document.getElementById('settings').onclick = () => { chrome.runtime.openOptionsPage(); window.close(); };
chrome.runtime.sendMessage({ type: 'PING' }).then(({ data, error }) => {
  if (error) state.textContent = error;
  else if (data.connected) state.textContent = 'Connected to HubSpot account ' + data.portalId + '. Open a person or a company on LinkedIn and Hubble appears at the bottom left.';
  else state.textContent = 'Connect your HubSpot to get started.';
});
