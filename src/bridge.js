// Only trusted clicks in the top frame can initiate a request. The worker
// validates the media address and filename before starting the transfer.
document.addEventListener('click', async event => {
  if (!event.isTrusted || event.button !== 0) return;
  const button = event.target.closest?.('button[data-xmr-files]');
  if (!button || button.disabled || !button.closest('.xmr-root, .xmr-lb')) return;
  const label = button.textContent;
  button.dataset.busy = '1';
  button.disabled = true;
  try {
    const files = JSON.parse(button.dataset.xmrFiles);
    if (!Array.isArray(files) || !files.length) throw Error();
    let queued = 0;
    for (const [i, file] of files.entries()) {
      button.textContent = files.length > 1 ? 'Fetching ' + (i + 1) + '/' + files.length : 'Fetching…';
      const result = await chrome.runtime.sendMessage(file);
      if (result?.ok) queued++;
    }
    button.textContent = queued === files.length ? 'Queued ✓' : queued + '/' + files.length + ' queued';
  } catch {
    button.textContent = 'Download failed';
  }
  setTimeout(() => {
    delete button.dataset.busy;
    button.textContent = label;
    button.disabled = false;
    button.dispatchEvent(new Event('xmr-finished'));
  }, 2200);
}, true);
