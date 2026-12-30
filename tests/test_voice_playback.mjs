import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DEADLINES, SpeechPlayback, localAdapter, openAIAdapter} from '../tools/realtime_spectator/web/voice-playback.js';

const line = (seq = 1, sourceId = 'source1') =>
  ({seq, sourceId, runId: 'run', viewerSession: 'viewer', role: 'SPECTRA', text: 'Turn right.'});

function harness(id = 'local') {
  let now = 0;
  let serial = 0;
  const timers = new Map(), starts = [], log = [], controls = [];
  const playback = new SpeechPlayback({
    now: () => now,
    later(callback, delay) { const id = ++serial; timers.set(id, [now + delay, callback]); return id; },
    clear(id) { timers.delete(id); },
    status: text => log.push(text),
    isCurrent: entry => entry.sourceId === 'source1',
  });
  const adapter = {id, start(callbacks) {
    starts.push(callbacks);
    return {
      cancel: () => controls.push('cancel'),
      volume(value) { controls.push(value); return true; },
    };
  }};
  const advance = (value, dispatch = true) => {
    now = value;
    if (!dispatch) return;
    for (const [id, [time, callback]] of timers) {
      if (time <= now) { timers.delete(id); callback(); }
    }
  };
  return {playback, adapter, starts, log, controls, advance};
}

test('silent by default, mute and zero volume silence every source', () => {
  const {playback, adapter, starts, controls} = harness();
  playback.caption(line(), () => 1000, adapter);
  playback.play('preview', line(), adapter);
  assert.equal(starts.length, 0);
  playback.enabled = true;
  playback.caption(line(2), () => 1000, adapter);
  assert.equal(starts.length, 1);
  assert.equal(starts[0].start(), true);
  playback.setVolume(.4);
  playback.setVolume(0);
  assert.deepEqual(controls, [.4, 'cancel']);
  assert.equal(starts[0].start(), false);
  playback.caption(line(3), () => 1000, adapter);
  playback.setVolume(.7);
  playback.caption(line(3), () => 1000, adapter);
  playback.muted = true;
  playback.play('manual', line(), adapter);
  assert.equal(starts.length, 1);
});

test('manual overrides automatic and preview, skips handoffs, and permits the next new caption', () => {
  const {playback, adapter, starts, controls} = harness();
  playback.enabled = true;
  playback.caption(line(), () => 1000, adapter);
  playback.play('preview', line(), adapter);
  playback.play('manual', line(), adapter);
  playback.caption(line(2), () => 1000, adapter);
  playback.play('preview', line(), adapter);
  assert.deepEqual(starts.map(item => item.source), ['auto', 'preview', 'manual']);
  assert.equal(starts[0].start(), false);
  assert.equal(starts[2].start(), true);
  playback.play('manual', line(2), adapter);
  starts[2].finished();
  assert.equal(starts[3].start(), true);
  starts[3].finished();
  playback.caption(line(2), () => 1000, adapter);
  playback.caption(line(3), () => 1000, adapter);
  assert.deepEqual(controls, ['cancel', 'cancel', 'cancel', 'cancel']);
  assert.equal(starts.at(-1).entry.seq, 3);
});

test('exact start cutoff and minimum remaining time are checked before audible start', () => {
  for (const cut of [449, 450, 451]) {
    const {playback, adapter, starts, advance} = harness();
    playback.enabled = true;
    playback.caption(line(), () => 650, adapter);
    advance(cut, false);
    assert.equal(starts[0].start(), cut < 450);
  }
  for (const remaining of [649, 650, 651]) {
    const {playback, adapter, starts} = harness();
    playback.enabled = true;
    playback.caption(line(), () => remaining, adapter);
    assert.equal(starts.length, remaining >= 650 ? 1 : 0);
  }
  const {playback, adapter, starts} = harness();
  playback.enabled = true;
  let remaining = 850;
  playback.caption(line(), () => remaining, adapter);
  remaining = 649;
  assert.equal(starts[0].ready(), false);
  assert.equal(starts[0].start(), false);
});

