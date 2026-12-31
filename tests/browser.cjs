const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

// Local-only HTTPS fixture. Pass a test cert and key, and a Chrome for Testing executable.
const cert = fs.readFileSync(process.env.TEST_CERT);
const key = fs.readFileSync(process.env.TEST_KEY);
const spki = crypto.createHash('sha256').update(crypto.createPublicKey(cert).export({format:'der',type:'spki'})).digest('base64');
const ext = path.resolve(process.env.XMR_PATH || '.');
const user = {__typename:'User', rest_id:'123456789', legacy:{screen_name:'DemoCreator', name:'Demo Creator'}};
function media(type, name) {
  return {type, media_url_https:'https://pbs.twimg.com/media/'+name+'.jpg',
    video_info:{variants:[100,300].map(bitrate=>({bitrate,content_type:'video/mp4',
      url:'https://video.twimg.com/ext_tw_video/'+name+bitrate+'.mp4?tag=1'}))}};
}
const posts = [[media('photo','a'),media('photo','b'),media('video','wave')],[media('animated_gif','loop')],[]]
  .map((list,i)=>({__typename:'Tweet',rest_id:String(1800000000000000000n-BigInt(i)),core:{user_results:{result:user}},
    legacy:{full_text:'Sample '+i,created_at:'2026-03-19T23:40:00-03:00',extended_entities:{media:list},
      entities:{urls:i===2?[{expanded_url:'https://x.com/i/broadcasts/abc'}]:[]}}}));
// A mix of legacy and newer post formats. A viewer's retweet of an
// original must not be confused with a repost by the profile itself.
posts[0].legacy.retweeted = true;
posts[0].legacy.conversation_id_str = posts[0].rest_id;
function extra(n) {
  const post = structuredClone(posts[0]);
  post.rest_id = String(1800000000000000000n - BigInt(n));
  post.legacy.conversation_id_str = post.rest_id;
  post.legacy.extended_entities.media = [media('photo','extra'+n)];
  return post;
}
const reply=extra(3), quote=extra(4), repost=extra(5), foreign=extra(6), thread=extra(7);
reply.legacy.in_reply_to_status_id_str = posts[0].rest_id;
quote.legacy.is_quote_status = true;
quote.quoted_status_result = {result:extra(8)};
repost.legacy.retweeted_status_result = {result:extra(9)};
foreign.legacy.extended_entities.media[0].source_user_id_str = '999999999';
thread.legacy.conversation_id_str = posts[0].rest_id;
const relay = {__typename:'Post', rest_id:extra(10).rest_id, author:user,
  details:{inReplyToStatusId:posts[0].rest_id}, attachments:[media('photo','relay')]};
posts.push(reply,quote,repost,foreign,thread,relay);
const otherUser={__typename:'User',rest_id:'987654321',legacy:{screen_name:'OtherDemo',name:'Other Demo'}};
const otherPost={__typename:'Post',rest_id:extra(11).rest_id,author:otherUser,
  attachments:[media('photo','other')]};
