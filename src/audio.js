// One audio preference per Chrome profile. The page cannot access chrome.storage.
(() => {
  const key = 'xmrAudio';
  const valid = value => value && Number.isFinite(value.volume) &&
    value.volume >= 0 && value.volume <= 1 && typeof value.muted === 'boolean';
  const same = (a,b) => a?.volume === b.volume && a?.muted === b.muted;
  let prefs, ready = false;
  const seen = new WeakSet();
  const silent = v => v.dataset.xmrSilent === '1' || !!v.closest('[data-testid="gifPlayer"]') ||
    /tweet_video(?:_thumb)?\//.test(v.poster + ' ' + v.currentSrc);

  function apply(v) {
    if (!v.isConnected || silent(v)) return;
    seen.add(v);
    // Keep X's own autoplay mute choice until the first explicit setting.
    const muted = prefs?.muted ?? v.muted;
    const volume = prefs?.volume ?? 0.25;
    if (muted && !v.muted) v.muted = true;
    if (v.volume !== volume) v.volume = volume;
    if (!muted && v.muted) v.muted = false;
  }

  function update(value) {
    prefs = valid(value) ? value : null;
    ready = true;
    document.querySelectorAll('video').forEach(apply);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[key]) return;
    const value = changes[key].newValue;
    if (!value || !same(prefs, value)) update(value);
  });
  chrome.storage.local.get(key).then(data => {
    if (ready) return;
    if (valid(data[key])) return update(data[key]);
    let old;
    try { old = JSON.parse(localStorage.getItem(key)); } catch (_) {}
    if (valid(old)) {
      const value = {volume:old.volume, muted:old.muted};
      update(value);
      chrome.storage.local.set({[key]:value}).catch(() => {});
    } else update(null);
  });

  // X creates and recycles players as the timeline moves. Use media events
  // instead of polling or scanning the whole feed on every DOM change.
  for (const type of ['xmr-video','loadstart','loadedmetadata','play','playing']) {
    document.addEventListener(type, e => {
      if (ready && e.target instanceof HTMLVideoElement) apply(e.target);
    }, true);
  }
  window.addEventListener('pageshow', e => {
    if (e.persisted && chrome.runtime?.id) chrome.storage.local.get(key).then(data => update(data[key]));
  });

  // A new autoplaying post may programmatically mute itself. Only let
  // native controls overwrite the preference during a user interaction.
  let intent = null;
  function interaction(e) {
    if (!e.isTrusted || (e.type === 'pointermove' && !e.buttons)) return;
    const target = e.target;
    const scope = target.closest?.('video, [data-testid="videoPlayer"], article, [role="article"], [role="dialog"], .xmr-lb');
    if (scope) intent = {scope, until:performance.now()+1200};
    else if (e.type === 'keydown' && /^(m|ArrowUp|ArrowDown)$/i.test(e.key))
      intent = {scope:document, until:performance.now()+500};
    else intent = null;
  }
  for (const type of ['pointerdown','pointermove','pointerup','click','keydown','input']) {
    document.addEventListener(type, interaction, {capture:true, passive:true});
  }
  document.addEventListener('volumechange', e => {
    const v = e.target;
    if (!ready || !e.isTrusted || !(v instanceof HTMLVideoElement) ||
        !v.isConnected || silent(v) || !chrome.runtime?.id) return;
    if (!seen.has(v)) return apply(v);
    const value = {volume:v.volume, muted:v.muted};
    if (same(prefs,value)) return;
    if (!prefs && value.volume === 0.25 && !value.muted) return;
    const own = v.closest('.xmr-lb');
    if (!own && !(intent && performance.now() < intent.until && intent.scope.contains(v))) {
      // Ignore player initialization and automatic muting on scroll.
      if (prefs?.muted && !v.muted) v.muted = true;
      if (v.volume !== (prefs?.volume ?? 0.25)) v.volume = prefs?.volume ?? 0.25;
      return;
    }
    update(value);
    chrome.storage.local.set({[key]:value}).catch(() => {});
  }, true);
})();
