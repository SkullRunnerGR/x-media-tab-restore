// Only trusted clicks in the top frame can initiate a request. The worker
// validates the media address and filename before starting the transfer.
const pendingPosts = new Set();
document.addEventListener('click', async event => {
  if (!event.isTrusted || event.button !== 0) return;
  const button = event.target.closest?.('button[data-xmr-files]');
  if (!button || button.disabled) return;
  const feed = button.matches(':is(article,[role="article"]) [role="group"] > .xmr-post-save');
  if (!feed && !button.closest('.xmr-root, .xmr-lb')) return;
  if (feed) {
    event.preventDefault();
    event.stopPropagation();
  }
  const post = feed && button.dataset.post;
  if (post && pendingPosts.has(post)) return;
  const status = feed ? button.querySelector('[role="status"]') : button;
  if (!status) return;
  const label = status.textContent;
  if (post) pendingPosts.add(post);
  button.dataset.busy = '1';
  button.disabled = true;
  try {
    if (feed && button.hasAttribute('data-resolve')) {
      status.textContent = 'Finding video…';
      await new Promise(resolve => {
        const done = () => { clearTimeout(timeout); resolve(); };
        const timeout = setTimeout(() => {
          button.removeEventListener('xmr-resolved', done);
          button.dataset.lookupError = 'Video lookup timed out';
          resolve();
        }, 25000);
        button.addEventListener('xmr-resolved', done, {once:true});
        button.dispatchEvent(new Event('xmr-resolve'));
      });
      if (button.dataset.xmrFiles === '[]') { status.textContent = button.dataset.lookupError || 'No direct MP4 available'; return; }
    }
    const files = JSON.parse(button.dataset.xmrFiles);
    if (!Array.isArray(files) || !files.length) throw Error();
    let queued = 0;
    for (const [i, file] of files.entries()) {
      status.textContent = files.length > 1 ? 'Fetching ' + (i + 1) + '/' + files.length : 'Fetching…';
      try {
        const result = await chrome.runtime.sendMessage(file);
        if (result?.ok) queued++;
      } catch (error) {
        if (!chrome.runtime?.id) throw error;
      }
    }
    status.textContent = queued && button.hasAttribute('data-resolve') ? queued + ' queued · MP4 unavailable' : !queued ? 'Download failed' : queued === files.length ? 'Queued ✓' : queued + '/' + files.length + ' queued';
  } catch {
    status.textContent = chrome.runtime?.id ? 'Download failed' : 'Refresh X to download';
  } finally {
    setTimeout(() => {
      if (post) pendingPosts.delete(post);
      delete button.dataset.busy;
      status.textContent = label;
      button.disabled = false;
      button.dispatchEvent(new Event('xmr-finished'));
    }, 2200);
  }
}, true);
