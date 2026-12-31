// Keep rapid batches below Chrome's automatic download burst limit.
let nextSave = 0;
async function save({ url, filename }) {
  const response = await fetch(url, { credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw Error('Media unavailable');
  const mediaType = (response.headers.get('Content-Type') || '').split(';')[0].trim();
  if (!/^(image\/(jpeg|png|webp)|video\/mp4)$/i.test(mediaType)) {
    await response.body?.cancel();
    throw Error('Invalid media');
  }
  const blob = await response.blob();
  if (!blob.size) throw Error('Empty media');
  const slot = Math.max(Date.now(), nextSave);
  nextSave = slot + 150;
  if (slot > Date.now()) await new Promise(resolve => setTimeout(resolve, slot - Date.now()));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.tab || message.type !== 'save') return;
  save(message).then(reply, () => reply({ ok: false }));
  return true;
});
