const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = vm.createContext({URL, chrome: {runtime: {onMessage: {addListener() {}}}}});
vm.runInContext(fs.readFileSync('src/downloads.js','utf8'), context);
const stem = 'Sample_User-2026-03-20-1';
const options = (url, name=stem) => context.downloadOptions({url, stem:name});
const image = 'https://pbs.twimg.com/media/abc123?format=png&name=small';
assert.equal(options(image).filename, stem+'.png');
assert.equal(new URL(options(image).url).searchParams.get('name'), 'orig');
assert.equal(options('https://pbs.twimg.com/media/img.jpeg').filename, stem+'.jpg');
assert.equal(options('https://video.twimg.com/tweet_video/demo.mp4?tag=1').filename,stem+'.mp4');
for (const name of ['../foo', 'a/b', '../'+stem, stem+'.exe']) assert.equal(options(image,name),null);
for (const url of ['http://pbs.twimg.com/media/test.jpg','https://pbs.twimg.com.invalid/media/p.jpg',
  'https://pbs.twimg.com/media/test.jpg?format=exe','https://video.twimg.com/clip.m3u8',
  'https://video.twimg.com@other.example/video.mp4','https://pbs.twimg.com/profile_images/test.jpg'])
  assert.equal(options(url),null);
console.log('Download validation passed');