const otherReply={...otherPost,rest_id:extra(12).rest_id,inReplyToUserId:user.rest_id};
const requests = [];
const server = https.createServer({cert,key},(req,res)=>{
  const host=req.headers.host;
  if(host==='x.com' && ['/DemoCreator/media','/OtherDemo/media'].includes(req.url)){
    res.setHeader('content-type','text/html');
    return res.end('<!doctype html><body style="background:black"><script>fetch("/i/api/graphql/abcdefghijklmnopqrstuv/UserMedia?variables=%7B%7D")</script>');
  }
  if(host==='pbs.twimg.com'||host==='video.twimg.com'){
    requests.push(req.url);
    res.setHeader('content-type',host.startsWith('pbs')?'image/jpeg':'video/mp4');
    return res.end('fixture:'+req.url);
  }
  res.setHeader('content-type','application/json');
  const second=req.headers.referer?.includes('/OtherDemo/');
  res.end(JSON.stringify({data:second ? {posts:[otherPost,otherReply],user:otherUser} : {posts,user}}));
});
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const endpoint='127.0.0.1:'+server.address().port;
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'xmr-test-'));
  const files=path.join(dir,'files');
  fs.mkdirSync(files);
  fs.mkdirSync(path.join(dir,'Default'));
  fs.writeFileSync(path.join(dir,'Default','Preferences'),JSON.stringify({download:{default_directory:files,prompt_for_download:false}}));
  const extensions=[ext];
  if (process.env.XMR_IDM) extensions.push(process.env.XMR_IDM);
  if (process.env.XMR_OBSERVER) {
    const observer=path.join(dir,'observer');
    fs.mkdirSync(observer);
    fs.writeFileSync(path.join(observer,'manifest.json'), JSON.stringify({
      manifest_version:3, name:'Test filename observer', version:'1', permissions:['downloads'],
      background:{service_worker:'observer.js'}
    }));
    fs.writeFileSync(path.join(observer,'observer.js'),
      'chrome.downloads.onDeterminingFilename.addListener((item,suggest)=>suggest());');
    if (process.env.XMR_OBSERVER === 'newer') extensions.push(observer);
    else extensions.unshift(observer);
  }
  const context=await chromium.launchPersistentContext(dir,{channel:'chromium',headless:true,
    executablePath:process.env.CHROME_PATH,viewport:{width:600,height:700},
    args:['--disable-extensions-except='+extensions.join(','),'--load-extension='+extensions.join(','),'--no-proxy-server',
      '--ignore-certificate-errors-spki-list='+spki,
      '--host-resolver-rules='+['x.com','pbs.twimg.com','video.twimg.com'].map(h=>'MAP '+h+' '+endpoint).join(', ')+', MAP * ~NOTFOUND']});
  const page=context.pages()[0];
  try {
    page.setDefaultTimeout(7500);
    page.on('pageerror',e=>console.log(e.message));
    const cdp=await context.newCDPSession(page);
    await cdp.send('Browser.setDownloadBehavior',{behavior:'default'});
    await page.goto('https://x.com/DemoCreator/media');
    const btn=name=>page.getByRole('button',{name,exact:true});
    const tiles=page.locator('.xmr-tile');
    const originals=page.getByRole('switch',{name:'Original posts only'});
    await tiles.nth(9).waitFor();
    assert.equal(await originals.isChecked(),false);
    await btn('Select').click();
    await btn('Select all').click();
    await originals.click();
    await btn('Download (0)').waitFor();
    assert.equal(await tiles.count(),3);
    assert.equal(await page.locator('.xmr-chip').first().innerText(),'All3');
    await btn('Cancel').click();
    await originals.click();
    assert.equal(await tiles.count(),10);
    await originals.click();
    await page.goto('https://x.com/OtherDemo/media');
    await tiles.first().waitFor();
    assert.equal(await originals.isChecked(),true);
    assert.equal(await tiles.count(),1);
    assert.equal(await tiles.first().getAttribute('data-id'),otherPost.rest_id);
    await page.goto('https://x.com/DemoCreator/media');
    await page.reload();
    await tiles.nth(2).waitFor();
    assert.equal(await originals.isChecked(),true);
    assert.equal(await tiles.count(),3);
    await tiles.last().click();
    assert.equal(await btn('Next').isDisabled(),true);
    await btn('Close').click();
    console.log('Original posts filter, selection, navigation and persistence passed');
    await tiles.first().click();
    await btn('Next').click();
    await btn('Download').evaluate(el=>el.click());
    assert.equal(await btn('Download').isEnabled(),true);
    await btn('Download').click();
    await btn('Queued ✓').waitFor();
    await btn('Close').click();
    await btn('Select').click();
    assert.equal(await tiles.nth(2).getAttribute('aria-disabled'),'true');
    await tiles.first().click();
    await btn('Download (3)').waitFor();
    await page.locator('.xmr-chip').filter({hasText:'Videos'}).click();
    await btn('Select all').click();
    await btn('Download (1)').waitFor();
    await page.locator('.xmr-chip').filter({hasText:'All'}).click();
    await btn('Select all').click();
    await btn('Download (4)').click();
    await btn('Queued ✓').waitFor();
    for(let i=0;i<80 && fs.readdirSync(files).filter(f=>/\.(jpg|mp4)$/.test(f)).length<5;i++)
      await new Promise(resolve=>setTimeout(resolve,100));
    const saved=fs.readdirSync(files).sort();
    console.log(saved);
    if (process.env.XMR_IDM) {
      const idm = context.serviceWorkers().find(w=>w.url().endsWith('/background.js'));
      assert.ok(idm,'IDM service worker loaded');
      const [version, listening] = await idm.evaluate(()=>[chrome.runtime.getManifest().version,chrome.downloads.onDeterminingFilename.hasListeners()]);
      assert.ok(listening, 'IDM must be listening for filename decisions');
      console.log('IDM', version, 'filename listener active');
    }
    assert.deepEqual(saved,['1.jpg','2 (1).jpg','2.jpg','3.mp4','4.mp4'].map(n=>'DemoCreator-2026-03-20-'+n));
    const body=i=>fs.readFileSync(path.join(files,saved[i]),'utf8');
    assert.match(body(0),/\/media\/a\?format=jpg&name=orig/);
    assert.match(body(1),/\/media\/b\?format=jpg&name=orig/);
    assert.equal(body(1),body(2));
    assert.match(body(3),/wave300\.mp4/);
    assert.match(body(4),/loop300\.mp4/);
    console.log('Chrome downloads passed');
  } catch(e) {
    console.error(await page.locator('body').innerText(),requests.slice(-12)); throw e;
  } finally {await context.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