test('delayed cloud caption plays only before its own handoff', () => {
  const {playback, adapter, starts, advance, controls} = harness('openai');
  playback.enabled = true;
  let remaining = 2000;
  playback.caption(line(), () => remaining, adapter);
  advance(1400);
  remaining = 600;
  assert.equal(starts[0].ready(), true);
  assert.equal(starts[0].start(), true);
  advance(2000);
  assert.deepEqual(controls, ['cancel']);
  playback.caption({...line(2), role: 'PYRA'}, () => 2000, adapter);
  assert.equal(starts[0].start(), false);
  starts[0].finished();
  assert.equal(starts[1].start(), true);
});

test('cloud automatic start is bounded by usable caption time and the provider start limit', () => {
  for (const [duration, cutoff] of [[2000, 1600], [6000, 3000]]) {
    for (const offset of [-1, 0, 1]) {
      const {playback, adapter, starts, advance, controls} = harness('openai');
      playback.enabled = true;
      let remaining = duration;
      playback.caption(line(), () => remaining, adapter);
      remaining -= cutoff + offset;
      advance(cutoff + offset);
      assert.equal(starts[0].start(), offset < 0);
      assert.deepEqual(controls, offset < 0 ? [] : ['cancel']);
    }
  }
  const {playback, adapter, starts} = harness('openai');
  playback.enabled = true;
  playback.caption(line(), () => 400, adapter);
  assert.equal(starts.length, 0);
});

test('cloud caption stays muted if the playing event arrives too late', async () => {
  const {playback, advance} = harness();
  const audio = {
    play() { assert.equal(this.muted, true); },
    pause() { assert.equal(this.muted, true); },
    removeAttribute() {},
    load() {},
  };
  const cloud = openAIAdapter(() => ({result: Promise.resolve(new Blob(['audio']))}), () => audio);
  playback.enabled = true;
  playback.caption(line(), () => 2000, cloud);
  await Promise.resolve();
  const onplaying = audio.onplaying;
  advance(1600, false);
  onplaying();
  assert.equal(audio.muted, true);
  assert.equal(audio.onplaying, null);
});

test('planning waits for host permission and a short line can finish past its text-based allowance', async () => {
  const {playback, advance} = harness();
  playback.enabled = true;
  let approve, created = 0, finished;
  const granted = new Promise(resolve => {approve = resolve;});
  const audio = {play() { this.onplaying(); }, pause() {}, removeAttribute() {}, load() {}};
  const cloud = openAIAdapter(() => ({result: Promise.resolve(new Blob(['audio']))}), () => {
    created++;
    return audio;
  });
  playback.play('planning', line(), cloud, undefined, {
    authorize: () => granted, settled: played => {finished = played;},
  });
  await Promise.resolve();
  assert.equal(created, 0);
  approve(true);
  await Promise.resolve();
  assert.equal(created, 1);
  advance(5000);
  audio.onplaying();  // Some browsers repeat this callback after a brief stall.
  assert.equal(audio.muted, false);
  assert.equal(finished, undefined);
  audio.onended();
  assert.equal(finished, true);
});

test('a planning grant arriving after cancellation stays silent', async () => {
  const {playback} = harness();
  playback.enabled = true;
  let approve, created = 0, finished;
  const granted = new Promise(resolve => {approve = resolve;});
  const cloud = openAIAdapter(() => ({result: Promise.resolve(new Blob(['audio']))}), () => { created++; });
  playback.play('planning', line(), cloud, undefined, {
    authorize: () => granted, settled: played => {finished = played;},
  });
  await Promise.resolve();
  playback.cancel('planning');
  approve(true);
  await Promise.resolve();
  assert.equal(created, 0);
  assert.equal(finished, false);
});

for (const kind of ['auto', 'manual', 'preview']) {
  test(kind + ' releases priority after missing start and completion callbacks', () => {
    const {playback, adapter, starts, advance, log} = harness();
    playback.enabled = true;
    const submit = seq => kind === 'auto' ?
      playback.caption(line(seq), () => 1000, adapter) : playback.play(kind, line(seq), adapter);
    submit(1);
    advance(DEADLINES.local[kind]);
    assert.match(log.at(-1), /did not start/);
    assert.equal(starts[0].start(), false);
    submit(2);
    assert.equal(starts.at(-1).start(), true);
    advance(33000);
    assert.match(log.at(-1), /time limit/);
    submit(3);
    assert.equal(starts.length, 3);
  });
}

