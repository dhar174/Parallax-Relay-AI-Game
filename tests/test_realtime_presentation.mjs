import assert from 'node:assert/strict';
import test from 'node:test';
import {readRecording, replayTimes, replayTimeline, MAX_RECORDING_BYTES} from '../tools/realtime_spectator/web/replay.js';

function recording(rows) {
  return rows.map((row, index) => ({run_id: 'one-run', seq: index + 1, tick: 0, window: 1, ...row}));
}

test('public recording validation rejects malformed, private, reordered, and mixed-run input', () => {
  const rows = recording([{kind: 'match'}, {kind: 'phase_open', phase: 'broadcast'}]);
  const lines = value => value.map(row => JSON.stringify(row)).join('\n');
  assert.deepEqual(readRecording(lines(rows)), rows);
  assert.throws(() => readRecording(''), /empty/);
  assert.throws(() => readRecording('{'), /invalid JSON/);
  assert.throws(() => readRecording(lines([{kind: 'role_observation', data: {hud: 'private'}}])), /public events/);
  assert.throws(() => readRecording(lines([rows[1], rows[0]])), /ordered/);
  assert.throws(() => readRecording(lines([rows[0], {...rows[1], run_id: 'another'}])), /ordered/);
  assert.throws(() => readRecording(lines([rows[1]])), /no match/);
});

test('recorded wall time preserves the public event order without adding waits', () => {
  const rows = recording([
    {kind: 'match'}, {kind: 'phase_open', phase: 'broadcast', wall_seconds: .1},
    {kind: 'ready', phase: 'broadcast', role: 'SPECTRA', wall_seconds: 1},
    {kind: 'ready', phase: 'broadcast', role: 'PYRA', wall_seconds: 10},
    {kind: 'dialogue', phase: 'broadcast', wall_seconds: 10.1},
    {kind: 'phase_closed', phase: 'broadcast', wall_seconds: 10.2},
    {kind: 'state', tick: 60, wall_seconds: 11.2},
  ]);
  assert.deepEqual(replayTimes(rows), [0, 100, 1000, 10000, 10100, 10200, 11200]);
  rows[3].wall_seconds = .5; // Concurrent writes can be recorded slightly out of timestamp order.
  assert.equal(replayTimes(rows)[3], 1000);
});

test('legacy phase durations delay released dialogue through the barrier', () => {
  const rows = recording([
    {kind: 'match'}, {kind: 'phase_open', phase: 'broadcast'},
    {kind: 'ready', phase: 'broadcast', role: 'SPECTRA', elapsed_seconds: 1},
    {kind: 'ready', phase: 'broadcast', role: 'PYRA', elapsed_seconds: 10},
    {kind: 'dialogue', phase: 'broadcast'}, {kind: 'phase_closed', phase: 'broadcast', elapsed_seconds: 10},
    {kind: 'state', tick: 60},
  ]);
  assert.deepEqual(replayTimes(rows), [0, 0, 1000, 10000, 10000, 10000, 11000]);
});

test('F2 rejects a public recording with a null action before activation', () => {
  const rows = recording([{kind: 'match'}, {kind: 'window_started', plans: {PYRA: [null]},
    dispositions: {PYRA: 'ok'}}]);
  assert.throws(() => readRecording(rows.map(row => JSON.stringify(row)).join('\n')), /(?:line|event|sequence) 2/i);
});

test('F2 accepts the public discussion-votes event written by current journals', () => {
  const rows = recording([{kind: 'match'}, {kind: 'votes', votes: {SPECTRA: 'continue', PYRA: 'neutral', FLUX: 'regroup'}}]);
  assert.deepEqual(readRecording(rows.map(row => JSON.stringify(row)).join('\n')), rows);
});

test('F4 mixed wall timing retains an earlier recorded ten-second barrier', () => {
  const rows = recording([
    {kind: 'match'}, {kind: 'phase_open', phase: 'broadcast'},
    {kind: 'ready', phase: 'broadcast', role: 'SPECTRA', elapsed_seconds: 1},
    {kind: 'ready', phase: 'broadcast', role: 'PYRA', elapsed_seconds: 10},
    {kind: 'dialogue', phase: 'broadcast'},
    {kind: 'phase_closed', phase: 'broadcast', elapsed_seconds: 10},
    {kind: 'state', tick: 60, wall_seconds: 11},
  ]);
  assert.deepEqual(replayTimes(rows), [0, 0, 1000, 10000, 10000, 10000, 11000]);
});

