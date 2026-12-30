import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp, writeFile, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {python, root, results} from './helpers.mjs';

const {chromium} = await import('playwright');
const ROLES = ['SPECTRA', 'PYRA', 'FLUX'];
const SOURCE = 'public-voice-test';

function fixture(first, start = 1) {
  const robots = Object.fromEntries(ROLES.map((role, index) => [role,
    {x: 256 + index * 384, y: 0, vx: 0, vy: 0, grounded: true, facing: 1, pose: 'idle'}]));
  return [
    {kind: 'match', mode: 'reactive', room: 'Raised Span', wall_seconds: 0},
    {kind: 'state', world: {tick: 0, robots}, wall_seconds: 0},
    {kind: 'phase_open', phase: 'broadcast', wall_seconds: start - .1},
    ...[first, 'Heat is safe.', 'Right bridge powered.'].map((text, index) => ({
      kind: 'dialogue', phase: 'broadcast', role: ROLES[index], text, wall_seconds: start,
    })),
    {kind: 'phase_closed', phase: 'broadcast', wall_seconds: start},
    {kind: 'state', world: {tick: 1, robots}, wall_seconds: 14},
  ].map((row, index) => JSON.stringify({seq: index + 1, run_id: SOURCE, tick: 0, window: 1, ...row})).join('\n');
}

function fakeSpeech() {
  const engine = new EventTarget();
  const local = ['Spectra device', 'Pyra device', 'Flux device'].map((name, i) =>
    ({name, voiceURI: 'device' + i, localService: true, lang: 'en-US'}));
  const remote = {name: 'Online only', voiceURI: 'remote', localService: false, lang: 'en-US'};
  const log = window.voiceLog = [];
  let active = null;
  window.voiceList = [remote];
  window.voiceBehavior = 'normal';
  window.loadLocalVoices = () => {
    window.voiceList = [remote, ...local]; engine.dispatchEvent(new Event('voiceschanged'));
  };
  window.removeLocalVoices = () => {
    window.voiceList = [remote]; engine.dispatchEvent(new Event('voiceschanged'));
  };
  engine.getVoices = () => window.voiceList;
  Object.defineProperty(engine, 'speaking', {get: () => Boolean(active)});
  engine.speak = utterance => {
    if (active) log.push({event: 'overlap'});
    active = utterance;
    log.push({event: 'speak', text: utterance.text, voice: utterance.voice.voiceURI, volume: utterance.volume});
    if (window.voiceBehavior !== 'no-start') setTimeout(() => utterance.onstart?.(), 0);
    if (window.voiceBehavior === 'normal') setTimeout(() => {
      if (active === utterance) {active = null; utterance.onend?.();}
    }, 100);
  };
  engine.cancel = () => {
    const stale = active?.onstart;
    active = null;
    log.push({event: 'cancel'});
    setTimeout(() => stale?.(), 30);
  };
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  Object.defineProperty(window, 'speechSynthesis', {value: engine});
  let cloudActive = null;
  window.finishCloud = () => {
    if (!cloudActive) throw Error('There is no playing cloud clip.');
    log.push({event:'cloud-end', role:cloudActive.role, tick:Number(document.querySelector('#stage').dataset.tick)});
    cloudActive.onended?.();
  };
  window.Audio = class {
    play() {
      const mutedOnStart = this.muted === true;
      this.onplaying?.();
      if (!this.muted) {
        if (cloudActive) log.push({event: 'overlap'});
        this.mutedOnStart = mutedOnStart;
        this.role = document.querySelector('#match-speaker').textContent;
        cloudActive = this;
        log.push({event: 'cloud-play', mutedOnStart, role: this.role});
      }
      return Promise.resolve();
    }
    pause() {
      if (cloudActive === this) {
        cloudActive = null;
        log.push({event: 'cloud-stop'});
      }
    }
    removeAttribute() {}
    load() {}
  };
  requestAnimationFrame(function checkCaption() {
    if (cloudActive?.mutedOnStart && cloudActive.role !== document.querySelector('#match-speaker')?.textContent) {
      log.push({event:'stale-caption-audio'});
    }
    requestAnimationFrame(checkCaption);
  });
}

