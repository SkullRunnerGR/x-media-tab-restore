// Constrain both the destination and file type independently of the page.
function downloadOptions(file) {
  if (!file || typeof file.url !== 'string' || typeof file.stem !== 'string' ||
      !/^[A-Za-z0-9_]{1,30}-\d{4}-\d{2}-\d{2}-[1-9]\d{0,7}$/.test(file.stem)) return null;
  const url = new URL(file.url);
  if (url.username || url.password || url.port || url.protocol !== 'https:') return null;
  let ext;
  if (url.hostname === 'pbs.twimg.com' && /^\/media\/[\w-]+(?:\.(?:jpe?g|png|webp))?$/i.test(url.pathname)) {
    ext = (url.searchParams.get('format') || url.pathname.split('.')[1] || '').toLowerCase();
    if (!/^(jpe?g|png|webp)$/.test(ext)) return null;
    url.searchParams.set('name', 'orig');
    if (ext === 'jpeg') ext = 'jpg';
  } else if (url.hostname === 'video.twimg.com' && /\.mp4$/i.test(url.pathname)) {
    ext = 'mp4';
  } else return null;
  return { url: url.href, filename: file.stem + '.' + ext };
}

// Fetch in an extension document so X never receives the local blob URL.
// The browser takes the filename from the download link, not an extension
// filename listener. IDM can continue handling its own downloads normally.
let opening;
async function queueDownload(options) {
  if (!opening) {
    opening = (async () => {
      if (!(await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})).length) {
        await chrome.offscreen.createDocument({
          url:'src/save.html', reasons:['BLOBS'],
          justification:'Save media with a local filename without competing with download managers.'
        });
      }
    })().finally(() => { opening = null; });
  }
  await opening;
  return chrome.runtime.sendMessage({type:'save', url:options.url, filename:options.filename});
}
chrome.runtime.onMessage.addListener((file, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab) return;
  let options;
  try { options = downloadOptions(file); } catch { options = null; }
  if (!options) { reply({ ok: false }); return; }
  queueDownload(options).then(reply, () => reply({ ok: false }));
  return true;
});
