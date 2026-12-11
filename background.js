// Service worker: finds (or opens) the merchant tab, relays progress to the popup, and saves
// the finished file with chrome.downloads. It makes no network requests of its own.
importScripts('core/util.js', 'core/runner.js', 'adapters/sams_club.js', 'adapters/amazon.js');
const OE = globalThis.OrderExport;
const sleep = OE.util.sleep;

let state = { status: 'idle' };
let startCancelled = false;
let diagTimer = null;
function setState(patch) {
  state = Object.assign({}, state, patch);
  chrome.runtime.sendMessage({ type: 'oe:state', state }).catch(() => {});
}

async function ping(tabId, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await chrome.tabs.sendMessage(tabId, { type: 'oe:ping' });
      if (r && r.ok) return r;
    } catch (_) { /* content script not there yet */ }
    await sleep(500);
  }
  return null;
}

const onSite = (tab, adapter) => {
  try { return !!tab.url && adapter.hosts.concat(adapter.loginHosts || []).includes(new URL(tab.url).hostname); } catch (_) { return false; }
};

async function start({ merchant, start: from, end }) {
  const adapter = OE.adapters[merchant];
  if (!adapter) throw new Error(`Unknown merchant "${merchant}".`);
  startCancelled = false;
  setState({ status: 'running', kind: 'export', merchant, message: `Looking for a ${adapter.label} tab…`, current: null, total: null, tabId: null });

  let tab = (await chrome.tabs.query({ active: true, lastFocusedWindow: true })).find((t) => onSite(t, adapter));
  if (!tab) tab = (await chrome.tabs.query({ url: adapter.matchPatterns }))[0];
  let ready = tab ? await ping(tab.id, 2500) : null;
  if (!ready) {
    // No tab, or a tab opened before the extension was loaded: open a fresh one in the background.
    setState({ message: `Opening ${adapter.label}…` });
    tab = await chrome.tabs.create({ url: adapter.startUrl, active: false });
    ready = await ping(tab.id, 45000);
  }
  if (!ready) throw new Error(`Could not reach the ${adapter.label} tab. Open ${adapter.label}, sign in, and try again.`);
  if (startCancelled) return; // Cancel was clicked while the tab was still opening
  if (ready.running) throw new Error('An export is already running in that tab.');
  if (!adapter.hosts.includes(ready.host)) {
    chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    throw new Error(`You are signed out of ${adapter.label}. Sign in in the tab that just opened, then run the export again.`);
  }
  setState({ tabId: tab.id, message: `Reading ${adapter.label} order history…` });
  await chrome.tabs.sendMessage(tab.id, { type: 'oe:run', merchant, start: from, end });
}

async function diagnose() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const adapter = tab && Object.values(OE.adapters).find((a) => onSite(tab, a));
  if (!adapter) throw new Error('Open the Sam\'s Club or Amazon order page you want checked, then click this again.');
  if (!(await ping(tab.id, 2500))) throw new Error('Reload that page once, then click this again.');
  setState({ status: 'running', kind: 'diagnose', message: 'Reloading the page and recording its structure (about 10 seconds)…', current: null, total: null, tabId: tab.id });
  await chrome.tabs.sendMessage(tab.id, { type: 'oe:diagnose' });
  clearTimeout(diagTimer);
  diagTimer = setTimeout(() => {
    if (state.status === 'running' && state.kind === 'diagnose') setState({ status: 'error', message: 'The page did not report back. Reload it and try again.', tabId: null });
  }, 40000);
}

// The export lives in the merchant tab. If that tab is closed, or leaves the page, say so
// instead of showing "running" for ever. (A hidden frame loading inside the tab also flips the
// tab to "loading", so the tab is asked whether it is still running before anything is reported.)
const lost = (why) => setState({ status: 'error', message: `The export stopped: ${why} No file was written.`, tabId: null });
chrome.tabs.onRemoved.addListener((tabId) => {
  if (state.status === 'running' && state.kind === 'export' && tabId === state.tabId) lost('the merchant tab was closed.');
});
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status !== 'loading' || state.status !== 'running' || state.kind !== 'export' || tabId !== state.tabId) return;
  setTimeout(async () => {
    if (state.status !== 'running' || state.kind !== 'export' || tabId !== state.tabId) return;
    const r = await ping(tabId, 4000);
    if (state.status === 'running' && state.kind === 'export' && tabId === state.tabId && (!r || !r.running)) lost('the merchant tab was reloaded or left the page.');
  }, 1500);
});

function toDataUrl(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:application/json;base64,${btoa(bin)}`;
}

async function finish(msg, summary) {
  try {
    if (!msg.saved) await chrome.downloads.download({ url: toDataUrl(msg.json), filename: msg.fileName, conflictAction: 'uniquify', saveAs: false });
    setState({ status: 'done', message: `Saved ${msg.fileName} to your Downloads folder${summary}`, tabId: null });
  } catch (e) {
    setState({ status: 'error', message: `The export finished but the file could not be saved: ${e.message}`, tabId: null });
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;
  const fail = (e) => setState({ status: 'error', message: e.message, tabId: null });
  const fromRunTab = sender.tab && (state.tabId === null || state.tabId === undefined || sender.tab.id === state.tabId);
  switch (msg.type) {
    case 'oe:getState': sendResponse(state); break;
    case 'oe:start':
      if (state.status !== 'running') start(msg).catch(fail);
      sendResponse({ ok: true });
      break;
    case 'oe:diagnose':
      if (state.status !== 'running') diagnose().catch(fail);
      sendResponse({ ok: true });
      break;
    case 'oe:cancel':
      if (state.status === 'running' && state.kind === 'export') {
        if (state.tabId) chrome.tabs.sendMessage(state.tabId, { type: 'oe:cancel' }).catch(() => setState({ status: 'cancelled', message: 'Export cancelled.', tabId: null }));
        else { startCancelled = true; setState({ status: 'cancelled', message: 'Export cancelled.', tabId: null }); }
      }
      sendResponse({ ok: true });
      break;
    case 'oe:sleep':
      // Pacing timer for the merchant tab. Timers here are not slowed when that tab is in the
      // background, and the open message keeps this worker alive between requests.
      setTimeout(() => sendResponse({ ok: true }), Math.max(0, Math.min(Number(msg.ms) || 0, 20000)));
      return true;
    case 'oe:progress':
      if (fromRunTab && state.status !== 'cancelled' && state.kind !== 'diagnose') setState({ status: 'running', kind: 'export', tabId: sender.tab.id, message: msg.message, current: msg.current || null, total: msg.total || null });
      break;
    case 'oe:done':
      if (fromRunTab) finish(msg, ` (${msg.orders} order${msg.orders === 1 ? '' : 's'}, ${msg.warnings} warning${msg.warnings === 1 ? '' : 's'}).`);
      break;
    case 'oe:diag':
      // only the page the user asked to have checked may hand over a diagnostics file
      if (sender.tab && state.status === 'running' && state.kind === 'diagnose' && sender.tab.id === state.tabId) { clearTimeout(diagTimer); finish(msg, '.'); }
      break;
    case 'oe:error':
      if (fromRunTab) setState({ status: msg.code === 'cancelled' ? 'cancelled' : 'error', message: msg.message, tabId: null });
      break;
    default:
  }
});