test('F2 validates public payloads and rejects private events without echoing content', () => {
  const robot = {x: 0, y: 0, facing: 1, pose: 'idle', grounded: true};
  const world = {tick: 0, robots: {SPECTRA: robot, PYRA: robot, FLUX: robot}};
  const geometry = {island: [0, 256, 0], routes: {
    left: {bank: [-1280, -256, 0], deck: [-256, 0], motor: -100, shard: -500, exit: -1000},
    right: {bank: [256, 1280, 128], deck: [0, 256], motor: 100, shard: 500, exit: 1000},
  }};
  const make = row => recording([{kind: 'match'}, row]).map(JSON.stringify).join('\n');
  assert.equal(readRecording(make({kind: 'state', world})).length, 2);
  assert.equal(readRecording(make({kind: 'state', world: {...world, two_route: geometry}})).length, 2);
  const malformed = [
    {kind: 'window_started', plans: {PYRA: [null]}, dispositions: {PYRA: 'ok'}},
    {kind: 'window_started', plans: {PYRA: [{kind: 'RUN', ticks: {bad: true}}]}},
    {kind: 'window_started', plans: {PYRA: [{kind: 'RUN', ticks: -1, direction: 1}]}},
    {kind: 'window_started', plans: {UNKNOWN: [{kind: 'WAIT'}]}},
    {kind: 'state', world: {...world, robots: {...world.robots, FLUX: null}}},
    {kind: 'state', world: {...world, two_route: {island: [0, 1, 0], routes: {left: null}}}},
    {kind: 'state', world: {...world, two_route: {...geometry, island: [-1e9, 1e9, 0]}}},
    {kind: 'ready', phase: 'broadcast', role: 'INVALID', disposition: 'ready'},
    {kind: 'phase_open', phase: 'unknown'},
    {kind: 'ready', phase: 'commit', role: 'PYRA', disposition: 'ready', elapsed_seconds: -1},
    {kind: 'ready', phase: 'commit', role: 'PYRA', disposition: 'ready', elapsed_seconds: 1e9},
    {kind: 'role_observation', data: {hud: 'PRIVATE_SENTINEL'}},
    {kind: 'attempt', data: {text: 'PRIVATE_SENTINEL'}},
  ];
  for (const row of malformed) {
    assert.throws(() => readRecording(make(row)), error => /line 2/.test(error.message) && !error.message.includes('PRIVATE_SENTINEL'));
  }
  assert.throws(() => readRecording(' '.repeat(MAX_RECORDING_BYTES + 1)), /too large/);
});

test('F4 reconstructs missing middle times and reports unavailable or inconsistent timing', () => {
  const middle = recording([
    {kind: 'match', wall_seconds: 0},
    {kind: 'phase_open', phase: 'broadcast', wall_seconds: 1},
    {kind: 'ready', phase: 'broadcast', role: 'PYRA', elapsed_seconds: 4},
    {kind: 'dialogue', phase: 'broadcast'},
    {kind: 'phase_closed', phase: 'broadcast', elapsed_seconds: 10},
    {kind: 'state', tick: 60, wall_seconds: 12},
  ]);
  assert.deepEqual(replayTimes(middle), [0, 1000, 5000, 11000, 11000, 12000]);
  const ticks = recording([{kind: 'match'}, {kind: 'state', tick: 30}, {kind: 'state', tick: 60}]);
  assert.deepEqual(replayTimes(ticks).map(value => Math.round(value)), [0, 500, 1000]);
  assert.match(replayTimeline(recording([{kind: 'match'}, {kind: 'state'}])).warnings.join(' '), /no recoverable timing/);
  assert.match(replayTimeline(recording([{kind: 'match', wall_seconds: 10}, {kind: 'state', wall_seconds: 1}])).warnings.join(' '), /inconsistent/);
  assert.deepEqual(replayTimes(recording([{kind: 'match', wall_seconds: 1}, {kind: 'state', wall_seconds: .99}])), [1000, 1000]);
});

test('F4 baseline turns without timing are not treated as 60 Hz physics ticks', () => {
  const turns = recording([{kind: 'match', mode: 'baseline'}, {kind: 'state', tick: 1}, {kind: 'state', tick: 2}]);
  assert.deepEqual(replayTimes(turns), [0, 0, 0]);
  assert.match(replayTimeline(turns).warnings.join(' '), /no recoverable timing/);
});

