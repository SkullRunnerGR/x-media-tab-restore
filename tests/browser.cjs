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
posts[0].legacy.full_text = 'Photo by @DemoGuest and @second. mail@example.com';
const requests = [], writes = [], pages = [];
const mutations = {FavoriteTweet:'favorite_tweet', UnfavoriteTweet:'unfavorite_tweet',
  CreateBookmark:'tweet_bookmark_put', DeleteBookmark:'tweet_bookmark_delete'};
const server = https.createServer({cert,key},(req,res)=>{
  const host=req.headers.host;
  if(req.url==='/main.js'){
    res.setHeader('content-type','application/javascript');
    return res.end('window.ops=['+Object.keys(mutations).map(op=>
      '{queryId:"fake_'+op+'",operationName:"'+op+'",operationType:"mutation"}').join(',')+']');
  }
  const op=req.url.split('/').pop().split('?')[0];
  if(op in mutations){
    let body='';
    req.on('data',s=>body+=s);
    req.on('end',()=>{
      writes.push([op,req.method,JSON.parse(body).variables]);
      res.end(JSON.stringify({data:{[mutations[op]]:'Done'}}));
    });
    return;
  }
  if(op==='UserMedia' || op.startsWith('User') && op.endsWith('Timeline')) pages.push(req.url);
  if(req.url==='/DemoCreator/media?cold'){
    res.setHeader('content-type','text/html');
    return res.end('<!doctype html><body><script>fetch("/i/api/graphql/abcdefghijklmnopqrstuv/UserByScreenName")</script>');
  }
  if(req.headers.referer?.endsWith('?cold')){
    res.setHeader('content-type','application/json');
    if(op==='UserByScreenName') return res.end(JSON.stringify({data:{user}}));
    const first=op==='UserPhotoTimeline';
    return res.end(JSON.stringify({data:{user,posts:[posts[first ? 0 : 1]]}}));
  }
  if(req.url==='/DemoCreator/media?stress'){
    res.setHeader('content-type','text/html');
    return res.end('<!doctype html><body><script>fetch("/i/api/graphql/abcdefghijklmnopqrstuv/UserMedia?variables='+
      encodeURIComponent(JSON.stringify({userId:user.rest_id,count:18}))+'")</script>');
  }
  if(op==='UserMedia' && req.headers.referer?.includes('?stress')){
    const vars=JSON.parse(new URL(req.url,'https://x.com').searchParams.get('variables'));
    res.setHeader('content-type','application/json');
    if(!vars.cursor) return res.end(JSON.stringify({data:{posts:Array.from({length:30},(_,i)=>extra(i+100)),user,next_cursor:'page-two'}}));
    if(vars.cursor==='page-two' && !server.failedOnce){
      server.failedOnce=true;
      res.writeHead(503);
      return res.end('{}');
    }
    if(vars.cursor==='page-two') return res.end(JSON.stringify({data:{posts:[extra(130),extra(131),extra(132)],user,next_cursor:'pause'}}));
  }
  if(req.headers.referer?.includes('?stress') && op.startsWith('User')){
    res.writeHead(429,{'x-rate-limit-reset':String(Math.floor(Date.now()/1000)+60)});
    return res.end('{}');
  }
  if(op==='UserVideoTimeline' && req.headers.referer?.endsWith('/home')){
    const missing=extra(31);
    missing.legacy.extended_entities.media=[media('video','recovered')];
    return res.end(JSON.stringify({data:{posts:[missing],user}}));
  }
  if(host==='x.com' && req.url==='/home'){
    res.setHeader('content-type','text/html');
    return res.end('<!doctype html><body>'+[posts[0],posts[2],extra(31)].map(p=>
      '<article onclick="window.openedPost=true"><a href="/DemoCreator/status/'+p.rest_id+'">now</a>'+
      '<div role="group"><button>Reply</button><button>Like</button><button>Share</button></div></article>').join('')+
      '<script>fetch("/i/api/graphql/abcdefghijklmnopqrstuv/HomeTimeline")</script>');
  }
  if(host==='x.com' && ['/DemoCreator/media','/OtherDemo/media'].includes(req.url)){
    res.setHeader('content-type','text/html');
    return res.end('<!doctype html><body style="background:black"><script src="/main.js"></script><script>fetch("/i/api/graphql/abcdefghijklmnopqrstuv/UserMedia?variables=%7B%7D")</script>');
  }
  if(host==='pbs.twimg.com'||host==='video.twimg.com'){
    if(req.headers['sec-fetch-dest']==='video') return setTimeout(()=>res.end(),1800);
    requests.push(req.url);
    if(req.url.startsWith('/media/photo6?') && req.url.includes('name=orig')){
      res.writeHead(404);
      return res.end();
    }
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
    // On a cold profile the gallery mounts before the first media response.
    // Both initial and subsequent responses must render even at scrollTop 0.
    await page.goto('https://x.com/DemoCreator/media?cold');
    await page.locator('.xmr-tile').first().waitFor({timeout:4500});
    assert.equal(await page.locator('.xmr-scroll').evaluate(el=>el.scrollTop),0);
    await page.evaluate(()=>fetch('/i/api/graphql/abcdefghijklmnopqrstuv/UserVideoTimeline').then(r=>r.json()));
    await page.locator('.xmr-tile').nth(1).waitFor();
    assert.equal(await page.locator('.xmr-scroll').evaluate(el=>el.scrollTop),0);
    console.log('Cold gallery and late media at scrollTop 0 passed');
    await page.goto('https://x.com/DemoCreator/media');
    const btn=name=>page.getByRole('button',{name,exact:true});
    const tiles=page.locator('.xmr-tile');
    const originals=page.getByRole('switch',{name:'Original posts only'});
    await tiles.nth(9).waitFor();
    await btn('More options').click();
    await btn('Debug report').waitFor();
    await btn("X's view").waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await btn('More options').getAttribute('aria-expanded'),'false');
    for (const width of [320,390,540,600]) {
      await page.setViewportSize({width,height:700});
      assert.ok(await page.locator('.xmr-head').evaluate(head=>[head,...head.children].every(el=>el.scrollWidth<=el.clientWidth+1)));
    }
    console.log('Responsive controls and keyboard menu passed');
    assert.equal(await originals.isChecked(),false);
    await btn('Select').click();
    await btn('Select all').click();
    await originals.click();
    await btn('Download (0)').waitFor();
    assert.equal(await tiles.count(),3);
    assert.equal(await page.locator('.xmr-chip').first().textContent(),'All3');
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
    await page.locator('.xmr-lb-text a').first().waitFor();
    assert.deepEqual(await page.locator('.xmr-lb-text a').evaluateAll(as=>as.map(a=>a.pathname)),['/DemoGuest','/second']);
    await page.waitForTimeout(500);
    await btn('Like').evaluate(el=>el.click());
    assert.equal(writes.length,0);
    for(const [label,after] of [['Like','Liked'],['Bookmark','Saved'],['Liked','Like'],['Saved','Bookmark']]){
      await btn(label).click();
      await btn(after).waitFor();
    }
    assert.deepEqual(writes,['FavoriteTweet','CreateBookmark','UnfavoriteTweet','DeleteBookmark']
      .map(op=>[op,'POST',{tweet_id:posts[0].rest_id}]));
    await btn('Next').click();
    assert.equal(await page.locator('.xmr-lb-actions a').first().getAttribute('href'),'/DemoCreator/status/'+posts[0].rest_id+'/photo/2');
    await btn('Next').click();
    const vid=page.locator('.xmr-lb video');
    assert.equal(await vid.evaluate(v=>v.volume),0.25);
    await vid.evaluate(v=>{v.volume=0.41; v.muted=true});
    const worker=context.serviceWorkers().find(w=>w.url().endsWith('/src/downloads.js'));
    await worker.evaluate(async()=>{
      for(let i=0;i<100;i++){
        const {xmrAudio}=await chrome.storage.local.get('xmrAudio');
        if(xmrAudio?.muted && xmrAudio.volume===0.41) return;
        await new Promise(resolve=>setTimeout(resolve,30));
      }
      throw Error('Audio preference was not saved');
    });
    await btn('Previous').click();
    await btn('Next').click();
    assert.deepEqual(await vid.evaluate(v=>[v.volume,v.muted]),[0.41,true]);
    await btn('Previous').click();
    console.log('Viewer links, account actions on fixture posts and volume persistence passed');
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
    await btn('Cancel').click();
    const native=page.getByRole('switch',{name:'X photo viewer'});
    await native.click();
    // Stand in for X's client-side router. Losing the document would also
    // lose this marker and the gallery node.
    await page.evaluate(()=>{
      window.keptGrid=document.querySelector('.xmr-grid');
      window.addEventListener('popstate',()=>{
        document.querySelector('#mockViewer')?.remove();
        if(location.pathname.includes('/photo/')){
          const d=document.createElement('div');
          d.id='mockViewer'; d.role='dialog'; d.textContent='Photo popup';
          document.body.append(d);
        }
      });
    });
    await tiles.first().click();
    await page.waitForURL('**/status/'+posts[0].rest_id+'/photo/1');
    await page.locator('#mockViewer').waitFor();
    assert.equal(context.pages().length,1);
    await page.goBack();
    await tiles.first().waitFor();
    assert.equal(await page.evaluate(()=>window.keptGrid===document.querySelector('.xmr-grid')),true);
    assert.equal(await page.locator('.xmr-lb').count(),0);
    await native.click();
    await tiles.first().click();
    await btn('Next').click();
    await page.getByRole('link',{name:'View photo on X'}).click();
    await page.waitForURL('**/status/'+posts[0].rest_id+'/photo/2');
    await page.locator('#mockViewer').waitFor();
    assert.equal(context.pages().length,1);
    await page.goBack();
    await tiles.first().waitFor();
    const previous=pages.length;
    await page.waitForTimeout(2100);
    assert.equal(pages.length,previous,'no automatic loading while idle');
    await btn('Load more').click();
    await page.waitForTimeout(2300);
    assert.equal(pages.length,previous+1,'only one page requested');
    await page.goto('https://x.com/home');
    const arrow=page.locator('.xmr-post-save');
    await btn('Download all 3 files').waitFor();
    assert.equal(await arrow.count(),1);
    await arrow.evaluate(b=>b.click());
    assert.equal(await arrow.isEnabled(),true);
    await page.evaluate(()=>window.openedPost=false);
    await arrow.click();
    await arrow.getByText('Queued ✓').waitFor();
    assert.equal(await page.evaluate(()=>window.openedPost),false);
    assert.deepEqual(requests.slice(-3).map(u=>u.split('?')[0]),['/media/a','/media/b','/ext_tw_video/wave300.mp4']);
    await page.locator('article a').first().evaluate((a,id)=>a.href='/DemoCreator/status/'+id,posts[1].rest_id);
    await btn('Download media').click();
    await arrow.getByText('Queued ✓').waitFor();
    assert.match(requests.at(-1),/loop300\.mp4/);
    await page.locator('article').last().evaluate(article=>{
      const player=document.createElement('video');
      article.prepend(player);
      for(let i=2;i<=6;i++){
        const a=document.createElement('a');
        a.href=article.querySelector('a').href+'/photo/'+i;
        const image=new Image();
        image.src='https://pbs.twimg.com/media/photo'+i+'.jpg';
        a.append(image);
        article.append(a);
      }
    });
    const recovery=btn('Download media and find video');
    await recovery.waitFor();
    const lookups=pages.length;
    await recovery.click();
    await page.locator('article').last().getByText('Queued ✓').waitFor();
    assert.equal(pages.length,lookups+1);
    assert.match(requests.at(-7),/recovered300\.mp4/);
    assert.match(requests.at(-2),/photo6.*name=orig/);
    assert.match(requests.at(-1),/photo6.*name=large/);
    assert.match(requests.at(-1),/photo6/);
    await btn('Download all 6 files').waitFor();
    assert.ok(fs.readdirSync(files).includes('DemoCreator-2026-03-20-6.jpg'));
    console.log('On-demand video recovery and page pacing passed');
    console.log('Timeline mixed media, trusted clicks, recycled posts and GIFs passed');
    await page.goto('https://x.com/DemoCreator/media?stress');
    await tiles.nth(29).waitFor();
    const scroll=page.locator('.xmr-scroll');
    const before=pages.length;
    const pos=await scroll.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop});
    assert.ok(pos>0);
    await btn('Retry').waitFor();
    assert.equal(pages.length,before+1);
    assert.ok(decodeURIComponent(pages.at(-1)).includes('page-two'));
    assert.equal(await tiles.count(),30);
    assert.ok(await scroll.evaluate(el=>el.scrollTop)>pos-60);
    assert.equal(page.url(),'https://x.com/DemoCreator/media?stress');
    await btn('Retry').click();
    await tiles.nth(32).waitFor();
    assert.equal(pages.length,before+2);
    assert.ok(await scroll.evaluate(el=>el.scrollTop)>pos-60);
    await btn('Load more').click();
    await page.getByText(/X rate limit reached/).waitFor();
    const limited=pages.length;
    await btn('Load more').click();
    await page.waitForTimeout(2100);
    assert.equal(pages.length,limited);
    assert.equal(await tiles.count(),33);
    console.log('Cursor reuse, retry in place, scroll position and rate-limit pause passed');
  } catch(e) {
    console.error(await page.locator('body').innerText(),requests.slice(-12)); throw e;
  } finally {await context.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
