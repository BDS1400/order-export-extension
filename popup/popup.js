(function (OE) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  for (const a of Object.values(OE.adapters)) $('merchant').add(new Option(a.label, a.id));
  const today = new Date();
  $('start').value = ymd(new Date(today.getFullYear(), today.getMonth() - 1, 1)); // last full month
  $('end').value = ymd(new Date(today.getFullYear(), today.getMonth(), 0));
  $('start').max = $('end').max = ymd(today);

  function showError(text) {
    $('error').textContent = text || '';
    $('error').hidden = !text;
  }

  function render(state) {
    const running = state.status === 'running';
    for (const id of ['merchant', 'start', 'end', 'export', 'diagnose']) $(id).disabled = running;
    $('cancel').hidden = !running;
    const isError = state.status === 'error';
    showError(isError ? state.message : '');
    $('status').hidden = isError || !state.message;
    $('message').textContent = isError ? '' : state.message || '';
    const hasCount = running && state.total;
    $('bar').hidden = !running;
    if (hasCount) { $('bar').max = state.total; $('bar').value = state.current; } else $('bar').removeAttribute('value');
    if (running && state.merchant) $('merchant').value = state.merchant;
  }

  $('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const start = $('start').value;
    const end = $('end').value;
    if (!start || !end) return showError('Pick a start date and an end date.');
    if (start > end) return showError('The start date is after the end date.');
    showError('');
    chrome.runtime.sendMessage({ type: 'oe:start', merchant: $('merchant').value, start, end });
  });
  $('cancel').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'oe:cancel' }));
  $('diagnose').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'oe:diagnose' }));

  chrome.runtime.onMessage.addListener((msg) => { if (msg && msg.type === 'oe:state') render(msg.state); });
  chrome.runtime.sendMessage({ type: 'oe:getState' }).then((s) => s && render(s)).catch(() => {});
})(globalThis.OrderExport);