test('R2 imported plans require supported action-specific parameters', () => {
  const lines = (plan, mode = 'reactive') => recording([
    {kind: 'match', mode}, {kind: 'window_started', plans: {PYRA: [plan]}},
  ]).map(JSON.stringify).join('\n');
  for (const plan of [
    {kind: 'RUN'}, {kind: 'RUN', direction: 0, ticks: 1},
    {kind: 'RUN', direction: 1, ticks: 0}, {kind: 'RUN', direction: 1, ticks: 2, jump_at: 2},
    {kind: 'RUN', direction: 1, ticks: 91}, {kind: 'WAIT', ticks: 121},
    {kind: 'MOVE', direction: -1}, {kind: 'TELEPORT'}, null,
  ]) assert.throws(() => readRecording(lines(plan)), /line 2/, 'Invalid action accepted');
  assert.equal(readRecording(lines({kind: 'RUN', direction: -1, ticks: 90, jump_at: 89})).length, 2);
  assert.equal(readRecording(lines({kind: 'WAIT', direction: null, ticks: 120, jump_at: null})).length, 2);
  assert.equal(readRecording(lines({kind: 'MOVE', direction: -1, steps: 2}, 'baseline')).length, 2);
  assert.equal(readRecording(lines({kind: 'WAIT', direction: 0, steps: 0}, 'baseline')).length, 2);
});

test('R2 nested source metadata is validated before activating a recording', () => {
  const invalid = recording([{kind: 'match', sources: {PYRA: {source: {toString: null}}}}]);
  assert.throws(() => readRecording(invalid.map(JSON.stringify).join('\n')), /line 1/);
});

test('R6 deck spans enforce the 200-tile limit', () => {
  const robot = {x: 0, y: 0, facing: 1, pose: 'idle'};
  const side = {bank: [-1280, -256, 0], deck: [-25600, 25600], motor: -100, shard: -500, exit: -1000};
  const world = {tick: 0, robots: {SPECTRA: robot, PYRA: robot, FLUX: robot}, two_route: {
    island: [0, 256, 0], routes: {left: side, right: {...side, bank: [256, 1280, 0]}},
  }};
  const lines = () => recording([{kind: 'match'}, {kind: 'state', world}]).map(JSON.stringify).join('\n');
  assert.equal(readRecording(lines()).length, 2);
  side.deck = [-25600, 25601];
  assert.throws(() => readRecording(lines()), /line 2/);
  side.deck = [-51200, 51200];
  assert.throws(() => readRecording(lines()), /line 2/);
});

test('R6 rejects derived replay schedules over seven days', () => {
  const days = 7 * 24 * 60 * 60;
  const rows = recording([{kind: 'match'}, {kind: 'state', tick: days * 60}]);
  assert.equal(replayTimes(rows)[1], days * 1000);
  rows[1].tick++;
  assert.throws(() => replayTimeline(rows), /seven.days|7.days|duration/i);
  rows[1].tick = 8 * 24 * 60 * 60 * 60;
  assert.throws(() => replayTimeline(rows), /seven.days|7.days|duration/i);
  const phases = recording([{kind: 'match'}, {kind: 'phase_open', phase: 'broadcast', wall_seconds: 1},
    {kind: 'phase_closed', phase: 'broadcast', elapsed_seconds: days - 1}]);
  assert.equal(replayTimes(phases)[2], days * 1000);
  phases[2].elapsed_seconds = days;
  assert.throws(() => replayTimeline(phases), /seven.days|7.days|duration/i);
});

test('R6 reports material disagreement between phase duration and wall anchors', () => {
  const rows = recording([{kind: 'match'},
    {kind: 'phase_open', phase: 'broadcast', wall_seconds: .01},
    {kind: 'phase_closed', phase: 'broadcast', wall_seconds: .04, elapsed_seconds: 10},
  ]);
  const result = replayTimeline(rows);
  assert.equal(result.times[2], 40);
  assert.match(result.warnings.join(' '), /inconsistent/i);
  const slight = recording([{kind: 'match', wall_seconds: 1}, {kind: 'state', wall_seconds: .99}]);
  assert.deepEqual(replayTimeline(slight).warnings, []);
  const tolerated = recording([{kind: 'match'},
    {kind: 'phase_open', phase: 'broadcast', wall_seconds: 0},
    {kind: 'phase_closed', phase: 'broadcast', wall_seconds: 10.2, elapsed_seconds: 10}]);
  assert.deepEqual(replayTimeline(tolerated).warnings, []);
  tolerated[2].wall_seconds = 10.6;
  assert.match(replayTimeline(tolerated).warnings.join(' '), /inconsistent/i);
});


import {Motion} from '../tools/realtime_spectator/web/motion.js';
import {missingTransitions} from '../tools/realtime_spectator/web/replay.js';