async function launch(t, phone = false, {shortPlanningWindow = false} = {}) {
  const temporary = await mkdtemp(join(tmpdir(), 'parallax-voice-browser-'));
  const entry = shortPlanningWindow ?
    ['-c', 'import runpy; import parallax_relay.realtime.session as session; ' +
      'session.PLANNING_SPEECH_SECONDS = 5.0; runpy.run_module("parallax_relay.realtime", run_name="__main__")'] :
    ['-m', 'parallax_relay.realtime'];
  const server = spawn(python, [...entry, '--play', '--no-browser',
    '--out', join(temporary, 'offline')], {cwd: root, stdio: ['ignore', 'pipe', 'pipe']});
  let stderr = '';
  server.stderr.on('data', chunk => {stderr += chunk;});
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      server.kill(); await new Promise(resolve => server.once('exit', resolve));
    }
    assert.equal(stderr, '');
  });
  const url = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(Error('Offline launch timed out')), 10000);
    server.once('error', error => {clearTimeout(timer); reject(error);});
    server.once('exit', code => {clearTimeout(timer); reject(Error('Offline launcher exited ' + code));});
    server.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
  });
  const browser = await chromium.launch({headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: phone ? {width:390, height:844} : {width:1280, height:900},
    hasTouch: phone, serviceWorkers: 'block'});
  const origin = new URL(url).origin, external = [], errors = [];
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.fallback();
    external.push(route.request().url());
    return route.abort();
  });
  page.on('pageerror', error => errors.push(String(error)));
  t.after(() => { assert.deepEqual(external, []); assert.deepEqual(errors, []); });
  page.setDefaultTimeout(12000);
  await page.addInitScript(fakeSpeech);
  return {page, url};
}

