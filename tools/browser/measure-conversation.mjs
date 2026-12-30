// Offline visual timing comparison. Run from the repository root with PYTHON set.
// node tools/browser/measure-conversation.mjs runs/phase-4/after [path/to/relay/events.jsonl] [--baseline]
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {root, runPython} from './helpers.mjs';
import {chromium} from 'playwright';

const out = process.argv[2];
assert.ok(out, 'Choose a fresh output directory');
await mkdir(out);
const baseline = process.argv.includes('--baseline');
const relayPath = process.argv.slice(3).find(arg => arg !== '--baseline');
// Re-run the same instrumentation on the approved revision without switching worktrees.
const baselineFiles = new Map();
function webFile(folder, name) {
  if (!baseline) return {path:join(folder,'web',name)};
  if (!baselineFiles.has(name)) baselineFiles.set(name,execFileSync('git', [
    'show', '87d089672b58292e6e4f89f89cdc1bf6ee162b1d:tools/realtime_spectator/web/' + name,
  ], {cwd:root}));
  const contentType = name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html';
  return {body:baselineFiles.get(name),contentType};
}
const world = JSON.parse(runPython(['-c', 'import json; from parallax_relay.realtime import physics; print(json.dumps(physics.initial_world().snapshot()))']));
const roles = ['SPECTRA', 'PYRA', 'FLUX'];
const lines = ['Hold at the edge.', 'Motor is cool.', 'Cross now.'];
function fixture(name) {
  const rows = [{kind:'match', mode:'reactive', wall_seconds:0}, {kind:'state', world:structuredClone(world), wall_seconds:0}];
  if (name === 'vertical') Object.assign(rows[1].world.robots.FLUX, {x:768, y:256});
  const count = name === 'quiet' || name === 'vertical' ? 1 : 3;
  for (let w = 1; w <= count; w++) {
    const group = {window:w, phase:name === 'mixed' && w === 2 ? 'negotiate' : 'broadcast'};
    if (name === 'mixed' && w === 2) group.window = 1;
    const at = w - .5;
    rows.push({...group, kind:'phase_open', wall_seconds:at - .4});
    for (const [i,role] of roles.entries()) {
      rows.push({...group, kind:'ready', role, disposition:'ready', wall_seconds:at - .3 + i * .14});
    }
    for (const [i,role] of roles.entries()) {
      const label = 'W' + w + ' ' + role + ' ';
      const text = name === 'mixed' && w === 1 && !i ? (label + 'Wait for the signal. '.repeat(20)).slice(0,400) : label + lines[i];
      rows.push({...group, kind:'dialogue', role, text, wall_seconds:at});
    }
    rows.push({...group, kind:'phase_closed', wall_seconds:at});
  }
  return rows.map((row,i) => JSON.stringify({seq:i+1, run_id:'fixture-' + name, tick:0, window:1, ...row})).join('\n');
}