test('old source and markup are excluded; delayed status callbacks cannot replace a new reading', () => {
  const {playback, adapter, starts, log} = harness();
  playback.enabled = true;
  playback.play('manual', line(1, 'old'), adapter);
  playback.play('manual', {...line(), text: '<speak>test</speak>'}, adapter);
  assert.equal(starts.length, 0);
  playback.play('manual', line(), adapter);
  playback.cancel('manual');
  playback.play('manual', line(2), adapter);
  starts[1].start();
  const before = log.at(-1);
  starts[0].failed('private obsolete error');
  assert.equal(log.at(-1), before);
});

test('browser adapter speaks only a selected local voice and isolates a still-busy engine', () => {
  let list = [{voiceURI: 'remote', localService: false}], assigned = 'remote', utterance;
  const engine = {speaking: false, pending: false, getVoices: () => list,
    speak(value) { utterance = value; this.speaking = true; },
    cancel() { /* Mock a driver that stays active after cancellation. */ }};
  const adapter = localAdapter(engine, class {constructor(text) { this.text = text; }}, () => assigned);
  const {playback, log} = harness();
  playback.enabled = true;
  playback.play('manual', line(), adapter);
  assert.equal(utterance, undefined);
  assert.match(log.at(-1), /No selected local voice/);
  const actual = {voiceURI: 'device', localService: true, lang: 'en-US'};
  list = [...list, actual]; assigned = 'device';
  playback.play('manual', line(), adapter);
  assert.equal(utterance.voice, actual);
  const staleStart = utterance.onstart;
  playback.cancel();
  playback.play('manual', line(2), adapter);
  assert.equal(utterance.onstart, null);
  staleStart();
  assert.match(log.at(-1), /still stopping/);
  engine.speaking = false;
  playback.play('manual', line(3), adapter);
  assert.equal(typeof utterance.onstart, 'function');
});

test('cloud cancellation is immediate but retains dispatch slot until its result settles', async () => {
  let release, calls = 0, canceled = 0, rendered = 0;
  const adapter = openAIAdapter(() => {
    calls++;
    return {result: new Promise(resolve => {release = resolve;}), cancel: () => {canceled++;}};
  }, () => {rendered++; return {play() {this.onplaying();}, pause() {}, removeAttribute() {}, load() {}};});
  const {playback, log} = harness();
  playback.enabled = true;
  playback.play('manual', line(), adapter);
  playback.cancel();
  assert.equal(canceled, 1);
  playback.play('manual', line(2), adapter);
  assert.equal(calls, 1);
  assert.match(log.at(-1), /still settling/);
  release(new Blob(['audio']));
  await Promise.resolve();
  assert.equal(rendered, 0);
  playback.play('manual', line(3), adapter);
  release(new Blob(['audio']));
  await Promise.resolve();
  assert.equal(calls, 2);
  assert.equal(rendered, 1);
  playback.cancel();
});

test('switching to cloud waits for the canceled local output to become idle', async () => {
  const engine = {
    speaking: false, pending: false,
    getVoices: () => [{voiceURI:'device', localService:true, lang:'en'}],
    speak(utterance) { this.speaking = true; utterance.onstart(); },
    cancel() { /* The device keeps sounding while its driver settles. */ },
  };
  const local = localAdapter(engine, class {}, () => 'device');
  let requests = 0, plays = 0;
  const cloud = openAIAdapter(() => {
    requests++;
    return {result: Promise.resolve(new Blob(['audio']))};
  }, () => ({
    play() { plays++; this.onplaying(); },
    pause() {}, removeAttribute() {}, load() {},
  }));
  const {playback, log} = harness();
  playback.enabled = true;
  playback.play('manual', line(), local);
  assert.equal(engine.speaking, true);
  playback.cancel();
  playback.play('preview', line(), cloud);
  assert.match(log.at(-1), /still stopping/);
  assert.equal(requests, 0);
  assert.equal(plays, 0);
  engine.speaking = false;
  playback.play('preview', line(), cloud);
  await Promise.resolve();
  assert.equal(requests, 1);
  assert.equal(plays, 1);
  playback.cancel();
});