const content = name => ({name: 'recording.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from(name)});
async function checked(page, attempt) {
  try { return await attempt; }
  catch (error) {
    const detail = await page.evaluate(() => {
      const ids = ['voice-status', 'voice-enable', 'voice-import', 'voice-reader-status', 'speech-reader-text',
        'transcript', 'replay-label', 'replay-feedback', 'match-speaker'];
      const result = Object.fromEntries(ids.map(id => [id, document.getElementById(id)?.textContent.slice(0, 240)]));
      return {...result, voiceLog:window.voiceLog};
    });
    throw Error(JSON.stringify(detail), {cause:error});
  }
}
const importFile = async (page, contents) => {
  await page.locator('#replay-file').setInputFiles(content(contents));
  await page.waitForFunction(() => document.querySelector('#replay-file').files.length === 0);
};

async function configureMockOpenAI(page, url, {planning} = {}) {
  await page.route(url + 'api/status', async route => {
    const response = await route.fetch();
    const status = await response.json();
    if (planning !== undefined) status.planning_speech = planning;
    await route.fulfill({response, json:{...status, speech:{provider:'openai', model:'gpt-realtime-2.1-mini',
      configured:true, voices:['marin','coral','cedar'], defaults:{SPECTRA:'marin',PYRA:'coral',FLUX:'cedar'}}}});
  });
}

test('local and unavailable voices preserve the same transcript and expose controls in fullscreen and the reader', {timeout:40000}, async t => {
  const {page, url} = await launch(t, true);
  await page.goto(url);
  await page.locator('#voice-settings summary').click();
  assert.equal(await page.locator('#voice-enable').isDisabled(), true);
  assert.match(await page.locator('#voice-availability').textContent(), /No device voice/);
  await importFile(page, fixture('Check the bridge.'));
  await page.locator('.recording-picker summary').tap();
  await page.locator('#replay-play').tap();
  await page.waitForFunction(() => document.querySelectorAll('#transcript article').length === 3);
  const readText = () => page.locator('#transcript article p').allTextContents();
  const baseline = await readText();
  assert.deepEqual(await page.evaluate(() => window.voiceLog), []);

  await page.evaluate(() => window.loadLocalVoices());
  await page.locator('#voice-enable').tap();
  assert.equal(await page.locator('#voice-spectra').inputValue(), 'device0');
  assert.equal(await page.locator('#voice-flux').inputValue(), 'device2');
  assert.equal(await page.locator('#voice-spectra option[value=remote]').count(), 0);
  await page.locator('#replay-position').fill('0'); await page.locator('#replay-position').dispatchEvent('input');
  assert.deepEqual(await page.evaluate(() => window.voiceLog), []);
  await page.locator('#replay-play').tap();
  await checked(page, page.waitForFunction(() => window.voiceLog.some(item => item.text === 'Check the bridge.'), null, {timeout:5000}));
  assert.deepEqual(await readText(), baseline);
  await page.locator('#voice-settings summary').tap();
  await page.locator('#stage-fullscreen').tap();
  await page.locator('#stage-shell[data-presentation]').waitFor();
  await page.locator('#speech-latest').tap();
  await page.locator('#speech-reader[open]').waitFor();
  await page.evaluate(() => {window.voiceBehavior = 'no-end';});
  await page.locator('#voice-read').tap();
  await page.waitForFunction(() => window.voiceLog.some(item => item.text === 'Right bridge powered.' && item.voice === 'device2'));
  await page.locator('#voice-reader-actions [data-voice-mute]').tap();
  assert.equal(await page.locator('#voice-reader-actions [data-voice-mute]').getAttribute('aria-pressed'), 'true');
  await page.locator('#voice-reader-actions [data-voice-mute]').tap();
  await page.locator('#voice-read').tap();
  await page.locator('#voice-reader-actions [data-voice-stop]').tap();
  await page.locator('#voice-read').tap();
  await page.getByRole('button', {name:'Return to conversation'}).tap();
  await page.waitForFunction(() => window.voiceLog.at(-1)?.event === 'cancel');
  assert.equal(await page.locator('#voice-stage-actions [data-voice-stop]').isVisible(), true);
  assert.equal(await page.evaluate(() => window.voiceLog.some(item => item.event === 'overlap')), false);
  await mkdir(join(results,'voice'), {recursive:true});
  await page.screenshot({path:join(results,'voice','fullscreen-compact.png')});
  await writeFile(join(results,'voice','local-engine.json'), JSON.stringify({transcript:baseline,
    log:await page.evaluate(() => window.voiceLog)}, null, 2));
});

test('caption hold silences automatic speech and voice disappearance still allows opt-out', {timeout:45000}, async t => {
  const {page, url} = await launch(t);
  await page.goto(url);
  await page.locator('#voice-settings summary').click();
  await page.evaluate(() => {window.loadLocalVoices(); window.voiceBehavior = 'no-end';});
  const toggle = page.locator('#voice-enable');
  await toggle.click();
  await importFile(page, fixture('First released line.'));
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-play').click();
  await page.waitForFunction(() => window.voiceLog.some(item => item.event === 'speak'));
  await page.locator('#speech-pause').click();
  assert.equal(await page.locator('#speech-pause').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.evaluate(() => window.voiceLog.map(item => item.event)), ['speak', 'cancel']);
  await page.locator('#speech-step').click();
  assert.equal(await page.locator('#match-speaker').textContent(), 'PYRA');
  assert.deepEqual(await page.evaluate(() => window.voiceLog.map(item => item.event)), ['speak', 'cancel']);
  await page.locator('#read-speech').click();
  await page.locator('#voice-read').click();
  await page.waitForFunction(() => window.voiceLog.at(-1)?.text === 'Heat is safe.');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.voiceLog.at(-1)?.event === 'cancel');
  await page.evaluate(() => window.removeLocalVoices());
  assert.equal(await toggle.textContent(), 'Disable voices');
  assert.equal(await toggle.isEnabled(), true);
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  await page.evaluate(() => window.loadLocalVoices());
  assert.equal(await toggle.textContent(), 'Enable voices');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  await page.locator('#speech-pause').click();
  assert.equal(await page.evaluate(() => window.voiceLog.filter(item => item.event === 'speak').length), 2);
});

test('delayed OpenAI captions play on the active robot without holding the scripted match', {timeout:45000}, async t => {
  const {page, url} = await launch(t);
  await configureMockOpenAI(page, url, {planning:false});
  const requests = [];
  await page.route(url + 'api/speech', async route => {
    const request = route.request().postDataJSON();
    if (request.action !== 'synthesize') return route.fulfill({json:{ok:true}});
    requests.push({kind:request.kind, role:request.role, seq:request.seq});
    // Cross the former 950 ms cutoff while preserving enough of the caption to play.
    await new Promise(resolve => setTimeout(resolve, 1250));
    await route.fulfill({contentType:'audio/wav', body:Buffer.from('mock audio')});
  });
  await page.goto(url);
  await page.locator('#voice-settings summary').click();
  await page.locator('#voice-provider').selectOption('openai');
  await page.locator('#voice-enable').click();
  await page.locator('[data-voice-preview="SPECTRA"]:enabled').waitFor();
  await page.locator('#voice-settings summary').click();
  await page.locator('#start:enabled').click();
  await checked(page, page.waitForFunction(() => window.voiceLog.some(item =>
    item.event === 'cloud-play' && item.role !== 'SPECTRA')));
  const log = await page.evaluate(() => window.voiceLog);
  assert.deepEqual(log.slice(0, 2), [{event:'cloud-play', mutedOnStart:true, role:'SPECTRA'}, {event:'cloud-stop'}]);
  assert.equal(log[2].event, 'cloud-play');
  assert.equal(log[2].mutedOnStart, true);
  const next = requests.find(request => request.role === log[2].role);
  assert.equal(next.kind, 'auto');
  assert.ok(requests[0].seq < next.seq);
  await page.locator('#speech-pause').click();
  await page.waitForFunction(() => document.querySelector('#result').textContent.includes('Checkpoint complete'));
  assert.equal(await page.locator('#stage').getAttribute('data-tick'), '200');
  assert.equal(await page.evaluate(() => window.voiceLog.some(item =>
    item.event === 'overlap' || item.event === 'stale-caption-audio')), false);
});

test('designated planning voices finish before movement even when FLUX crosses the start deadline', {timeout:45000}, async t => {
  const {page, url} = await launch(t, false, {shortPlanningWindow:true});
  await configureMockOpenAI(page, url);
  const requests = [];
  const grants = [];
  page.on('response', response => {
    if (response.url() !== url + 'api/planning-speech') return;
    const payload = response.request().postDataJSON();
    if (payload.started) grants.push({seq:payload.seq, status:response.status()});
  });
  await page.route(url + 'api/speech', async route => {
    const request = route.request().postDataJSON();
    if (request.action !== 'synthesize') return route.fulfill({json:{ok:true}});
    requests.push({kind:request.kind, role:request.role, seq:request.seq});
    await new Promise(resolve => setTimeout(resolve, 250));
    await route.fulfill({contentType:'audio/wav', body:Buffer.from('mock planning audio')});
  });
  await page.goto(url);
  await page.locator('#voice-settings summary').click();
  await page.locator('#voice-provider').selectOption('openai');
  await page.locator('#voice-enable').click();
  await page.locator('[data-voice-preview="SPECTRA"]:enabled').waitFor();
  await page.locator('#voice-settings summary').click();
  const start = page.waitForResponse(response => response.url() === url + 'api/start');
  await page.locator('#start:enabled').click();
  const started = await start;
  assert.equal(started.status(), 200, JSON.stringify(await started.json()));
  for (const role of ROLES) {
    await checked(page, page.waitForFunction(role => window.voiceLog.some(item => item.event === 'cloud-play' &&
      item.role === role), role));
    await page.waitForFunction(() => document.querySelector('#phase').textContent === 'Finishing spoken planning');
    assert.equal(await page.locator('#stage').getAttribute('data-tick'), '0');
    assert.equal(await page.locator('#match-speaker').textContent(), role);
    if (role === 'FLUX') {
      // The launcher's five-second start window expires while this audio is still playing.
      await page.waitForTimeout(5250);
      assert.equal(await page.locator('#stage').getAttribute('data-tick'), '0');
      assert.equal(await page.locator('#match-speaker').textContent(), 'FLUX');
    }
    await page.evaluate(() => window.finishCloud());
  }
  await page.waitForFunction(() => Number(document.querySelector('#stage').dataset.tick) > 0);
  const observedMovementTick = Number(await page.locator('#stage').getAttribute('data-tick'));
  await page.locator('#voice-stage-actions [data-voice-mute]').click();
  const log = await page.evaluate(() => window.voiceLog);
  assert.deepEqual(log.filter(item=>item.event === 'cloud-end'), ROLES.map(role => ({event:'cloud-end',role,tick:0})));
  assert.deepEqual(log.slice(0,9).map(item=>item.event), ['cloud-play','cloud-end','cloud-stop',
    'cloud-play','cloud-end','cloud-stop','cloud-play','cloud-end','cloud-stop']);
  assert.deepEqual(requests.slice(0, 3).map(({kind,role}) => [kind,role]), ROLES.map(role => ['auto',role]));
  assert.deepEqual(grants.slice(0, 3), requests.slice(0, 3).map(({seq}) => ({seq, status:200})));
  assert.equal(log.some(item => item.event === 'overlap' || item.event === 'stale-caption-audio'), false);
  await page.waitForFunction(() => document.querySelector('#result').textContent.includes('Checkpoint complete'));
  assert.equal(await page.locator('#stage').getAttribute('data-tick'), '200');
  await mkdir(join(results,'voice'), {recursive:true});
  await writeFile(join(results,'voice','planning-before-movement.json'), JSON.stringify({
    speech:log.slice(0,9), requests:requests.slice(0,3), grants:grants.slice(0,3),
    observedMovementTick, checkpointTick:200,
  }, null, 2) + '\n');
});

test('mocked OpenAI import consent remains attached to one successful import and rejects late audio', {timeout:35000}, async t => {
  const {page, url} = await launch(t);
  const calls = [];
  let unblock;
  const pending = new Promise(resolve => {unblock = resolve;});
  await configureMockOpenAI(page, url);
  await page.route(url + 'api/speech', async route => {
    const json = route.request().postDataJSON();
    calls.push(json);
    if (json.action === 'synthesize') {
      if (json.text === 'Recording A.') await pending;
      await route.fulfill({contentType:'audio/wav', body:Buffer.from('mock audio')});
    } else await route.fulfill({json:{ok:true}});
  });
  try {
    await page.goto(url);
    await page.locator('#voice-settings summary').click();
    await page.locator('#voice-provider').selectOption('openai');
    await page.locator('#voice-enable').click();
    await importFile(page, fixture('Recording A.', 3));
    await page.locator('.recording-picker summary').click();
    await page.locator('#voice-import').click();
    await page.locator('#replay-position').fill('4'); await page.locator('#replay-position').dispatchEvent('input');
    await page.locator('#speech-latest').click();
    const initialRequest = page.waitForRequest(request => request.url() === url + 'api/speech' &&
      request.postDataJSON()?.action === 'synthesize');
    await page.locator('#voice-read:enabled').click();
    assert.equal((await checked(page, initialRequest)).postDataJSON().text, 'Recording A.');
    await importFile(page, 'invalid json');
    assert.equal(await page.locator('#voice-reader-actions').isVisible(), true);
    assert.equal(await page.locator('#speech-reader-text').textContent(), 'Recording A.');
    await importFile(page, fixture('Recording B.', 3));
    assert.equal(await page.locator('#voice-import').getAttribute('aria-pressed'), 'false');
    unblock();
    await page.locator('#replay-position').fill('4'); await page.locator('#replay-position').dispatchEvent('input');
    await page.locator('#speech-latest').click();
    assert.equal(await page.locator('#voice-read').isDisabled(), true);
    await page.keyboard.press('Escape');
    await page.locator('#voice-import').click();
    await page.locator('#speech-latest').click();
    await page.locator('#voice-read:enabled').click();
    await page.waitForFunction(() => window.voiceLog.some(item => item.event === 'cloud-play'));
    const syntheses = calls.filter(item=>item.action==='synthesize');
    assert.deepEqual(syntheses.map(item=>item.text), ['Recording A.', 'Recording B.']);
    assert.notEqual(syntheses[0].source, syntheses[1].source);
    assert.equal(await page.evaluate(() => window.voiceLog.filter(item => item.event === 'cloud-play').length), 1);
  } finally {unblock();}
});