const browser = await chromium.launch({headless:true});
const summary = [];
async function sample(name, width, reducedMotion = 'no-preference', doubled = false) {
  const viewport = {width, height:width === 390 ? 844 : 850};
  const label = [name,width,reducedMotion].join('-') + (doubled ? '-2x' : '');
  const page = await browser.newPage({viewport, reducedMotion, serviceWorkers:'block'});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => {
    const {origin, pathname} = new URL(route.request().url());
    if (origin !== 'http://fixture.invalid') { errors.push(origin); return route.abort(); }
    if (pathname === '/api/status') return route.fulfill({json:{token:'fixture',status:'idle',run_id:'fixture',mode:'reactive'}});
    if (pathname === '/api/events') return route.fulfill({json:{run_id:'fixture',events:[],has_more:false,cursor:0}});
    if (pathname === '/favicon.ico') return route.fulfill({status:204});
    const folder = join(root, 'tools/realtime_spectator');
    if (/^\/art\/[\w/-]+\.png$/.test(pathname)) {
      const primary = join(root, 'parallax_relay', pathname);
      return readFile(primary).then(body => route.fulfill({body,contentType:'image/png'}),
        () => route.fulfill({path:join(folder,pathname)}));
    }
    if (pathname === '/' || /^\/[\w-]+\.(js|css)$/.test(pathname))
      return route.fulfill(webFile(folder,pathname === '/' ? 'index.html' : pathname.slice(1)));
    errors.push(pathname);
    return route.abort();
  });
  const start = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({time:start});
  await page.goto('http://fixture.invalid/');
  if (doubled) await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
  await page.locator('.recording-picker summary').click();
  let data = name === 'relay' ? await readFile(relayPath) : Buffer.from(fixture(name));
  if (name === 'crossing') {
    // Overlay a scripted discussion on public poses and contacts during a
    // crossing. The actors did not actually say these lines on this schedule.
    const relay = (await readFile(relayPath,'utf8')).trim().split('\n').map(JSON.parse);
    const origin = relay.find(r => r.event_kind==='rerouted').wall_seconds;
    const poses = relay.filter(r=>r.kind==='match' || (['state','consequence'].includes(r.kind) &&
      r.wall_seconds >= origin-.5 && r.wall_seconds < origin+5));
    const scene = poses.map(r => ({...r,wall_seconds:Math.max(0,(r.wall_seconds ?? 0)-origin+.5)}));
    const speech = fixture('burst').split('\n').map(JSON.parse).slice(2);
    for (const r of speech) {
      r.wall_seconds += .8;
      r.tick = scene.findLast(p => p.wall_seconds <= r.wall_seconds).tick;
    }
    const events = [...scene,...speech].sort((a,b)=>a.wall_seconds-b.wall_seconds);
    data = Buffer.from(events.map((row,i)=>JSON.stringify({...row,seq:i+1,run_id:'fixture-crossing'})).join('\n'));
  }
  if (name !== 'relay') await writeFile(join(out,name+'.jsonl'),data);
  await page.locator('#replay-file').setInputFiles({name:'events.jsonl',mimeType:'application/x-ndjson',buffer:data});
  await page.locator('#replay-play').waitFor();
  await page.clock.pauseAt(new Date(start.getTime() + 60000));
  await page.evaluate(async () => {
    const began = performance.now();
    // The original DOM cannot distinguish consecutive identical lines. Log the
    // same public sequence at the browser queue and turn boundary on both builds.
    const {Scene} = await import('/scene.js');
    const queue = Scene.prototype.queueSpeech, activate = Scene.prototype.setActiveSpeech;
    const arrivals = window.arrivals = {};
    let current;
    Scene.prototype.queueSpeech = function(message) {
      arrivals[message.seq] = performance.now()-began;
      return queue.call(this,message);
    };
    Scene.prototype.setActiveSpeech = function(message,...args) {
      current = message ? String(message.seq) : undefined;
      return activate.call(this,message,...args);
    };
    const trace = window.trace = [];
    let last = '';
    const sample = () => {
      const active = document.querySelector('.bubble.speaking');
      const events = [...document.querySelectorAll('#transcript article')].map(el => el.dataset.seq);
      const text = active?.querySelector('.bubble-message')?.textContent;
      const history = [...document.querySelectorAll('.caption-history-entry')].map(el => el.dataset.seq);
      const item = {events, active:active?.dataset.bubble, text, history,
        seq:active ? active.querySelector('.bubble-message')?.dataset.seq ?? current : undefined};
      const key = JSON.stringify(item);
      if (last !== key) { trace.push({ms:performance.now()-began,...item}); last = key; }
    };
    new MutationObserver(sample).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','class']});
    document.querySelector('#replay-play').click();
  });
  let elapsed = 0, selection;
  const shot = async ms => {
    await page.clock.runFor(ms-elapsed);
    elapsed = ms;
    await page.locator('#stage-viewport').screenshot({path:join(out,label+'-'+ms+'.png')});
    if (ms===2820 && name==='burst') await page.locator('#stage-shell').screenshot({path:join(out,label+'-stage.png')});
  };
  if (name === 'relay') {
    await shot(5700);
    await page.clock.runFor(45000);
  } else {
    await shot(860);
    await shot(2820);
    await page.evaluate(() => document.querySelector('#read-speech').click());
    const reader = await page.locator('#speech-reader-text').textContent();
    if (name==='burst') await page.locator('#speech-reader').screenshot({path:join(out,label+'-reader.png')});
    selection = {ms:elapsed,text:reader,seq:await page.locator('#speech-reader-text').getAttribute('data-seq')};
    await page.evaluate(() => document.querySelector('#speech-reader').close());
    await page.clock.runFor(['burst','mixed','crossing'].includes(name) ? 50000 : 5500);
    console.log(label, 'reader at 2820ms', reader.slice(0,25));
  }
  const {trace,arrivals} = await page.evaluate(() => ({trace:window.trace,arrivals:window.arrivals}));
  const endMs = name === 'relay' ? 50700 : elapsed + (['burst','mixed','crossing'].includes(name) ? 50000 : 5500);
  const count = trace.at(-1).events.length;
  const expected = data.toString().trim().split('\n').map(JSON.parse).filter(r=>r.kind==='dialogue');
  assert.equal(count,expected.length,label);
  assert.deepEqual(errors,[]);
  const first = trace.find(t=>t.events.length);
  const last = trace.find(t=>t.events.length===count);
  // DOM presentation is not a measure of human comprehension or paint latency.
  const playing = (t,r) => t.seq ? t.seq===String(r.seq) : t.active===r.role && t.text===r.text;
  const lines = expected.map(r => {
    const seq = String(r.seq);
    const received = trace.find(t => t.events.includes(seq));
    const shown = trace.find(t => t.ms>=received.ms && (playing(t,r) || t.history.includes(seq)));
    const active = trace.find(t => t.ms>=received.ms && playing(t,r));
    const ended = active && trace.find(t => t.ms>active.ms && !playing(t,r));
    assert.ok(Number.isFinite(arrivals[seq]),'Missing queue receipt ' + seq);
    return {run:r.run_id,seq,receiptMs:arrivals[seq],transcriptMs:received.ms,presentedMs:shown?.ms ?? null,
      activeMs:active?.ms ?? null,dismissedMs:ended?.ms ?? null};
  });
  const waiting = trace.map(t => lines.filter(l => l.transcriptMs<=t.ms && (l.presentedMs ?? Infinity)>t.ms));
  const final = trace.find(t=>t.events.length===count && playing(t,expected.at(-1)));
  const result = {label,baseline,browser:browser.version(),viewport,count,firstMs:first.ms,lastReceiptMs:last.ms,
    peakWaiting:Math.max(...waiting.map(list=>list.length)),
    maxWaitMs:Math.max(...lines.map(l=>(l.presentedMs ?? endMs)-l.transcriptMs)),
    stillWaiting:waiting.at(-1).length,
    lastActiveMs:final?.ms ?? null,lagMs:final ? final.ms-last.ms : null};
  console.log(result);
  summary.push(result);
  await writeFile(join(out,label+'.json'), JSON.stringify({...result,selection,lines,trace},null,2));
  await page.close();
}
try {
  for (const name of ['burst','quiet','mixed','vertical']) await sample(name,390);
  await sample('burst',390,'reduce');
  await sample('burst',1280);
  for (const width of [390,1280]) await sample('burst',width,'no-preference',true);
  if (relayPath) {
    await sample('relay',1280);
    for (const width of [390,1280]) await sample('crossing',width);
  }
  await writeFile(join(out,'conversation.json'), JSON.stringify(summary,null,2));
} finally { await browser.close(); }