test('momentum landing intensity, pause, interruption, historical samples and reduced motion', () => {
  let now = 0;
  const motion = new Motion({now: () => now});
  for (const role of ['PYRA', 'FLUX', 'SPECTRA']) {
    const robot = {x:0, vx:0, grounded:true, motion:'WAIT'};
    motion.sample(role, robot, 10, false);
    const compression = [4, 12, 26].map(impact => {
      motion.contact({role, event_kind:'landing', impact}, {});
      return motion.frame(role, false).scale;
    });
    assert.ok(compression[0] > compression[1] && compression[1] > compression[2]);
    motion.pause(true);
    now += 500;
    assert.equal(motion.frame(role, false).scale, compression[2]);
    assert.equal(motion.frame(role, true), null);
    motion.pause(false);
    motion.sample(role, {...robot, motion:'RUN', vx:2, x:2}, 11, false);
    assert.equal(motion.frame(role, false).pose, 'start');
    motion.sample(role, robot, 10, true);
    assert.equal(motion.frame(role, false), null);
  }
});

test('missing contact diagnostics exclude confirmed legacy landings and falls', () => {
  const state = (tick, grounded) => ({kind:'state', tick, world:{robots:Object.fromEntries(
    ['PYRA','FLUX','SPECTRA'].map(role => [role, {grounded}]))}});
  const rows = [state(10, false), state(20, true),
    {kind:'consequence', event_kind:'landing', role:'PYRA', tick:20},
    {kind:'consequence', event_kind:'respawn', role:'FLUX', tick:20}];
  assert.deepEqual(missingTransitions(rows), [{role:'SPECTRA', from:10, to:20}]);
});

test('momentum imports enforce declared rules, parameters, budget and measured contact bounds', () => {
  const movement = {version:'momentum-v1', walk:8, run:16, acceleration:2, coast:1, braking:4, air_control:1};
  const match = {kind:'match', mode:'reactive', movement, action_points:12, max_commands:8, window_ticks:120};
  const walk = {kind:'WALK', direction:-1, ticks:30, jump_at:29};
  const brake = {kind:'BRAKE', direction:null, ticks:5, jump_at:null};
  const stop = {kind:'EMERGENCY_STOP', direction:null, ticks:null, jump_at:null};
  const plan = actions => ({kind:'window_started', plans:{PYRA:actions}});
  const land = {kind:'consequence', role:'PYRA', event_kind:'landing', impact:19};
  const load = (...events) => readRecording(recording(events).map(JSON.stringify).join('\n'));
  assert.equal(load(match, plan([walk, brake, stop]), land).length, 3);
  for (const event of [plan([{...walk, direction:null}]), plan([{...brake, ticks:0}]),
    plan([{...stop, direction:1}]), plan(Array(9).fill(brake)), plan(Array(7).fill(stop)),
    plan(Array(5).fill(walk)), {...land, impact:-1}, {...land, impact:1.2}]) {
    assert.throws(() => load(match, event));
  }
  assert.throws(() => load({...match, movement:{...movement, version:'unknown'}}));
  assert.throws(() => load({kind:'match'}, plan([walk])));
});

test('a simultaneous side contact preserves the confirmed bank jump for all roles', () => {
  for (const role of ['PYRA', 'SPECTRA', 'FLUX']) {
    let time = 0;
    const motion = new Motion({now: () => time});
    motion.sample(role, {x: 576, grounded: false, vy: 19, vx: 0, motion: 'RUN'}, 1, false);
    motion.contact({role, event_kind: 'takeoff'}, {});
    motion.contact({role, event_kind: 'side_contact'}, {});
    assert.equal(motion.frame(role, false).pose, 'gather');
    time = 40;
    assert.equal(motion.frame(role, false).pose, 'launch');
    time = 100;
    assert.equal(motion.frame(role, false).pose, 'rise');
  }
});

test('new recordings reject contradictory fallback and out-of-contract physical fields', () => {
  const movement = {version:'momentum-v1', walk:8, run:16, acceleration:2, coast:1, braking:4, air_control:1};
  const match = {kind:'match', mode:'reactive', movement, action_points:12, max_commands:8, window_ticks:120};
  const load = rows => readRecording(recording(rows).map(JSON.stringify).join('\n'));
  const release = {kind:'window_started', plans:{PYRA:[]}, automatic_braking:['PYRA']};
  const contact = {kind:'consequence', event_kind:'side_contact', role:'PYRA', surface:'right_bank'};
  assert.equal(load([match, release, contact]).length, 3);
  for (const bad of [{...release, automatic_braking:['PYRA','PYRA']},
    {...contact, route:{}}, {...contact, surface:[]}, {...contact, vx:-17}, {...contact, vy:1.5},
    {...contact, x:1e8}, {...contact, facing:0}]) assert.throws(() => load([match, bad]));
  assert.throws(() => load([{...match, movement:{...movement, braking_override:true}}]));
});
