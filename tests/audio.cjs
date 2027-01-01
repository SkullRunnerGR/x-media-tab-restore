const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const ext = path.resolve(process.env.XMR_PATH || '.');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'xmr-audio-'));
const args = ['--disable-extensions-except='+ext, '--load-extension='+ext,
  '--host-resolver-rules=MAP * ~NOTFOUND', '--no-proxy-server'];
async function launch() {
  const browser = await chromium.launchPersistentContext(profile, {
    executablePath:process.env.CHROME_PATH, headless:false, args, viewport:{width:720,height:540}
  });
  await browser.route('**/*',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
    <title>X Media Tab Restore • Audio test</title>
    <style>body{background:#121c26;color:white;font:18px system-ui;margin:30px}
    video{width:280px}button{padding:10px}</style>
    <h2>X Media Tab Restore · Audio test</h2>
    <article><video controls></video><br>
    <button onclick="v.volume=.17;v.muted=true">17% and mute</button>
    <button onclick="v.volume=.63;v.muted=false">63% and unmute</button></article>
    <video data-xmr-silent="1" muted></video>
    <script>const v=document.querySelector('video');v.dispatchEvent(new Event('loadstart'))</script>`}));
  browser.setDefaultTimeout(5000);
  return browser;
}
async function check(p,volume,muted) {
  await p.waitForFunction(([n,m])=>{
    const v=document.querySelector('article video');
    return v.volume===n && v.muted===m;
  },[volume,muted]);
  assert.ok(await p.locator('[data-xmr-silent]').evaluate(v=>v.muted));
}
(async()=>{
  let browser=await launch();
  try {
    const a=browser.pages()[0], b=await browser.newPage();
    await a.goto('https://x.com/home');
    await b.goto('https://mobile.x.com/search');
    await check(a,.25,false);
    await check(b,.25,false);
    await a.bringToFront();
    await a.getByText('17% and mute').click();
    await check(b,.17,true);
    await b.bringToFront();
    await b.getByText('63% and unmute').click();
    await check(a,.63,false);
    await b.evaluate(()=>{
      const v=document.createElement('video');
      v.muted=true;
      v.volume=1;
      document.querySelector('article video').replaceWith(v);
      v.dispatchEvent(new Event('loadedmetadata'));
    });
    await check(b,.63,false);
    await check(a,.63,false);
    await a.bringToFront();
    await a.getByText('17% and mute').click();
    await check(b,.17,true);
    console.log('Bidirectional tab sync, mute/unmute, new player and silent GIF passed');
    await browser.close();
    browser=await launch();
    const c=browser.pages()[0];
    await c.goto('https://x.com/home');
    await check(c,.17,true);
    console.log('Separate Chrome restart restored 17% and muted');
  } finally {await browser.close();}
})().catch(err=>{console.error(err); process.exitCode=1;});
