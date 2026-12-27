// Reproducible, offline spectator measurements. Run with PYTHON pointing at the
// project's virtual environment; the JSON path is supplied as the first argument.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {root, python, runPython} from './helpers.mjs';

process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
const {chromium} = await import('playwright');
const destination = resolve(process.argv[2] || 'runs/phase-2d/measurement.json');
const output = dirname(destination);
await mkdir(output, {recursive: true});
const child = spawn(python, ['-m', 'parallax_relay.realtime', '--offline', 'reactive', '--spectate'],
  {cwd: root, stdio: ['ignore', 'pipe', 'pipe']});
let stdout = '', stderr = '', browser;
child.stdout.on('data', data => { stdout += data; });
child.stderr.on('data', data => { stderr += data; });

try {
  const origin = await new Promise((resolveURL, reject) => {
    const timer = setTimeout(() => reject(Error(`Server timed out: ${stdout}\n${stderr}`)), 20000);
    child.once('error', reject);
    child.once('exit', code => reject(Error(`Server exited ${code}: ${stderr}`)));
    child.stdout.on('data', () => {
      const match = stdout.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (match) { clearTimeout(timer); resolveURL(match[0]); }
    });
  });
  browser = await chromium.launch({headless: true});
  const context = await browser.newContext({viewport: {width: 1280, height: 850}, reducedMotion: 'no-preference'});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => {
    window.measurement = {responses: {}, frameDeltas: [], input: [], spriteChanges: {}};
    const json = Response.prototype.json;
    Response.prototype.json = async function() {
      const data = await json.call(this);
      for (const event of data?.events || []) {
        if (event.kind === 'ready' && event.role === 'PYRA') window.measurement.responses.ready = performance.now();
        if (event.kind === 'dialogue' && event.role === 'SPECTRA') window.measurement.responses.dialogue = performance.now();
      }
      return data;
    };
  });
  await page.goto(origin);
  await page.locator('#connection').filter({hasText: /^Connected$/}).waitFor();
  const initial = await page.evaluate(async () => {
    const status = await (await fetch('/api/status')).json();
    const page = await (await fetch('/api/events?after=0', {headers: {'X-Relay-Token': status.token}})).json();
    return {runId: status.run_id, events: page.events};
  });
  const journal = [...initial.events];
  await page.route('**/api/events?after=*', async route => {
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    const events = journal.filter(event => event.seq > after);
    await route.fulfill({json: {events, cursor: journal.at(-1)?.seq || 0, run_id: initial.runId, has_more: false}});
  });
  const append = event => journal.push({...event, tick: 0, seq: (journal.at(-1)?.seq || 0) + 1});
  const world = JSON.parse(runPython(['-c',
    'import json; from parallax_relay.realtime import physics; print(json.dumps(physics.initial_world().snapshot()))']));
  append({kind: 'state', world});
  await page.locator('[data-robot="SPECTRA"] .robot-art:visible').waitFor();
  await page.evaluate(() => {
    const m = window.measurement;
    const ready = document.querySelector('[data-ready="PYRA"]');
    new MutationObserver(() => {
      if (ready.dataset.state === 'ready' && m.responses.ready && !m.readyPaint) {
        requestAnimationFrame(() => { m.readyPaint = performance.now(); });
      }
    }).observe(ready, {attributes: true, attributeFilter: ['data-state']});
    new MutationObserver(() => {
      if (document.querySelector('.bubble.speaking') && m.responses.dialogue && !m.speechPaint) {
        requestAnimationFrame(() => { m.speechPaint = performance.now(); });
      }
    }).observe(document.querySelector('#bubbles'), {subtree: true, attributes: true, attributeFilter: ['class']});
    for (const actor of document.querySelectorAll('[data-robot] .robot-art')) {
      const role = actor.parentElement.dataset.robot;
      m.spriteChanges[role] = 0;
      let last = actor.style.backgroundPosition;
      new MutationObserver(() => {
        if (actor.style.backgroundPosition !== last) { m.spriteChanges[role]++; last = actor.style.backgroundPosition; }
      }).observe(actor, {attributes: true, attributeFilter: ['style']});
    }
    document.querySelector('#speech-pause').addEventListener('click', event => {
      const processed = performance.now();
      const start = event.timeStamp;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        m.input.push({delayMs: processed - start, feedbackMs: performance.now() - start});
      }));
    }, {capture: true});
    let previous = 0;
    function frame(now) {
      if (previous && m.running) m.frameDeltas.push(now - previous);
      previous = now;
      if (m.running) requestAnimationFrame(frame);
    }
    m.running = true;
    requestAnimationFrame(frame);
  });
  append({kind: 'phase_open', window: 1, phase: 'broadcast'});
  await page.locator('#phase').filter({hasText: /^Broadcast$/}).waitFor();
  const before = await page.locator('#stage').getAttribute('data-tick');
  await page.locator('#stage-viewport').screenshot({path: resolve(output, 'inference-start.png')});
  const started = Date.now();
  for (let i = 0; i < 8; i++) {
    await page.locator('#speech-pause').click();
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(Math.max(0, 4000 - (Date.now() - started)));
  append({kind: 'ready', window: 1, phase: 'broadcast', role: 'SPECTRA', disposition: 'ready'});
  await page.waitForTimeout(Math.max(0, 7000 - (Date.now() - started)));
  append({kind: 'ready', window: 1, phase: 'broadcast', role: 'FLUX', disposition: 'ready'});
  await page.locator('#stage-viewport').screenshot({path: resolve(output, 'inference-middle.png')});
  await page.waitForTimeout(Math.max(0, 10000 - (Date.now() - started)));
  const after = await page.locator('#stage').getAttribute('data-tick');
  await page.locator('#stage-viewport').screenshot({path: resolve(output, 'inference-end.png')});
  append({kind: 'ready', window: 1, phase: 'broadcast', role: 'PYRA', disposition: 'ready'});
  await page.locator('[data-ready="PYRA"]').filter({hasText: /Ready/}).waitFor();
  append({kind: 'dialogue', window: 1, phase: 'broadcast', role: 'SPECTRA', text: 'The bridge is ahead.'});
  append({kind: 'phase_closed', window: 1, phase: 'broadcast'});
  await page.locator('.bubble.speaking').waitFor();
  await page.waitForTimeout(100);
  const data = await page.evaluate(() => {
    const m = window.measurement;
    m.running = false;
    return {...m, userAgent: navigator.userAgent};
  });
  assert.equal(before, after, 'The synthetic public phase must not advance simulation tick.');
  assert.equal(data.input.length, 8);
  assert.ok(data.readyPaint >= data.responses.ready && data.speechPaint >= data.responses.dialogue);
  assert.deepEqual(errors, []);
  const stats = values => {
    const sorted = [...values].sort((a, b) => a - b);
    const percentile = p => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
    return {count: sorted.length, median: percentile(.5), p95: percentile(.95), max: sorted.at(-1)};
  };
  const result = {
    scenario: 'synthetic ten-second broadcast, frozen initial Raised Span world, late PYRA reply',
    capturedAt: new Date().toISOString(), browser: data.userAgent, browserVersion: browser.version(),
    viewport: '1280x850', reducedMotion: 'no-preference',
    waitMs: Date.now() - started, tickBefore: before, tickAfter: after,
    frameIntervalMs: stats(data.frameDeltas), inputDelayMs: stats(data.input.map(x => x.delayMs)),
    inputToPaintMs: stats(data.input.map(x => x.feedbackMs)),
    readyDecodeToPaintMs: data.readyPaint - data.responses.ready,
    speechDecodeToPaintMs: data.speechPaint - data.responses.dialogue,
    idleSpriteFrameChanges: data.spriteChanges,
    rawFrameIntervalsMs: data.frameDeltas, individualInputMs: data.input,
    definitions: 'Frame intervals use requestAnimationFrame; input delay is event timestamp to capture handler; input-to-paint spans two animation frames; decode-to-paint starts after response JSON parsing and ends at the next animation frame after the corresponding DOM update. These are scheduling proxies, not physical display paint or scanout measurements.',
  };
  await writeFile(destination, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
} finally {
  if (browser) await browser.close();
  if (child.exitCode === null && child.signalCode === null) {
    child.kill();
    await new Promise(resolveExit => child.once('exit', resolveExit));
  }
  if (stderr) throw Error('Server stderr: ' + stderr);
}
