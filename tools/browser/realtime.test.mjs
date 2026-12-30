import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { root, python, results, runPython } from './helpers.mjs';

process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
const { chromium } = await import('playwright');
const output = join(results, 'realtime');
let browser;
before(async () => { await mkdir(output, {recursive: true}); browser = await chromium.launch({headless: true}); });
after(async () => { if (browser) await browser.close(); });

async function server(t, mode, ...options) {
  const audited = mode === 'reactive-audit';
  const launch = mode === '--play' ? [mode, '--no-browser'] : ['--offline', audited ? 'reactive' : mode, '--spectate'];
  const entry = audited ? [join(root, 'tools/browser/audit_reactive.py')] : ['-m', 'parallax_relay.realtime'];
  const child = spawn(python, [...entry, ...launch, ...options],
    {cwd: root, stdio: ['ignore', 'pipe', 'pipe']});
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(async () => {
    await Promise.all(browser.contexts().map(context => context.close()));
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await new Promise(resolve => child.once('exit', resolve));
    }
    assert.equal(stderr, '', `Server stderr: ${stderr}`);
  });
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error(`Server startup timeout: ${stdout}\n${stderr}`)), 20000);
    child.once('error', error => {clearTimeout(timer); reject(error);});
    child.once('exit', code => {clearTimeout(timer); reject(Error(`Server exited ${code}: ${stdout}\n${stderr}`));});
    child.stdout.on('data', () => {
      const match = stdout.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (match) {clearTimeout(timer); resolve(match[0]);}
    });
  });
}

async function pageFor(t, origin, viewport, reducedMotion = 'no-preference', device = {}, {allowJournal403 = false} = {}) {
  const context = await browser.newContext({viewport, reducedMotion, serviceWorkers: 'block', ...device});
  const errors = [], external = [];
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === new URL(origin).origin) return route.continue();
    external.push(route.request().url()); return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error' && !(allowJournal403 && /403 \(Forbidden\)/.test(message.text()))) errors.push(message.text()); });
  page.on('requestfailed', request => errors.push(`${request.url()}: ${request.failure()?.errorText}`));
  page.on('response', response => {if (response.status() >= 400 && !(allowJournal403 && response.status() === 403 && response.url().includes('/api/events?'))) errors.push(`${response.url()}: ${response.status()}`);});
  t.after(async () => { await context.close(); assert.deepEqual(external, []); assert.deepEqual(errors, []); });
  await page.goto(origin);
  return page;
}

async function screenshot(page, name) {
  const size = await page.evaluate(() => ({viewport: innerWidth, document: document.documentElement.scrollWidth}));
  assert.ok(size.document <= size.viewport + 1, `Horizontal overflow: ${JSON.stringify(size)}`);
  const proof = {'manual-0-ready':'discussion-ready', 'reactive-airborne':'jump', 'reactive-complete':'extraction', 'mobile':'mobile', 'manual-0-result':'failed-contact'}[name];
  if (proof && (!process.env.PROOF_FAILURE_ONLY || proof === 'failed-contact')) {
    const directory = join(root, 'runs/visual-proof');
    await mkdir(directory, {recursive:true});
    await page.screenshot({path:join(directory, `${proof}.png`)});
    const metadata = await page.evaluate(() => Object.fromEntries(['run-id','journal-seq','window','tick','phase'].map(id => [id, document.getElementById(id)?.textContent])));
    await writeFile(join(directory, `${proof}.json`), JSON.stringify(metadata, null, 2));
  }
  await page.screenshot({path: join(output, `${name}.png`), fullPage: true});
  const receipt = await page.evaluate(() => Object.fromEntries(['run-id','journal-seq','window','tick','phase'].map(id => [id, document.getElementById(id)?.textContent])));
  await writeFile(join(output, `${name}.json`), JSON.stringify(receipt, null, 2));
}

test('two-route live viewer uses illustrated feeds and keeps launcher ownership', async t => {
  const origin = await server(t, 'two-route');
  const page = await pageFor(t, origin, {width: 1280, height: 800});
  // Replay the offline server's room and status as a launcher-owned match.
  await page.route(new URL('/api/**', origin).href, async route => {
    const response = await route.fetch();
    const data = await response.json();
    if ('mode' in data) {
      data.mode = 'live';
      data.restart_available = false;
    }
    for (const event of data.events || []) if (event.kind === 'match') event.mode = 'live';
    await route.fulfill({response, json: data});
  });
  await page.reload();
  await page.locator('#scene-heading').filter({hasText: 'Two-route development room'}).waitFor();
  assert.equal(await page.locator('#source').textContent(), 'Live model run');
  assert.match(await page.locator('#terrain-description').textContent(), /Two bridges/);
  assert.match(await page.locator('#sensor-select option[value=FLUX]').textContent(), /Circuit Relief/);
  assert.equal(await page.locator('#start').isDisabled(), true);
});

test('two-route spectator shows the public callout, the powered route and extraction', {timeout: 90000}, async t => {
  const origin = await server(t, 'two-route');
  const page = await pageFor(t, origin, {width: 1280, height: 800});
  await page.locator('#scene-heading').filter({hasText: 'Two-route development room'}).waitFor();
  assert.equal(await page.locator('#bridge').textContent(), 'Both retracted');
  assert.equal(await page.locator('#pacing').isVisible(), false);
  await page.locator('#start').click();
  await page.locator('#transcript article[data-role=FLUX]').filter({hasText: 'Take the right route'}).first().waitFor();
  await screenshot(page, 'two-route-callout');
  await page.locator('#result:visible').filter({hasText: 'Checkpoint complete'}).waitFor({timeout: 45000});
  assert.equal(await page.locator('#bridge').textContent(), 'Right powered');
  const journal = await events(page);
  assert.ok(journal.some(e => e.event_kind === 'rerouted' && e.route === 'right'));
  assert.ok(journal.some(e => e.event_kind === 'completed'));
  await screenshot(page, 'two-route-extraction');

  await page.setViewportSize({width: 390, height: 844});
  await page.locator('#sensor-select').selectOption('FLUX');
  const feed = page.locator('#sensor-image:visible');
  await feed.waitFor();
  assert.match(await feed.getAttribute('alt'), /The right circuit is closed/);
  assert.equal(await feed.evaluate(async image => { await image.decode(); return image.naturalWidth; }), 850);
  await screenshot(page, 'two-route-circuit-mobile');
});

test('adaptive windows update the illustrated spectator and all three feeds', {timeout: 60000}, async t => {
  const origin = await server(t, 'two-route', '--adaptive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.locator('#pacing:visible').filter({hasText: 'Up to 120 ticks'}).waitFor();
  await page.locator('#start').click();
  await page.locator('#bridge').filter({hasText: 'Right powered'}).waitFor();
  await page.locator('#stage-viewport').screenshot({path: join(output, 'adaptive-motor-stage.png')});
  await page.waitForFunction(() => Number(document.querySelector('#tick').textContent) >= 105);
  await page.locator('#stage-viewport').screenshot({path: join(output, 'adaptive-jump-stage.png')});
  await page.waitForFunction(() => Number(document.querySelector('#tick').textContent) >= 126);
  await page.locator('#stage-viewport').screenshot({path: join(output, 'adaptive-landing-stage.png')});
  await page.locator('#result:visible').filter({hasText: 'Checkpoint complete'}).waitFor();
  const rows = await events(page);
  assert.deepEqual(rows.filter(e => e.kind === 'checkpoint').map(e => [e.action_ticks, e.finish]),
    [[28, 'settled'], [7, 'settled'], [60, 'settled'], [52, 'victory']]);
  assert.deepEqual(rows.filter(e => e.kind === 'window_started').map(e => e.sample_tick), [0, 28, 35, 95]);
  assert.equal(rows.filter(e => e.event_kind === 'landing').length, 3);
  assert.equal(await page.locator('#tick').textContent(), '147');
  assert.equal(await page.locator('#ticks-saved').textContent(), '265 idle ticks skipped');
  await page.screenshot({path: join(output, 'adaptive-finish.png')});
  const overlap = await page.evaluate(() => {
    const robots = [...document.querySelectorAll('.robot-art')].map(el => el.getBoundingClientRect());
    return [...document.querySelectorAll('.bubble:not([hidden])')].some(el => {
      const box = el.getBoundingClientRect();
      return robots.some(r => box.left < r.right && box.right > r.left && box.top < r.bottom && box.bottom > r.top);
    });
  });
  assert.equal(overlap, false, 'Robot labels should leave the co-located team visible');
  await page.reload();
  await page.locator('#result:visible').waitFor();
  assert.equal(await page.locator('#ticks-saved').textContent(), '265 idle ticks skipped');
  for (const role of ['SPECTRA', 'PYRA', 'FLUX']) {
    const response = page.waitForResponse(origin + 'api/feed/' + role + '/4');
    await page.locator('#sensor-select').selectOption(role);
    assert.equal((await response).status(), 200);
    const img = page.locator('#sensor-image:visible');
    await img.waitFor();
    assert.match(await img.getAttribute('alt'), new RegExp(role + ' .*window 4'));
    assert.deepEqual(await img.evaluate(async el => { await el.decode(); return [el.naturalWidth, el.naturalHeight]; }), [850, 295]);
    const matches = await img.evaluate(async (el, role) => {
      const status = await (await fetch('/api/status')).json();
      const feed = await fetch('/api/feed/' + role + '/4', {
        headers: {'X-Relay-Token': status.token, 'X-Relay-Run-ID': status.run_id}
      });
      if (!feed.ok) throw Error('Could not reload saved player input');
      const expected = await createImageBitmap(await feed.blob());
      const ctx = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
      ctx.canvas.width = expected.width;
      ctx.canvas.height = expected.height;
      function pixels(image) {
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, expected.width, expected.height).data;
      }
      const received = pixels(expected), displayed = pixels(el);
      return displayed.every((v, i) => v === received[i]);
    }, role);
    assert.ok(matches, role + ' displayed the received PNG pixel for pixel');
    await page.locator('#sensor-view').screenshot({path: join(output, 'adaptive-input-' + role.toLowerCase() + '.png')});
  }
  await page.setViewportSize({width: 390, height: 844});
  await screenshot(page, 'adaptive-mobile');
  const prior = await page.locator('#run-id').textContent();
  await page.locator('#start').click();
  await page.waitForFunction(previous => {
    const text = document.querySelector('#run-id').textContent;
    return text.startsWith('Run ') && text !== previous && Number(document.querySelector('#tick').textContent) > 0;
  }, prior);
  assert.equal(await page.locator('#result').isVisible(), false);
});

test('offline launcher switches rooms and plays again in the same tab', {timeout: 90000}, async t => {
  const origin = await server(t, '--play');
  const page = await pageFor(t, origin, {width: 1280, height: 800});
  const room = page.getByRole('combobox', {name: 'Room', exact: true});
  const heading = page.locator('#scene-heading');
  const phase = page.locator('#phase');
  const result = page.locator('#result:visible').filter({hasText: 'Checkpoint complete'});
  const id = page.locator('#run-id');
  const match = async (capture = false) => {
    await page.getByRole('button', {name: 'Start match'}).click();
    await page.getByRole('button', {name: 'Restart Match'}).waitFor();
    assert.equal(await room.isDisabled(), true);
    if (capture) {
      await page.waitForFunction(() => {
        const visibleSpeech = document.querySelector('.bubble.speaking');
        return visibleSpeech?.dataset.bubble === document.querySelector('#match-speaker').textContent;
      });
      await screenshot(page, 'relay-status-playing-mobile');
    }
    await result.waitFor({timeout: 35000});
    const discussions = (await events(page)).filter(row => row.kind === 'discussion');
    assert.ok(discussions.length > 0 && discussions.every(row => row.policy === 'every' && !row.skipped));
  };

  await heading.filter({hasText: /^Raised Span$/}).waitFor();
  assert.equal(await room.inputValue(), 'raised-span');
  const first = await id.textContent();
  await screenshot(page, 'offline-picker-raised-span');
  await match();

  await page.setViewportSize({width: 390, height: 760});
  await room.selectOption('relay-walk');
  await heading.filter({hasText: 'relay walk'}).waitFor();
  await phase.filter({hasText: 'Ready to start'}).waitFor();
  assert.equal(await room.inputValue(), 'relay-walk');
  assert.equal(await page.locator('#stage-camera').inputValue(), 'SPECTRA');
  assert.notEqual(await id.textContent(), first);
  assert.equal(page.url(), origin);
  await match(true);
  await page.locator('#match-goal').filter({hasText: /^Team extracted$/}).waitFor();
  const relay = await id.textContent();

  await page.getByRole('button', {name: 'Play again'}).click();
  await page.waitForFunction(previous => {
    const run = document.querySelector('#run-id').textContent;
    return run.startsWith('Run ') && run !== previous && Number(document.querySelector('#tick').textContent) > 0;
  }, relay);
  assert.equal(await room.inputValue(), 'relay-walk');
  assert.equal(await page.locator('#result').isVisible(), false);
  assert.equal(page.url(), origin);
  await screenshot(page, 'offline-picker-relay-restart');
  await result.waitFor({timeout: 35000});

  await room.selectOption('raised-span');
  await heading.filter({hasText: /^Raised Span$/}).waitFor();
  await page.getByRole('button', {name: 'Start match'}).waitFor();
  assert.equal(await room.inputValue(), 'raised-span');
  assert.equal(page.url(), origin);
  assert.equal(await page.locator('#match-goal').textContent(), 'Power the bridge');
  assert.equal(await page.locator('#match-speaker').textContent(), 'No one speaking');
  assert.equal(await page.locator('#match-block').isVisible(), false);
});

test('relay walk makes room for the service point and reaches extraction', {timeout: 65000}, async t => {
  const origin = await server(t, 'two-route', '--relay-walk', '--viable-route', 'right', '--first-callout-delay', '0');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.locator('#scene-heading').filter({hasText: 'relay walk'}).waitFor();
  assert.match(await page.locator('#goal-description').textContent(), /service the exit relay/);
  await page.locator('#match-goal').filter({hasText: /^Power the bridge$/}).waitFor();
  await page.evaluate(() => {
    const goal = document.querySelector('#match-goal');
    window.observedGoals = [goal.textContent];
    new MutationObserver(() => window.observedGoals.push(goal.textContent)).observe(goal, {childList: true});
  });
  const requested = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route(origin + 'api/feed/PYRA/2', async route => {
    requested.resolve();
    await release.promise;
    await route.continue();
  });
  await page.locator('#sensor-select').selectOption('PYRA');
  await page.locator('#start').click();
  try {
    await requested.promise;
    await page.locator('#sensor-caption').filter({hasText: /Window 1.*Updating/}).waitFor();
    assert.match(await page.locator('#sensor-image:visible').getAttribute('alt'), /window 1/);
    await page.locator('#sensor-select').selectOption('SPECTATOR');
  } finally {
    release.resolve();
  }
  await page.waitForFunction(() => {
    const visibleSpeech = document.querySelector('.bubble.speaking');
    return visibleSpeech?.dataset.bubble === document.querySelector('#match-speaker').textContent;
  });
  await screenshot(page, 'relay-status-playing-desktop');
  await page.locator('#result:visible').filter({hasText: 'Checkpoint complete'}).waitFor({timeout: 45000});
  assert.deepEqual(await page.evaluate(() => window.observedGoals), [
    'Power the bridge', 'Recover the shard', 'Service the exit relay', 'Reach extraction', 'Team extracted',
  ]);
  assert.equal(await page.locator('#match-activity').textContent(), 'Match ended');
  assert.ok(await page.locator('#result').evaluate(node => node.getBoundingClientRect().bottom < innerHeight));
  const journal = await events(page);
  const consequence = journal.find(row => row.event_kind === 'relay_powered');
  assert.ok(consequence);
  const decision = journal.find(row => row.kind === 'discussion' && row.window === consequence.window);
  assert.equal(decision.skipped, false);
  const discussions = journal.filter(row => row.kind === 'discussion');
  assert.ok(discussions.length > 0 && discussions.every(row => row.policy === 'every' && !row.skipped));
  const last = journal.find(row => row.kind === 'result');
  assert.equal(last.world.two_route.routes.right.exit, 40 * 256);
  assert.equal(last.world.two_route.relay.x, 36 * 256);
  assert.equal(last.world.two_route.relay.opened, true);
  assert.ok(last.world.robots.SPECTRA.x >= 39 * 256);
  assert.ok(await page.evaluate(() => {
    const stage = document.querySelector('#stage-viewport').getBoundingClientRect();
    return [...document.querySelectorAll('.robot-art')].every(robot => {
      const rect = robot.getBoundingClientRect();
      return rect.width > 0 && rect.left >= stage.left && rect.right <= stage.right;
    });
  }), 'The room overview must still frame the robots after the extended walk');
  await screenshot(page, 'relay-walk-finished');
});

test('Relay Walk status explains outstanding replies, holds, and a blocked relay operation', {timeout: 45000}, async t => {
  const {world, nextWorld, plans, block} = JSON.parse(runPython(['-c', `
import json
from parallax_relay.realtime import physics, two_route

world = two_route.initial_world('right', room_version=two_route.RELAY_ROOM_VERSION)
world.bridge_powered = world.shard_collected = True
world.powered_route = 'right'
for robot in world.robots.values():
    robot.x, robot.y, robot.grounded = world.relay_x, physics.BANK_HEIGHT, True
world.robots['SPECTRA'].x -= 2 * physics.TILE
initial = world.snapshot()
plans = {role: [{'kind': 'WAIT', 'ticks': 6}] for role in world.robots}
plans['FLUX'] = [{'kind': 'REROUTE'}]
block = next(event for event in physics.step(world, plans, 0) if event['kind'] == 'blocked')
block.update(event_kind=block['kind'], kind='consequence', window=1)
print(json.dumps(dict(world=initial, nextWorld=world.snapshot(), plans=plans, block=block)))
`]));
  const origin = await server(t, 'two-route', '--relay-walk', '--viable-route', 'right');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const info = await page.evaluate(async () => (await (await fetch('/api/status')).json()));
  const match = {...(await events(page)).find(row => row.kind === 'match'), run_id: undefined, world};
  assert.equal(match.room_version, 'two-route-relay-walk-v2');
  let runId = info.run_id;
  let journal = [match];
  await page.route('**/api/status', route => route.fulfill({json: {...info, run_id: runId}}));
  await page.route('**/api/events?after=*', route => {
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    const entries = journal.slice(after);
    return route.fulfill({json: {events: entries.map((event, index) => ({
      tick: world.tick, ...event, seq: after + index + 1,
    })), cursor: journal.length, run_id: runId, has_more: false}});
  });
  await page.reload();
  const goal = page.locator('#match-goal');
  const activity = page.locator('#match-activity');
  const speaker = page.locator('#match-speaker');
  const blocked = page.locator('#match-block');
  await goal.filter({hasText: /^Service the exit relay$/}).waitFor();
  assert.equal(await blocked.isVisible(), false);
  journal.push({kind: 'discussion', window: 1, policy: 'every', skipped: false},
    {kind: 'phase_open', window: 1, phase: 'broadcast'},
    ...['FLUX', 'SPECTRA'].map(role => ({kind: 'ready', window: 1, phase: 'broadcast', role, disposition: 'ready'})));
  await activity.filter({hasText: /^Waiting for discussion replies from PYRA$/}).waitFor();
  await screenshot(page, 'relay-status-waiting-desktop');

  journal.push({kind: 'ready', window: 1, phase: 'broadcast', role: 'PYRA', disposition: 'ready'},
    {kind: 'dialogue', window: 1, phase: 'broadcast', role: 'FLUX', text: 'I will try the exit relay.'},
    {kind: 'phase_closed', window: 1, phase: 'broadcast'});
  await speaker.filter({hasText: /^FLUX$/}).waitFor();
  assert.equal(await page.locator('.bubble.speaking').getAttribute('data-bubble'), 'FLUX');
  await activity.filter({hasText: /^Preparing the next team action$/}).waitFor();

  journal.push({kind: 'phase_open', window: 1, phase: 'commit'});
  await activity.filter({hasText: /Waiting for action plans from/}).waitFor();
  journal.push({kind: 'phase_closed', window: 1, phase: 'commit'},
    {kind: 'window_started', window: 1, plans, dispositions: {SPECTRA: 'ok', PYRA: 'timeout', FLUX: 'ok'}},
    block, {kind: 'state', world: nextWorld, tick: nextWorld.tick});
  await activity.filter({hasText: /^SPECTRA planned a hold$/}).waitFor();
  await blocked.filter({hasText: 'Blocked · FLUX · ' + block.text}).waitFor();
  for (const [layout, width] of [['desktop', 1280], ['mobile', 390]]) {
    await page.setViewportSize({width, height: 850});
    assert.ok(await page.locator('.match-status').evaluate(node => {
      const viewport = document.querySelector('#stage-viewport');
      const strip = node.getBoundingClientRect();
      return node.scrollWidth <= node.clientWidth && strip.bottom <= viewport.getBoundingClientRect().top;
    }), `Status strip must fit above the ${layout} stage`);
    await screenshot(page, 'relay-status-blocked-' + layout);
  }

  journal.push({kind: 'window_started', window: 2, plans, dispositions: {}});
  await activity.filter({hasText: /^Carrying out the released plans$/}).waitFor();
  assert.equal(await blocked.isVisible(), false);
  runId = info.run_id + '-restart';
  journal = [match];
  await page.locator('#run-id').filter({hasText: runId}).waitFor();
  await speaker.filter({hasText: /^No one speaking$/}).waitFor();
  assert.equal(await blocked.isVisible(), false);
});

test('adaptive Raised Span keeps its pacing through a fullscreen camera change', {timeout: 60000}, async t => {
  const origin = await server(t, 'reactive', '--adaptive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.locator('#pacing:visible').waitFor();
  await page.locator('#start').click();
  await page.locator('#window-summary').filter({hasText: 'settled'}).waitFor();
  await page.locator('#stage-fullscreen').click();
  await page.waitForFunction(() => document.fullscreenElement?.id === 'stage-shell');
  await page.locator('#stage-camera').selectOption('PYRA');
  await page.locator('[data-robot][data-authoritative-pose=ascent]').first().waitFor({state: 'attached'});
  await page.screenshot({path: join(output, 'adaptive-follow.png')});
  await page.getByRole('button', {name: 'Exit to dashboard'}).click();
  await page.locator('#result:visible').filter({hasText: 'Checkpoint complete'}).waitFor({timeout: 25000});
  const checkpoints = (await events(page)).filter(e => e.kind === 'checkpoint');
  const skipped = checkpoints.filter(e => e.finish === 'settled').reduce((n, e) => n + 120 - e.action_ticks, 0);
  assert.ok(skipped > 0);
  assert.equal(await page.locator('#ticks-saved').textContent(), skipped + ' idle ticks skipped');
  await page.screenshot({path: join(output, 'adaptive-span.png')});
});

test('same-tick consequences retain the authoritative pose and show contact cues', {timeout: 45000}, async t => {
  const origin = await server(t, 'manual');
  const page = await pageFor(t, origin, {width: 1280, height: 800});
  const result = await page.evaluate(async () => {
    const {Scene} = await import('/scene.js');
    const scene = new Scene();
    const robot = {x: 768, y: 37, vx: 0, vy: 18, grounded: false, facing: 1, pose: 'ascent'};
    const world = {tick: 2, robots: {SPECTRA: {...robot}, PYRA: {...robot}, FLUX: {...robot}}};
    scene.setWorld(world);
    // A blocked VENT was sampled before the tick's movement, although emitted after state.
    scene.contact({role: 'PYRA', tick: 2, event_kind: 'blocked', x: 768, y: 19, vy: 19, pose: 'takeoff'});
    const afterBlocked = {...scene.world.robots.PYRA};
    const positionText = document.querySelector('#room-positions').textContent;
    scene.contact({role: 'PYRA', tick: 2, event_kind: 'takeoff', x: 768, y: 37, pose: 'takeoff'});
    const takeoff = scene.cues.get('PYRA')?.pose;
    scene.contact({role: 'PYRA', tick: 2, event_kind: 'landing', x: 768, y: 0, pose: 'landing'});
    const landing = scene.cues.get('PYRA')?.pose;
    return {afterBlocked, positionText, takeoff, landing, finalPose: scene.world.robots.PYRA.pose};
  });
  assert.equal(result.afterBlocked.y, 37);
  assert.equal(result.afterBlocked.vy, 18);
  assert.equal(result.afterBlocked.pose, 'ascent');
  assert.match(result.positionText, /PYRA at column 3\.0, height 0\.1 tiles, airborne, ascent/);
  assert.equal(result.takeoff, 'takeoff');
  assert.equal(result.landing, 'landing');
  assert.equal(result.finalPose, 'ascent');
});

test('reactive spectator waits for Start and runs multiple real windows', {timeout: 90000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 800});
  await page.locator('#connection').filter({hasText: /connected/i}).waitFor();
  await page.locator('#start').waitFor();
  const initial = await page.locator('#tick').textContent();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#tick').textContent(), initial, 'No simulation before Start');
  await screenshot(page, 'reactive-before-start');
  const runningID = await page.locator('#run-id').textContent();
  await page.locator('#start').click();
  await page.getByRole('button', {name: 'Fullscreen', exact: true}).click();
  await page.waitForFunction(() => document.fullscreenElement?.id === 'stage-shell');
  await page.getByLabel('Camera', {exact: true}).selectOption('SPECTRA');
  await page.waitForFunction(() => Number(document.querySelector('#window').textContent.match(/\d+/)?.[0] || 0) >= 2, null, {timeout: 60000});
  assert.equal(await page.locator('#run-id').textContent(), runningID);
  await page.getByLabel('Camera', {exact: true}).selectOption('room');
  await page.getByRole('button', {name: 'Exit to dashboard'}).click();
  await page.getByRole('button', {name: 'Fullscreen', exact: true}).waitFor();
  assert.ok(await page.locator('#transcript [data-seq]').count() > 0, 'Public dialogue is visible');
  assert.ok(await page.locator('#consequences [data-seq]').count() > 0, 'Real consequences are visible');
  await screenshot(page, 'reactive-window-2');
  await page.locator('[data-robot][data-authoritative-pose=ascent], [data-robot][data-authoritative-pose=descent]').first().waitFor({state:'attached', timeout:30000});
  await screenshot(page, 'reactive-airborne');
  await page.locator('#sensor-select').selectOption('SPECTRA');
  await page.locator('#sensor-image:visible').waitFor();
  await page.locator('#sensor-image').evaluate(image => image.decode());
  assert.ok(await page.locator('#sensor-image').evaluate(image => image.naturalWidth > 0));
  await page.locator('#result:visible').waitFor({timeout: 30000});
  const journal = await events(page);
  assert.ok(journal.some(event => event.kind === 'consequence' && event.event_kind === 'completed'), 'Actual team checkpoint');
  const picker = page.locator('#sensor-select');
  assert.equal(await picker.locator('optgroup').getAttribute('label'), 'Player inputs');
  assert.deepEqual(await picker.locator('optgroup option').allTextContents(),
    ['SPECTRA · Optical', 'PYRA · Thermal Bloom', 'FLUX · Circuit Relief']);
  const sensorImage = page.locator('#sensor-image:visible');
  await page.setViewportSize({width: 390, height: 800});
  for (const [role, title, capture] of [
    ['FLUX', 'Circuit Relief', 'flux-circuit-relief-mobile'],
    ['PYRA', 'Thermal Bloom', 'pyra-thermal-bloom-mobile'],
  ]) {
    const sample = journal.findLast(event => event.kind === 'observation' && event.role === role);
    const fetched = page.waitForResponse(origin + `api/feed/${role}/${sample.window}`);
    await picker.selectOption(role);
    assert.equal((await fetched).status(), 200);
    await sensorImage.waitFor();
    const description = await sensorImage.getAttribute('alt');
    assert.match(description, new RegExp(title + ' player input for window ' + sample.window));
    if (role === 'PYRA') assert.match(description, /Thermal reading 3 at motor column 4/);
    assert.match(description, new RegExp(role + ' height -?\\d+(?:\\.\\d+)? tiles'));
    assert.match(description, /Exit (locked|unlocked)\./);
    assert.match(await page.locator('#sensor-caption').textContent(), new RegExp('Sampled at tick ' + sample.tick));
    assert.match(await page.locator('#sensor-caption').textContent(), /Player input/);
    const size = await sensorImage.evaluate(async image => {
      await image.decode();
      return {native: [image.naturalWidth, image.naturalHeight], right: image.getBoundingClientRect().right,
        viewport: document.documentElement.clientWidth};
    });
    assert.deepEqual(size.native, [850, 295]);
    assert.ok(size.right <= size.viewport, 'The sensor image fits the mobile viewport');
    await screenshot(page, capture);
    const details = page.locator('#sensor-details:visible');
    assert.match(await details.textContent(), /SPECTRA at column \d+, PYRA at column \d+, FLUX at column \d+/);
    assert.ok(await details.evaluate(node => parseFloat(getComputedStyle(node).fontSize) >= 16));
    const zoom = page.getByRole('button', {name: 'Enlarge image'});
    await zoom.click();
    assert.equal(await zoom.getAttribute('aria-pressed'), 'true');
    assert.equal(await sensorImage.evaluate(image => Math.round(image.getBoundingClientRect().width)), 850);
    const scroll = page.locator('#sensor-scroll');
    assert.equal(await scroll.getAttribute('tabindex'), '0');
    await scroll.focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.getElementById('sensor-scroll').scrollLeft > 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await zoom.click();
    assert.equal(await zoom.getAttribute('aria-pressed'), 'false');
    assert.equal(await scroll.evaluate(node => node.scrollLeft), 0);
  }
  await picker.selectOption('SPECTRA');
  await sensorImage.waitFor();
  assert.match(await sensorImage.getAttribute('alt'), /SPECTRA Optical player input/);
  assert.equal(await page.locator('#sensor-details').isVisible(), true);
  await page.setViewportSize({width: 1280, height: 800});
  await page.locator('#sensor-select').selectOption('SPECTATOR');
  await screenshot(page, 'reactive-complete');
  const beforeReload = await page.locator('#transcript [data-seq]').evaluateAll(nodes => nodes.map(node => node.dataset.seq));
  await page.reload();
  await page.waitForFunction(count => document.querySelectorAll('#transcript [data-seq]').length >= count, beforeReload.length);
  const afterReload = await page.locator('#transcript [data-seq]').evaluateAll(nodes => nodes.map(node => node.dataset.seq));
  assert.deepEqual(afterReload, beforeReload, 'Reload restores each published message once');
  assert.equal(await page.locator('.bubble.speaking').count(), 0, 'Refreshing the same tab does not repeat queued speech');
  const finishedRun = await page.locator('#run-id').textContent();
  await page.getByRole('button', {name: 'Play again'}).click();
  await page.waitForFunction(previous => {
    const text = document.querySelector('#run-id').textContent;
    return text.startsWith('Run ') && text !== previous && Number(document.querySelector('#tick').textContent) > 0;
  }, finishedRun);
  assert.equal(await page.locator('#result').isVisible(), false);
});

for (const [name, viewport, reduced] of [
  ['mobile', {width: 390, height: 844}, 'no-preference'],
  ['narrow-reduced', {width: 320, height: 844}, 'reduce'],
]) {
  test(`spectator reflows: ${name}`, {timeout: 45000}, async t => {
    const origin = await server(t, 'reactive');
    const page = await pageFor(t, origin, viewport, reduced);
    await page.locator('#connection').filter({hasText: /connected/i}).waitFor();
    await page.locator('#start').focus();
    assert.equal(await page.locator('#start').evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Enter');
    await page.locator('#transcript [data-seq]').first().waitFor();
    await screenshot(page, name);
  });
}

async function events(page) {
  return page.evaluate(async () => {
    const status = await (await fetch('/api/status')).json();
    const all = []; let cursor = 0, batch;
    do {
      const response = await fetch('/api/events?after=' + cursor, {headers: {'X-Relay-Token': status.token}});
      if (!response.ok) throw Error('Event journal HTTP ' + response.status);
      batch = await response.json(); all.push(...batch.events); cursor = batch.cursor;
    } while (batch.has_more);
    return all;
  });
}

async function configure(editor, commands) {
  while (await editor.locator('[data-kind]').count() > 1) await editor.locator('[data-remove]').last().click();
  for (let index = 0; index < commands.length; index++) {
    if (index) await editor.locator('[data-add]').click();
    const command = commands[index];
    await editor.locator('[data-kind]').nth(index).selectOption(command.kind);
    if (command.direction != null) await editor.locator('[data-direction]').nth(index).selectOption(String(command.direction));
    if (command.ticks != null) await editor.locator('[data-ticks]').nth(index).fill(String(command.ticks));
    if (command.jump != null) await editor.locator('[data-jump]').nth(index).fill(String(command.jump));
  }
}

for (const jump of [0, 24]) {
  test(`manual controlled jump offset ${jump}`, {timeout: 90000}, async t => {
    const origin = await server(t, 'manual');
    const page = await pageFor(t, origin, {width: 1280, height: 800});
    await page.locator('#connection').filter({hasText: /^Connected$/}).waitFor();
    await page.locator('#start').click();
    const editor = role => page.locator(`[data-editor="${role}"]`);
    for (const role of ['SPECTRA', 'PYRA', 'FLUX']) await editor(role).locator('[data-submit]:enabled').waitFor();
    await configure(editor('SPECTRA'), [{kind:'RUN', direction:1, ticks:48}]);
    await configure(editor('PYRA'), [{kind:'VENT'}, {kind:'RUN', direction:1, ticks:32}]);
    await configure(editor('FLUX'), [{kind:'REROUTE'}, {kind:'RUN', direction:1, ticks:48}]);
    const tickBefore = await page.locator('#tick').textContent();
    const positionsBefore = await page.locator('[data-robot]').evaluateAll(nodes => nodes.map(n => [n.dataset.robot, n.dataset.x, n.dataset.y]));
    await editor('SPECTRA').locator('[data-submit]').focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    await editor('FLUX').locator('[data-submit]').click();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#tick').textContent(), tickBefore, 'No early tick before third role');
    assert.deepEqual(await page.locator('[data-robot]').evaluateAll(nodes => nodes.map(n => [n.dataset.robot, n.dataset.x, n.dataset.y])), positionsBefore, 'No early motion');
    await page.evaluate(() => window.scrollTo(0, 0));
    await screenshot(page, `manual-${jump}-ready`);
    await editor('PYRA').locator('[data-submit]').click();
    await page.waitForFunction(() => Number(document.querySelector('#window').textContent.match(/\d+/)?.[0] || 0) >= 2, null, {timeout:30000});
    for (const role of ['SPECTRA', 'PYRA', 'FLUX']) await editor(role).locator('[data-submit]:enabled').waitFor();
    await configure(editor('SPECTRA'), [{kind:'RUN', direction:1, ticks:60, jump}]);
    await configure(editor('PYRA'), [{kind:'WAIT', ticks:1}]);
    await configure(editor('FLUX'), [{kind:'WAIT', ticks:1}]);
    if (jump === 0) {
      await editor('SPECTRA').locator('[data-jump]').fill('60');
      await editor('SPECTRA').locator('[data-submit]').click();
      assert.match(await editor('SPECTRA').locator('[data-feedback]').textContent(), /jump offset/i);
      await editor('SPECTRA').locator('[data-jump]').fill('0');
    }
    for (const role of ['SPECTRA', 'PYRA', 'FLUX']) await editor(role).locator('[data-submit]').click();
    await page.waitForFunction(() => Number(document.querySelector('#tick').textContent.match(/\d+/)?.[0] || 0) >= 240, null, {timeout:30000});
    const journal = await events(page);
    const starts = journal.filter(e => e.kind === 'window_started');
    assert.ok(starts.length >= 2);
    for (const start of starts.slice(0,2)) assert.deepEqual(Object.values(start.starts), [start.tick, start.tick, start.tick]);
    const contacts = journal.filter(e => e.kind === 'consequence' && e.role === 'SPECTRA' && e.window === 2);
    assert.ok(contacts.some(e => e.event_kind === 'takeoff'));
    assert.ok(contacts.some(e => e.event_kind === (jump === 0 ? 'side_contact' : 'landing')));
    if (jump === 24) assert.ok(contacts.some(e => e.event_kind === 'landing' && e.y === 128), JSON.stringify(contacts));
    else assert.ok(contacts.some(e => e.event_kind === 'side_contact'), JSON.stringify(contacts));
    assert.ok(journal.some(e => e.kind === 'consequence' && e.event_kind === 'rerouted'));
    assert.ok(journal.some(e => e.kind === 'dialogue'));
    if (jump === 0) await page.locator('#consequences').scrollIntoViewIfNeeded();
    await screenshot(page, `manual-${jump}-result`);
  });
}

test('restart clears an active manual match and synchronizes another tab', {timeout: 45000}, async t => {
  const origin = await server(t, 'manual');
  const page = await pageFor(t, origin, {width: 1280, height: 800});
  const observer = await page.context().newPage();
  await observer.goto(origin);
  await page.getByRole('button', {name: 'Start match'}).click();
  const spectra = page.locator('[data-editor="SPECTRA"]');
  const pyra = page.locator('[data-editor="PYRA"]');
  const flux = page.locator('[data-editor="FLUX"]');
  await spectra.locator('[data-submit]:enabled').waitFor();
  const oldRun = await page.locator('#run-id').textContent();
  await observer.locator('#run-id').filter({hasText: oldRun}).waitFor();
  await configure(spectra, [{kind:'RUN', direction:1, ticks:42}]);
  await configure(pyra, [{kind:'VENT'}]);
  await configure(flux, [{kind:'REROUTE'}]);
  for (const editor of [spectra, pyra, flux]) await editor.locator('[data-submit]').click();
  await page.locator('#bridge').filter({hasText: 'Powered'}).waitFor();
  await observer.locator('#bridge').filter({hasText: 'Powered'}).waitFor();
  await spectra.locator('[data-submit]:enabled').waitFor();
  await configure(spectra, [{kind:'RUN', direction:1, ticks:57}, {kind:'WAIT', ticks:1}]);
  const restart = page.getByRole('button', {name: 'Restart Match'});
  await restart.focus();
  await page.keyboard.press('Enter');
  for (const tab of [page, observer]) {
    await tab.locator('#phase').filter({hasText: 'Ready to start'}).waitFor();
    await tab.locator('#bridge').filter({hasText: 'Retracted'}).waitFor();
    assert.notEqual(await tab.locator('#run-id').textContent(), oldRun);
    assert.equal(await tab.locator('#tick').textContent(), '0');
    assert.equal(await tab.locator('#transcript [data-seq], #consequences [data-seq]').count(), 0);
    assert.equal(tab.url(), origin);
  }
  assert.equal(await spectra.locator('[data-kind]').count(), 1);
  assert.equal(await spectra.locator('[data-kind]').inputValue(), 'WAIT');
  assert.equal(await spectra.locator('[data-submit]').isEnabled(), false);
  await page.getByRole('button', {name: 'Start match'}).click();
  await spectra.locator('[data-submit]:enabled').waitFor();
});




test('baseline launcher waits for Start and publishes a real fixture resolution', {timeout:60000}, async t => {
  const origin = await server(t, 'baseline');
  const page = await pageFor(t, origin, {width:1280, height:800});
  await page.locator('#connection').filter({hasText: /^Connected$/}).waitFor();
  assert.deepEqual(await page.locator('#sensor-select optgroup option').allTextContents(),
    ['SPECTRA · Optical', 'PYRA · Thermal Bloom', 'FLUX · Circuit Relief']);
  const before = await events(page);
  await page.waitForTimeout(500);
  assert.equal((await events(page)).filter(event => event.kind === 'window_started').length, 0);
  assert.ok(before.every(event => event.tick === 0));
  await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelectorAll('#transcript [data-seq]').length > 0, null, {timeout:30000});
  await page.locator('#consequences [data-seq]').first().waitFor({timeout:30000});
  await screenshot(page, 'baseline-live');
});


test('hostile public speech stays inert text', {timeout:45000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width:1280, height:800});
  const hostile = '<img src=x onerror="window.__speechExecuted=1">';
  await page.route('**/api/events?after=*', async route => {
    const response = await route.fetch();
    const body = await response.json();
    for (const event of body.events) if (event.kind === 'dialogue' && event.role === 'SPECTRA') event.text = hostile;
    await route.fulfill({response, json:body});
  });
  await page.locator('#connection').filter({hasText: /^Connected$/}).waitFor();
  await page.locator('#start').click();
  await page.locator('#transcript [data-role="SPECTRA"] p').filter({hasText:hostile}).first().waitFor();
  assert.equal(await page.locator('#transcript img').count(), 0);
  assert.equal(await page.evaluate(() => window.__speechExecuted), undefined);
  await page.unrouteAll({behavior:'wait'});
});

const speechRoles = ['SPECTRA', 'PYRA', 'FLUX'];
const longSpeech = {
  SPECTRA: 'I can see the landing zone past the bridge. Hold your jump until all three of us reach the near edge. '
    + 'I will cross first, check the raised bank, and call out when the path to the shard is clear.\n👩‍🚀 '
    + 'Our meeting point is beside the exit. Wait for my signal before departing.',
  PYRA: 'The motor is still too hot. I am moving to the console to vent it before FLUX reroutes power. '
    + 'Keep clear of the gap while I cool the housing and check the thermal ring. '
    + 'Once it drops, I will confirm we can extend the deck and cross together.',
  FLUX: 'I see the bridge power circuit. I will wait for PYRA to confirm the vent before I reroute it. '
    + 'I can check the spare energy cell on the way to the exit.\nSignal ' + 'X'.repeat(100) + ' ends here.',
};

function speechWorld(positions, y = 0) {
  const robot = {y, vx: 0, vy: 0, grounded: true, facing: 1, pose: 'idle'};
  return {tick: 1, robots: Object.fromEntries(speechRoles.map((role, i) => [role, {...robot, x: positions[i]}]))};
}

async function loadSpeechFixture(page, {world = speechWorld([768, 768, 768]), speech = longSpeech} = {}) {
  const run = await page.evaluate(async () => (await (await fetch('/api/status')).json()).run_id);
  const journal = [
    {kind: 'state', world},
    {kind: 'phase_open', window: 1, phase: 'broadcast'},
    ...speechRoles.map(role => ({kind: 'dialogue', role, text: speech[role], window: 1, phase: 'broadcast'})),
  ];
  await page.route('**/api/events?after=*', route => {
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    const events = journal.slice(after).map((event, n) => ({...event, seq: after + n + 1, tick: 1}));
    return route.fulfill({json: {events, cursor: journal.length, run_id: run, has_more: false}});
  });
  await page.clock.install();
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#transcript article').length === 3);
  return journal;
}

async function bubbleScroll(page) {
  return page.locator('.bubble.speaking .bubble-message').evaluateAll(nodes => nodes.map(node => ({
    role: node.closest('.bubble').dataset.bubble, top: node.scrollTop,
    end: node.scrollHeight - node.clientHeight, font: parseFloat(getComputedStyle(node).fontSize),
  })));
}

test('isolated broadcasts get complete individual turns in journal order', {timeout:45000}, async t => {
  const origin = await server(t, 'manual');
  const page = await pageFor(t, origin, {width: 320, height: 780});
  const speech = {SPECTRA: 'The landing is clear.', PYRA: 'Ready.', FLUX: 'Power is on.'};
  const journal = await loadSpeechFixture(page, {speech});
  const speakers = async () => (await bubbleScroll(page)).map(row => row.role);
  assert.equal(await page.locator('#transcript article').count(), 3, 'All released lines are immediately available');
  assert.deepEqual(await speakers(), ['SPECTRA']);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), speech.SPECTRA);
  await page.clock.runFor(1500);
  assert.deepEqual(await speakers(), ['SPECTRA']);
  assert.equal(await page.locator('#caption-history').isVisible(), false, 'An isolated group does not catch up');
  await page.clock.runFor(600);
  assert.deepEqual(await speakers(), ['PYRA']);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), speech.PYRA);
  await page.clock.runFor(1500);
  assert.deepEqual(await speakers(), ['PYRA'], 'Each short message gets its own hold');
  await page.clock.runFor(600);
  assert.deepEqual(await speakers(), ['FLUX']);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), speech.FLUX);
  await page.clock.runFor(2100);
  assert.deepEqual(await speakers(), []);
  journal.push({kind: 'phase_open', window: 2, phase: 'broadcast'},
    {kind: 'dialogue', role: 'SPECTRA', text: 'Window two.', window: 2, phase: 'broadcast'});
  await page.clock.runFor(500);
  assert.equal(await page.locator('#transcript article').count(), 4);
  assert.deepEqual(await speakers(), ['SPECTRA']);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), 'Window two.');
  await page.clock.runFor(2100);
  assert.deepEqual(await speakers(), []);
});

test('an isolated long opener is complete in the reader and advances by the six-second cap', {timeout:45000}, async t => {
  const origin = await server(t, 'manual');
  const page = await pageFor(t, origin, {width: 390, height: 844});
  const speech = {SPECTRA: 'Long opening. ' + 'X'.repeat(400), PYRA: 'Second.', FLUX: 'Third.'};
  await loadSpeechFixture(page, {speech});
  assert.equal(await page.locator('#transcript article').count(), 3);
  await page.getByRole('button', {name: 'Pause captions'}).click();
  await page.getByRole('button', {name: 'Read current speech'}).click();
  const dialog = page.getByRole('dialog', {name: 'Public speech'});
  assert.equal(await dialog.getByRole('region', {name: 'Complete message'}).textContent(), speech.SPECTRA);
  await dialog.getByRole('button', {name: 'Return to conversation'}).click();
  await page.getByRole('button', {name: 'Resume captions'}).click();
  await page.clock.runFor(5000);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), speech.SPECTRA);
  await page.clock.runFor(1500);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), speech.PYRA);
  assert.equal(await page.locator('#caption-history').isVisible(), false);
});

test('an unheld long caption scrolls during its automatic turn', {timeout:45000}, async t => {
  const origin = await server(t, 'manual');
  const page = await pageFor(t, origin, {width: 390, height: 844});
  await loadSpeechFixture(page);
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 100));
  const [initial] = await bubbleScroll(page);
  assert.equal(initial.role, 'SPECTRA');
  assert.ok(initial.end > 0);
  await page.clock.runFor(3000);
  const [scrolled] = await bubbleScroll(page);
  assert.equal(scrolled.role, 'SPECTRA');
  assert.ok(scrolled.top > 0 && scrolled.top < scrolled.end, 'The unheld caption visibly scrolls before its cap');
});

async function assertBubblesFit(page) {
  const {viewport, boxes, overflow} = await page.evaluate(() => {
    const dock = document.querySelector('#stage-viewport[data-speech-docked] #bubbles');
    const viewport = (dock || document.querySelector('#stage-scroll')).getBoundingClientRect().toJSON();
    if (!dock) viewport.bottom = viewport.top + document.querySelector('#stage').clientHeight;
    const boxes = [...document.querySelectorAll('.bubble:not([hidden])')].map(node => node.getBoundingClientRect().toJSON());
    return {viewport, boxes, overflow: document.documentElement.scrollWidth - innerWidth};
  });
  assert.ok(overflow <= 1, 'Speech does not widen the page');
  assert.ok(boxes.length > 0);
  for (const [i, box] of boxes.entries()) {
    assert.ok(box.left >= viewport.left && box.right <= viewport.right &&
      box.top >= viewport.top && box.bottom <= viewport.bottom, `Bubble ${i} is inside the stage`);
    assert.ok(boxes.slice(0, i).every(other => box.right <= other.left || box.left >= other.right ||
      box.bottom <= other.top || box.top >= other.bottom), `Bubble ${i} does not overlap another`);
  }
}

for (const native of [true, false]) {
  test(`${native ? 'native' : 'fallback'} presentation controls fit at doubled text size`, {timeout:45000}, async t => {
    const origin = await server(t, 'manual');
    const page = await pageFor(t, origin, {width: 320, height: 568}, 'reduce');
    await loadSpeechFixture(page, {world: presentationFixture()});
    await page.evaluate(native => {
      document.documentElement.style.fontSize = '32px';
      if (!native) document.querySelector('#stage-shell').requestFullscreen = undefined;
    }, native);
    const toggle = page.locator('#stage-fullscreen');
    assert.ok(await toggle.evaluate(button => button.getBoundingClientRect().right <=
      button.closest('.scene-panel').getBoundingClientRect().right), 'Dashboard launcher fits in its panel');
    await toggle.click();
    await page.locator(`#stage-shell[data-presentation="${native ? 'native' : 'game-only'}"]`).waitFor();
    await assertPresentationControlsFit(page);
    await page.getByRole('button', {name: 'Exit to dashboard'}).click();
    await page.getByRole('button', {name: 'Fullscreen', exact: true}).waitFor();
  });
}

async function assertPresentationControlsFit(page) {
  const clipped = await page.locator('#stage-controls :is(button, select)').evaluateAll(controls => controls
    .filter(control => {
      const rect = control.getBoundingClientRect();
      return rect.left < -1 || rect.right > document.documentElement.clientWidth + 1 ||
        rect.top < -1 || rect.bottom > document.documentElement.clientHeight + 1;
    }).map(control => control.id));
  assert.deepEqual(clipped, [], 'All stage controls stay reachable');
}

for (const scenario of ['robot', 'short', 'movement']) {
  test(`follow speech stays usable during ${scenario}`, {timeout:45000}, async t => {
    const origin = await server(t, 'manual');
    const width = scenario === 'movement' ? 780 : 568;
    const height = scenario === 'short' ? 200 : 320;
    const x = scenario === 'movement' ? 320 : 1536;
    const page = await pageFor(t, origin, {width, height}, 'reduce');
    const world = {...speechWorld([x, 768, 1024]), bridge_powered: true};
    const journal = await loadSpeechFixture(page, {world});
    await page.getByRole('button', {name: 'Pause captions'}).click();
    await page.locator('#stage-shell').evaluate(el => {el.requestFullscreen = undefined;});
    await page.locator('#stage-fullscreen').click();
    await page.getByLabel('Camera', {exact: true}).selectOption('SPECTRA');
    if (scenario !== 'movement') await page.getByLabel('Text size', {exact: true}).selectOption('largest');
    await waitForFollowScale(page, 'SPECTRA');
    if (scenario === 'movement') {
      const rows = () => page.locator('.bubble.speaking').evaluateAll(nodes => nodes.map(node => node.offsetTop));
      const before = await rows();
      await publishPose(page, journal, {...world, robots: {...world.robots,
        SPECTRA: {...world.robots.SPECTRA, x: x + 16}}}, 2);
      assert.deepEqual(await rows(), before, 'A single physics tick keeps each speaker in the same row');
    }
    await assertBubblesFit(page);
    assert.ok(await page.evaluate(() => {
      const robot = document.querySelector('[data-robot="SPECTRA"] .robot-art').getBoundingClientRect();
      return [...document.querySelectorAll('.bubble.speaking')].every(node => {
        const bubble = node.getBoundingClientRect();
        return bubble.right <= robot.left || bubble.left >= robot.right ||
          bubble.bottom <= robot.top || bubble.top >= robot.bottom;
      });
    }), 'All speech stays clear of the followed robot');
    await page.getByRole('button', {name: 'Read current speech'}).click();
    assert.equal(await page.getByRole('region', {name: 'Complete message'}).textContent(), longSpeech.SPECTRA);
  });
}

test('long released speech is visible and intact on a narrow stage', {timeout:45000}, async t => {
  const origin = await server(t, 'manual');
  const page = await pageFor(t, origin, {width: 320, height: 780});
  const journal = await loadSpeechFixture(page);
  const text = page.locator('.bubble.speaking .bubble-message');
  assert.ok(await text.isVisible(), 'Speech is visible at 320px');
  assert.equal(await text.textContent(), longSpeech.SPECTRA);
  await assertBubblesFit(page);
  assert.ok(await page.evaluate(() => {
    const artTop = document.querySelector('.robot-art').getBoundingClientRect().top;
    return [...document.querySelectorAll('.bubble.speaking')].every(node => node.getBoundingClientRect().bottom <= artTop);
  }), 'Speech leaves the grounded robots visible');
  await page.screenshot({path: join(output, 'speech-320.png')});
  const initial = await bubbleScroll(page);
  assert.ok(initial.every(row => row.top === 0 && row.end > 0 && row.font >= 16));
  await page.getByRole('button', {name: 'Pause captions'}).click();
  await text.evaluate(node => { node.scrollTop = Math.min(40, node.scrollHeight - node.clientHeight); });
  const scrolled = await bubbleScroll(page);
  assert.ok(scrolled[0].top > 0, 'The viewer can scroll a long held caption');

  const feed = page.getByLabel('Choose view');
  await feed.selectOption('PYRA');
  assert.equal(await page.locator('#stage').isVisible(), false);
  await page.clock.runFor(3000);
  await feed.selectOption('SPECTATOR');
  const returned = await bubbleScroll(page);
  assert.deepEqual(returned, scrolled, 'Returning to the stage preserves manual reading progress');

  const paused = await bubbleScroll(page);
  journal.push({kind: 'state', world: speechWorld([0, 1536, 3072])});
  await page.clock.runFor(10_000);
  await page.waitForFunction(() => document.querySelector('[data-robot="FLUX"]').dataset.x === '3072');
  assert.deepEqual(await bubbleScroll(page), paused, 'Pose and journal updates do not reset speech or advance paused text');

  await page.setViewportSize({width: 390, height: 844});
  const textSize = page.getByLabel('Text size', {exact: true});
  await textSize.selectOption('large');
  assert.ok((await bubbleScroll(page)).every(row => row.font === 18));
  await textSize.selectOption('largest');
  assert.ok((await bubbleScroll(page)).every(row => row.font === 20));
  await assertBubblesFit(page);
  await page.getByRole('button', {name: 'Enlarge room'}).click();
  await page.locator('#stage-scroll').evaluate(el => { el.scrollLeft = 400; });
  assert.equal(await page.locator('#stage-viewport').getAttribute('data-speech-docked'), '');
  assert.equal(await page.locator('.bubble.speaking').getAttribute('data-bubble'), 'SPECTRA');
  assert.ok(await text.isVisible(), 'Docking keeps the offscreen speaker identifiable at narrow width');
  await assertBubblesFit(page);

  const read = page.getByRole('button', {name: 'Read current speech'});
  await read.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', {name: 'Public speech'});
  assert.ok(await dialog.isVisible());
  const complete = dialog.getByRole('region', {name: 'Complete message'});
  assert.equal(await complete.textContent(), longSpeech.SPECTRA, 'Current opens the displayed line, not a later transcript row');
  await dialog.getByRole('button', {name: 'Jump to latest'}).click();
  assert.equal(await complete.textContent(), longSpeech.FLUX);
  assert.equal(await complete.evaluate(el => getComputedStyle(el).fontSize), '20px');
  await page.screenshot({path: join(output, 'speech-reader-390.png')});
  const nextText = '<img src=x onerror="window.__speechExecuted=1">';
  journal.push({kind: 'phase_open', window: 2, phase: 'broadcast'});
  await page.clock.fastForward(400);
  await page.waitForFunction(() => document.querySelector('#window').textContent === '2');
  assert.equal(await complete.textContent(), longSpeech.FLUX, 'Opening a phase does not replace a message being read');
  assert.equal(await page.locator('[data-bubble="SPECTRA"] .bubble-message').textContent(), longSpeech.SPECTRA);
  journal.push({kind: 'dialogue', role: 'SPECTRA', text: nextText, window: 2, phase: 'broadcast'});
  await page.clock.runFor(500);
  await page.waitForFunction(() => document.querySelectorAll('#transcript article').length === 4);
  assert.equal(await complete.textContent(), longSpeech.FLUX, 'New dialogue does not replace the open message');
  await dialog.getByRole('button', {name: 'Previous'}).click();
  assert.equal(await complete.textContent(), longSpeech.PYRA);
  await dialog.getByRole('button', {name: 'Next'}).click();
  await dialog.getByRole('button', {name: 'Next'}).click();
  assert.equal(await complete.textContent(), nextText);
  assert.equal(await dialog.locator('img').count(), 0);
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(), false);
  assert.ok(await read.evaluate(el => el === document.activeElement));

  await page.setViewportSize({width: 1280, height: 800});
  await page.getByRole('button', {name: 'Room overview'}).click();
  await textSize.selectOption('normal');
  await page.getByRole('button', {name: 'Resume captions'}).click();
  await page.clock.runFor(3500);
  assert.equal(await page.locator('[data-bubble="SPECTRA"] .bubble-message').textContent(), nextText);
  assert.equal(await page.locator('#bubbles img').count(), 0);
  assert.equal(await page.evaluate(() => window.__speechExecuted), undefined);
  assert.deepEqual(await bubbleScroll(page), [{role: 'SPECTRA', top: 0, end: 0, font: 16}], 'Entire short message fits at desktop size');
  await assertBubblesFit(page);
});

test('a panned wide overlay marks offscreen speakers by direction', {timeout:45000}, async t => {
  const origin = await server(t, 'manual');
  const page = await pageFor(t, origin, {width: 610, height: 844});
  await loadSpeechFixture(page, {world: speechWorld([0, 1536, 3072])});
  await page.getByRole('button', {name: 'Pause captions'}).click();
  await page.getByRole('button', {name: 'Enlarge room'}).click();
  await page.locator('#stage-scroll').evaluate(el => { el.scrollLeft = el.scrollWidth; });
  await page.waitForFunction(() => document.querySelector('[data-bubble="SPECTRA"]').dataset.offscreen === 'left');
  await page.locator('#stage-scroll').evaluate(el => { el.scrollLeft = 0; });
  await page.waitForFunction(() => document.querySelector('[data-bubble="FLUX"]').dataset.offscreen === 'right');
  assert.equal(await page.locator('.bubble.speaking').getAttribute('data-bubble'), 'SPECTRA');
  await assertBubblesFit(page);
});

test('reduced motion advances static captions and preserves an explicit hold', {timeout:45000}, async t => {
  const origin = await server(t, 'manual');
  const page = await pageFor(t, origin, {width: 390, height: 844}, 'reduce');
  const speech = {SPECTRA: 'First.', PYRA: 'Second.', FLUX: 'Third.'};
  await loadSpeechFixture(page, {speech});
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), speech.SPECTRA);
  assert.ok(await page.getByRole('button', {name: 'Pause captions'}).isVisible());
  await page.clock.runFor(2100);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), speech.PYRA);
  await page.getByRole('button', {name: 'Pause captions'}).click();
  await page.emulateMedia({reducedMotion: 'no-preference'});
  await page.clock.runFor(6000);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), speech.PYRA);
  assert.equal(await page.getByRole('button', {name: 'Resume captions'}).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', {name: 'Next caption'}).click();
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), speech.FLUX);
  await page.clock.runFor(3000);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), speech.FLUX);
});

test('the active bubble keeps reading progress when robots cross', {timeout:45000}, async t => {
  const origin = await server(t, 'manual');
  const page = await pageFor(t, origin, {width: 320, height: 780});
  const journal = await loadSpeechFixture(page, {world: speechWorld([756, 768, 780], 1280)});
  await page.getByRole('button', {name: 'Pause captions'}).click();
  await page.locator('.bubble.speaking .bubble-message').evaluate(node => { node.scrollTop = 40; });
  const [before] = await bubbleScroll(page);
  assert.ok(before.top > 0);
  journal.push({kind: 'state', world: speechWorld([780, 768, 756], 1280)});
  await page.clock.runFor(500);
  await page.waitForFunction(() => document.querySelector('[data-robot="SPECTRA"]').dataset.x === '780');
  const [after] = await bubbleScroll(page);
  assert.equal(after.role, before.role);
  assert.ok(after.top >= before.top, 'Crossing does not reset the active message');
  await assertBubblesFit(page);
});

function presentationFixture() {
  const world = speechWorld([128, 1024, 3000]);
  world.robots.FLUX.y = 128;
  return world;
}

async function framing(page, role) {
  return page.locator(`[data-robot="${role}"] .robot-art`).evaluate(art => {
    const stage = document.querySelector('#stage').getBoundingClientRect();
    const actor = art.getBoundingClientRect();
    return {width: actor.width, x: actor.left - stage.left, y: actor.top - stage.top,
      right: stage.right - actor.right, bottom: stage.bottom - actor.bottom};
  });
}

function assertInFrame(frame) {
  assert.ok(frame.width > 0 && [frame.x, frame.y, frame.right, frame.bottom].every(value => value >= -1),
    `Robot is fully framed: ${JSON.stringify(frame)}`);
}

async function waitForFollowScale(page, role) {
  // ResizeObserver applies the new projection after the viewport's CSS size changes.
  await page.waitForFunction(role => {
    const stage = document.querySelector('#stage');
    const width = stage.clientWidth, height = stage.clientHeight;
    const tilesAcross = width < height ? 5 : 6.5;
    const expectedWidth = Math.min(width / tilesAcross, height / 3.5) * 8 / 9;
    const art = document.querySelector(`[data-robot="${role}"] .robot-art`);
    return Math.abs(art.getBoundingClientRect().width - expectedWidth) < 1;
  }, role).catch(async error => {
    const geometry = await page.evaluate(role => {
      const stage = document.querySelector('#stage');
      const art = document.querySelector('[data-robot="' + role + '"] .robot-art');
      return {width: stage.clientWidth, height: stage.clientHeight, art: art.getBoundingClientRect().width,
        dock: document.querySelector('#bubbles').getBoundingClientRect().toJSON()};
    }, role);
    throw new Error('Follow projection did not settle: ' + JSON.stringify(geometry), {cause: error});
  });
}

async function publishPose(page, journal, world, tick) {
  journal.push({kind: 'state', world: {...world, tick}});
  await page.waitForFunction(tick => document.querySelector('#stage').dataset.tick === String(tick), tick);
}

test('native fullscreen shares camera and dialogue without resetting the match', {timeout:45000}, async t => {
  const origin = await server(t, 'manual');
  const page = await pageFor(t, origin, {width: 1280, height: 800});
  const journal = await loadSpeechFixture(page, {world: presentationFixture()});
  const camera = page.getByLabel('Camera', {exact: true});
  const enter = page.getByRole('button', {name: 'Fullscreen', exact: true});
  const exit = page.getByRole('button', {name: 'Exit to dashboard'});
  assert.equal(await camera.inputValue(), 'room');
  await page.getByRole('button', {name: 'Enlarge room'}).click();
  const pan = await page.locator('#stage-scroll').evaluate(node => {node.scrollLeft = 190; return node.scrollLeft;});
  assert.ok(pan > 0);
  const runID = await page.locator('#run-id').textContent();
  await enter.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.fullscreenElement?.id === 'stage-shell');
  assert.equal(await page.locator('#stage-shell').getAttribute('data-presentation'), 'native');
  assert.equal(await camera.inputValue(), 'room');
  assert.ok(await page.locator('#start').evaluate(node => Boolean(node.closest('[inert]'))));
  const room = await framing(page, 'SPECTRA');
  for (const role of speechRoles) assertInFrame(await framing(page, role));
  await assertBubblesFit(page);
  await page.screenshot({path: join(output, 'fullscreen-whole-room.png')});

  for (const role of speechRoles) {
    await camera.selectOption(role);
    await waitForFollowScale(page, role);
    const followed = await framing(page, role);
    assert.ok(followed.width > room.width * 1.4);
    assertInFrame(followed);
  }
  await page.screenshot({path: join(output, 'fullscreen-follow.png')});
  const jumping = presentationFixture();
  Object.assign(jumping.robots.FLUX, {x: 2880, y: 320, grounded: false, pose: 'ascent'});
  await publishPose(page, journal, jumping, 2);
  assertInFrame(await framing(page, 'FLUX'));
  const respawn = presentationFixture();
  Object.assign(respawn.robots.FLUX, {x: 128, y: 0, pose: 'idle'});
  await publishPose(page, journal, respawn, 3);
  assertInFrame(await framing(page, 'FLUX'));

  const read = page.getByRole('button', {name: 'Read current speech'});
  await read.click();
  const dialog = page.getByRole('dialog', {name: 'Public speech'});
  assert.ok(await dialog.isVisible());
  assert.equal(await dialog.getByRole('region', {name: 'Complete message'}).textContent(), longSpeech.SPECTRA);
  journal.push({kind: 'dialogue', role: 'PYRA', text: 'Ready for the next jump.', window: 2, phase: 'broadcast'});
  await page.waitForFunction(() => document.querySelectorAll('#transcript article').length === 4);
  assert.equal(await dialog.getByRole('region', {name: 'Complete message'}).textContent(), longSpeech.SPECTRA);
  assert.ok(await dialog.evaluate(node => document.fullscreenElement?.contains(node)));
  assert.equal(await page.locator('#run-id').textContent(), runID);
  await dialog.getByRole('button', {name: 'Return to conversation'}).click();
  await camera.selectOption('room');
  await exit.click();
  await page.waitForFunction(() => !document.fullscreenElement && !document.querySelector('#stage-shell').dataset.presentation);
  assert.equal(await page.locator('#stage-scroll').evaluate(node => node.scrollLeft), pan);
  assert.ok(await enter.evaluate(node => node === document.activeElement));

  await camera.selectOption('PYRA');
  await enter.click();
  await page.waitForFunction(() => document.fullscreenElement?.id === 'stage-shell');
  assert.equal(await camera.inputValue(), 'PYRA');
  await page.evaluate(() => document.exitFullscreen());
  await enter.waitFor();
  assert.equal(await camera.inputValue(), 'PYRA');
  assert.ok(await enter.evaluate(node => node === document.activeElement));
  assert.equal(await page.locator('#start').evaluate(node => Boolean(node.closest('[inert]'))), false);
});

for (const unavailable of [true, false]) {
  const reason = unavailable ? 'unavailable' : 'denied';
  test(`game-only fallback when native fullscreen is ${reason}`, {timeout:45000}, async t => {
    const origin = await server(t, 'manual');
    const width = unavailable ? 320 : 390;
    const page = await pageFor(t, origin, {width, height: 780}, 'reduce', {hasTouch: true, isMobile: true});
    const journal = await loadSpeechFixture(page, {world: presentationFixture()});
    await page.getByRole('button', {name: 'Pause captions'}).click();
    await page.evaluate(unavailable => {
      if (unavailable) document.querySelector('#stage-shell').requestFullscreen = undefined;
      else document.querySelector('#stage-shell').requestFullscreen = () => Promise.reject(new Error('Denied by test'));
    }, unavailable);
    const enter = page.getByRole('button', {name: 'Fullscreen', exact: true});
    await page.evaluate(() => window.scrollTo(0, 160));
    await enter.scrollIntoViewIfNeeded();
    const scrollY = await page.evaluate(() => window.scrollY);
    assert.ok(scrollY > 0, 'Exercise restoration of a scrolled dashboard');
    await enter.tap();
    await page.getByText('Game-only view', {exact: true}).waitFor();
    assert.equal(await page.evaluate(() => document.fullscreenElement), null);
    assert.ok(await page.locator('#sensor-select').evaluate(node => Boolean(node.closest('[inert]'))));
    const camera = page.getByLabel('Camera', {exact: true});
    const whole = await framing(page, 'SPECTRA');
    await camera.selectOption('SPECTRA');
    const followed = await framing(page, 'SPECTRA');
    assert.ok(followed.width > whole.width * 2, 'Portrait follow zoom admits the surrounding terrain');
    assertInFrame(followed);
    const landing = presentationFixture();
    Object.assign(landing.robots.SPECTRA, {x: 2656, y: 128, pose: 'landing'});
    await publishPose(page, journal, landing, 2);
    assertInFrame(await framing(page, 'SPECTRA'));
    await assertBubblesFit(page);
    assert.ok(await page.evaluate(() => {
      const actor = document.querySelector('[data-robot="SPECTRA"] .robot-art').getBoundingClientRect();
      return [...document.querySelectorAll('.bubble.speaking')].every(node => {
        const bubble = node.getBoundingClientRect();
        return bubble.right <= actor.left || bubble.left >= actor.right ||
          bubble.bottom <= actor.top || bubble.top >= actor.bottom;
      });
    }), 'The followed robot stays visible below the bubbles');
    if (unavailable) await page.screenshot({path: join(output, 'game-only-320.png')});

    await page.getByRole('button', {name: 'Read current speech'}).tap();
    const dialog = page.getByRole('dialog', {name: 'Public speech'});
    assert.ok(await dialog.isVisible());
    await page.keyboard.press('Escape');
    await dialog.waitFor({state: 'hidden'});
    assert.equal(await page.locator('#stage-shell').getAttribute('data-presentation'), 'game-only');
    await page.setViewportSize({width: 780, height: 320});
    await page.waitForFunction(() => document.querySelector('#stage-shell').clientWidth === 780);
    await waitForFollowScale(page, 'SPECTRA');
    assertInFrame(await framing(page, 'SPECTRA'));
    await assertBubblesFit(page);
    await page.setViewportSize({width, height: 780});
    await page.keyboard.press('Escape');
    await enter.waitFor();
    assert.equal(await page.evaluate(() => window.scrollY), scrollY);
    assert.ok(await enter.evaluate(node => node === document.activeElement));
    assert.equal(await camera.inputValue(), 'SPECTRA');
  });
}

test('routine walks alternate with regrouping on the illuminated exit bank', {timeout: 60000}, async t => {
  const origin = await server(t, 'two-route', '--adaptive', '--discussion', 'public-state',
    '--compact', '--travel-vote', 'neutral');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const summary = page.locator('#discussion-summary');
  await page.locator('#start').click();
  await page.locator('#result:visible').filter({hasText: 'Checkpoint complete'}).waitFor({timeout: 30000});
  assert.match(await summary.textContent(), /3 discussions skipped/);
  const rows = await events(page);
  assert.deepEqual(rows.filter(e => e.kind === 'discussion' && e.skipped).map(e => e.window), [6, 8, 10]);
  // Replay the real journal up to each barrier so even sub-frame phases are inspectable.
  let through = 0;
  await page.route('**/api/events?after=*', async route => {
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    await route.fulfill({json: {run_id: rows[0].run_id, cursor: through, has_more: false,
      events: rows.filter(row => row.seq > after && row.seq <= through)}});
  });
  through = rows.find(e => e.kind === 'phase_open' && e.phase === 'broadcast').seq;
  await page.reload();
  await summary.filter({hasText: 'Team discussion'}).waitFor();
  through = rows.find(e => e.window === 6 && e.kind === 'phase_open').seq;
  await page.locator('#phase').filter({hasText: 'Deciding actions'}).waitFor();
  await summary.filter({hasText: 'Routine movement'}).waitFor();
  await page.screenshot({path: join(output, 'routine-walk.png')});
  through = rows.find(e => e.window === 7 && e.kind === 'phase_open').seq;
  await summary.filter({hasText: 'Regrouping'}).waitFor();
  await page.screenshot({path: join(output, 'regroup.png')});
  through = rows.at(-1).seq;
  await summary.filter({hasText: '3 discussions skipped'}).waitFor();
});

test('catalog replay loads the exact player PNGs from offline provider requests', {timeout: 60000}, async t => {
  const directory = await mkdtemp(join(output, 'catalog-'));
  const inventory = JSON.parse(runPython(['tools/browser/make_sensor_fixtures.py', directory]));
  assert.equal(Object.keys(inventory).length, 9);
  const page = await browser.newPage({viewport: {width: 1220, height: 900}});
  t.after(() => page.close());
  for (const [room, hashes] of Object.entries(inventory)) {
    const loaded = new Map();
    const collect = response => loaded.set(response.url(), response);
    page.on('response', collect);
    await page.goto(pathToFileURL(join(directory, room, 'index.html')).href);
    page.off('response', collect);
    for (const role of ['SPECTRA', 'PYRA', 'FLUX']) {
      const view = page.locator('#' + role);
      assert.ok(await view.isVisible());
      const src = await view.evaluate(async el => { await el.decode(); return el.currentSrc; });
      const bytes = await loaded.get(src).body();
      assert.equal(createHash('sha256').update(bytes).digest('hex'), hashes[role], room + ' ' + role);
    }
    await page.locator('.sensors').screenshot({path: join(output, 'catalog-' + room + '.png')});
  }
});

async function phaseFixture(page, initial = []) {
  const original = await events(page);
  const match = original.find(event => event.kind === 'match');
  assert.ok(match);
  const runId = match.run_id;
  const world = presentationFixture();
  const journal = [{...match, world}, ...initial];
  let unavailable = false, through = Infinity;
  await page.route('**/api/events?after=*', route => {
    if (unavailable) return route.fulfill({json: {}});
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    const all = journal.slice(0, through).map((event, index) => ({...event,
      run_id: runId, seq: index + 1, tick: event.tick ?? world.tick}));
    const reset = after > all.length;
    return route.fulfill({json: {events: reset ? all : all.filter(event => event.seq > after),
      cursor: all.length, run_id: runId, has_more: false, reset}});
  });
  await page.clock.install();
  await page.reload();
  await page.locator('[data-robot="SPECTRA"] .robot-art:visible').waitFor();
  async function advance() {
    // Advancing the browser clock schedules a poll, but its response can still be in flight.
    const target = Math.min(journal.length, through);
    await page.clock.runFor(500);
    await page.locator('#journal-seq').filter({hasText: new RegExp('^' + target + '$')}).waitFor();
  }
  return {world, journal, advance, disconnect(value) { unavailable = value; }, limit(value) { through = value; }};
}

function addSpeechGroup(journal, window, phase, lines) {
  journal.push({kind: 'phase_open', window, phase},
    ...speechRoles.map(role => ({kind: 'dialogue', window, phase, role, text: lines[role]})),
    {kind: 'phase_closed', window, phase});
}

async function messageIdentity(locator) {
  return locator.evaluate(node => Object.fromEntries(
    ['viewerSession', 'sourceId', 'runId', 'seq', 'role', 'window', 'phase'].map(key => [key, node.dataset[key]])));
}

test('an overlapping later group cannot cut short the active short turn', {timeout: 45000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 390, height: 844});
  const {journal, advance} = await phaseFixture(page);
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 100));
  const first = Object.fromEntries(speechRoles.map(role => [role, 'First ' + role]));
  const second = Object.fromEntries(speechRoles.map(role => [role, 'Second ' + role]));
  addSpeechGroup(journal, 1, 'broadcast', first);
  await advance();
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), first.SPECTRA);
  addSpeechGroup(journal, 2, 'broadcast', second);
  await advance();
  assert.equal(await page.locator('#transcript article').count(), 6);
  await page.clock.runFor(1000);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), first.SPECTRA,
    'A later group does not interrupt the selected short hold');
  await page.clock.runFor(700);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), second.FLUX);
  assert.equal(await page.locator('#caption-history .caption-history-entry').count(), 5);
});

test('held reader keeps the actual current line while later public groups arrive', {timeout: 45000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 390, height: 844});
  const {journal, advance} = await phaseFixture(page);
  const first = {SPECTRA: 'First.', PYRA: 'Held line.\n\n' + 'Long paragraph. '.repeat(80), FLUX: 'Third.'};
  const second = Object.fromEntries(speechRoles.map(role => [role, 'Window two ' + role]));
  const third = Object.fromEntries(speechRoles.map(role => [role, 'Window three ' + role]));
  addSpeechGroup(journal, 1, 'broadcast', first);
  await advance();
  await page.clock.runFor(2100);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), first.PYRA);
  await page.getByRole('button', {name: 'Pause captions'}).click();
  const opener = page.getByRole('button', {name: 'Read current speech'});
  await opener.click();
  const dialog = page.getByRole('dialog', {name: 'Public speech'});
  const complete = dialog.getByRole('region', {name: 'Complete message'});
  assert.equal(await complete.textContent(), first.PYRA);
  const held = await messageIdentity(complete);
  assert.deepEqual({...held, viewerSession: Boolean(held.viewerSession), sourceId: Boolean(held.sourceId), runId: Boolean(held.runId)},
    {viewerSession: true, sourceId: true, runId: true, seq: '4', role: 'PYRA', window: '1', phase: 'broadcast'});
  await complete.evaluate(node => { node.scrollTop = 60; });
  const scroll = await complete.evaluate(node => node.scrollTop);
  assert.ok(scroll > 0);
  addSpeechGroup(journal, 2, 'broadcast', second);
  await advance();
  addSpeechGroup(journal, 3, 'broadcast', third);
  await advance();
  assert.equal(await page.locator('#transcript article').count(), 9, 'A caption hold does not block public events');
  assert.equal(await complete.textContent(), first.PYRA);
  assert.deepEqual(await messageIdentity(complete), held);
  assert.equal(await complete.evaluate(node => node.scrollTop), scroll, 'New arrivals do not move the selected reader');
  await dialog.getByRole('button', {name: 'Jump to latest'}).click();
  assert.equal(await complete.textContent(), third.FLUX);
  const latest = await messageIdentity(complete);
  assert.deepEqual({...latest, viewerSession: Boolean(latest.viewerSession), sourceId: Boolean(latest.sourceId), runId: Boolean(latest.runId)},
    {viewerSession: true, sourceId: true, runId: true, seq: '15', role: 'FLUX', window: '3', phase: 'broadcast'});
  assert.equal(latest.sourceId, held.sourceId);
  await dialog.getByRole('button', {name: 'Return to conversation'}).click();
  assert.ok(await opener.evaluate(node => node === document.activeElement));
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), first.PYRA);
  await page.getByRole('button', {name: 'Resume captions'}).click();
  await page.clock.runFor(1000);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), third.FLUX);
});

test('three-window catch-up preserves ordered selectable history and the active identity', {timeout: 45000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 390, height: 844});
  const {journal, advance} = await phaseFixture(page);
  await page.locator('#speech-size').selectOption('largest');
  const groups = [1, 2, 3].map(window => Object.fromEntries(speechRoles.map(role =>
    [role, 'Window ' + window + ' ' + role + ' ' + (window === 1 && role === 'SPECTRA' ? 'X'.repeat(400) : 'details '.repeat(18))])));
  addSpeechGroup(journal, 1, 'broadcast', groups[0]);
  await advance();
  await page.clock.runFor(500);
  addSpeechGroup(journal, 2, 'broadcast', groups[1]);
  await advance();
  const history = page.locator('#caption-history .caption-history-list');
  await history.waitFor({state: 'visible'});
  const firstButton = history.locator('.caption-history-entry').first();
  await firstButton.focus();
  await history.evaluate(node => { node.scrollTop = 40; });
  const beforeScroll = await history.evaluate(node => node.scrollTop);
  assert.ok(beforeScroll > 0, 'Exercise a scrolled catch-up history');
  await page.clock.runFor(500);
  addSpeechGroup(journal, 3, 'broadcast', groups[2]);
  await advance();
  await page.clock.runFor(500);
  assert.equal(await history.evaluate(node => node.scrollTop), beforeScroll, 'New groups preserve history scroll');
  assert.ok(await firstButton.evaluate(node => node === document.activeElement), 'New groups preserve history focus');
  const rows = page.locator('#transcript article');
  assert.equal(await rows.count(), 9);
  const identities = await rows.evaluateAll(nodes => nodes.map(node => ({
    seq: node.dataset.seq, role: node.dataset.role, window: node.dataset.window,
    phase: node.dataset.phase, sourceId: node.dataset.sourceId, text: node.querySelector('p').textContent,
  })));
  const entries = history.locator('.caption-history-entry');
  assert.equal(await entries.count(), 8);
  const entryLayout = await entries.evaluateAll(nodes => nodes.map(node => {
    const text = node.querySelector('span');
    const style = getComputedStyle(node);
    return {seq: node.dataset.seq, visible: style.display !== 'none' && style.visibility !== 'hidden' &&
      node.getClientRects().length > 0 && text.getClientRects().length > 0,
    clipped: text.scrollWidth > text.clientWidth + 1};
  }));
  assert.deepEqual(entryLayout.map(row => row.seq), identities.slice(0, -1).map(row => row.seq));
  assert.equal(new Set(entryLayout.map(row => row.seq)).size, 8, 'History contains each earlier line once');
  assert.ok(entryLayout.every(row => row.visible && !row.clipped), 'Every history entry has rendered, uncut text');
  const active = page.locator('.bubble.speaking .bubble-message');
  assert.ok(await active.isVisible());
  assert.equal(await active.textContent(), groups[2].FLUX);
  assert.equal(await active.getAttribute('data-seq'), identities.at(-1).seq);
  assert.equal(await page.locator('#transcript article[data-speaking="true"]').getAttribute('data-seq'), identities.at(-1).seq);
  assert.equal(await page.locator('.role-card[data-speaking="true"] .role-name').textContent(), 'FLUX');
  for (let i = 0; i < identities.length - 1; i++) {
    await entries.nth(i).click();
    const dialog = page.getByRole('dialog', {name: 'Public speech'});
    const complete = dialog.getByRole('region', {name: 'Complete message'});
    assert.equal(await complete.textContent(), identities[i].text);
    const selected = await messageIdentity(complete);
    for (const key of ['seq', 'role', 'window', 'phase', 'sourceId']) assert.equal(selected[key], identities[i][key]);
    await dialog.getByRole('button', {name: 'Return to conversation'}).click();
  }
  await page.getByRole('button', {name: 'Read current speech'}).click();
  const complete = page.getByRole('region', {name: 'Complete message'});
  assert.equal(await complete.textContent(), groups[2].FLUX);
  assert.equal((await messageIdentity(complete)).seq, identities.at(-1).seq);
});

test('reconnect retains held source identity and does not duplicate public lines', {timeout: 45000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 390, height: 844});
  const fixture = await phaseFixture(page);
  const first = Object.fromEntries(speechRoles.map(role => [role, 'First ' + role]));
  const second = Object.fromEntries(speechRoles.map(role => [role, 'After reconnect ' + role]));
  addSpeechGroup(fixture.journal, 1, 'broadcast', first);
  await fixture.advance();
  await page.getByRole('button', {name: 'Pause captions'}).click();
  const before = await messageIdentity(page.locator('#read-speech'));
  assert.equal(before.role, 'SPECTRA');
  fixture.disconnect(true);
  await page.clock.runFor(600);
  await page.locator('#connection').filter({hasText: 'Reconnecting'}).waitFor();
  addSpeechGroup(fixture.journal, 2, 'negotiate', second);
  fixture.disconnect(false);
  await fixture.advance();
  assert.equal(await page.locator('#transcript article').count(), 6);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), first.SPECTRA);
  assert.deepEqual(await messageIdentity(page.locator('#read-speech')), before);
  await page.locator('#read-speech').click();
  const dialog = page.getByRole('dialog', {name: 'Public speech'});
  const complete = dialog.getByRole('region', {name: 'Complete message'});
  assert.deepEqual(await messageIdentity(complete), before);
  await dialog.getByRole('button', {name: 'Jump to latest'}).click();
  assert.equal(await complete.textContent(), second.FLUX);
  const latest = await messageIdentity(complete);
  assert.equal(latest.sourceId, before.sourceId);
  assert.equal(latest.role, 'FLUX');
  assert.equal(latest.window, '2');
  assert.equal(latest.phase, 'negotiate');
  await dialog.getByRole('button', {name: 'Return to conversation'}).click();
  fixture.limit(1);
  await page.clock.runFor(600);
  fixture.limit(Infinity);
  await page.clock.runFor(1000);
  assert.equal(await page.locator('#transcript article').count(), 6);
  assert.equal(await page.locator('#transcript article[data-seq="' + latest.seq + '"]').count(), 1);
});

test('blocked storage keeps old attachment groups silent on same-run rewind', {timeout: 45000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 390, height: 844});
  const initial = [];
  for (const window of [1, 2, 3]) {
    addSpeechGroup(initial, window, 'broadcast', Object.fromEntries(speechRoles.map(role => [role, 'W' + window + ' ' + role])));
  }
  await page.route('**/api/status', async route => {
    const response = await route.fetch();
    const body = await response.json();
    return route.fulfill({response, json: {...body, status: 'running'}});
  });
  await page.addInitScript(() => {
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem;
    Storage.prototype.getItem = function(key) { if (key.startsWith('parallax-')) throw Error('disabled'); return get.call(this, key); };
    Storage.prototype.setItem = function(key, value) { if (key.startsWith('parallax-')) throw Error('disabled'); return set.call(this, key, value); };
    window.attachmentTurns = [];
    addEventListener('DOMContentLoaded', () => {
      let previous = '';
      new MutationObserver(() => {
        const line = document.querySelector('.bubble.speaking .bubble-message');
        const seq = line?.dataset.seq || '';
        if (seq && seq !== previous) window.attachmentTurns.push(Number(seq));
        previous = seq;
      }).observe(document.querySelector('#bubbles'), {childList: true, subtree: true, attributes: true});
    });
  });
  const fixture = await phaseFixture(page, initial);
  assert.equal(await page.locator('#transcript article').count(), 9);
  await page.clock.runFor(7000);
  const firstTurns = await page.evaluate(() => window.attachmentTurns);
  assert.deepEqual(firstTurns, [13, 14, 15], 'Only the latest attached group is presented');
  fixture.limit(1);
  await page.clock.runFor(600);
  await page.locator('#journal-seq').filter({hasText: /^1$/}).waitFor();
  fixture.limit(Infinity);
  await page.clock.runFor(7000);
  assert.equal(await page.locator('#transcript article').count(), 9);
  assert.deepEqual(await page.evaluate(() => window.attachmentTurns), firstTurns, 'Rewind does not resurrect older groups');
});

test('docking during a jump keeps an on-screen caption visible without pulling a transcript reader back', {timeout:30000}, async t => {
  const page = await pageFor(t, await server(t,'reactive'), {width:1280,height:720});
  const {journal,advance} = await phaseFixture(page);
  const world = speechWorld([256,640,1024]);
  journal.push({kind:'state',world});
  const text = Object.fromEntries(speechRoles.map(role=>[role,'Hold at the edge.']));
  addSpeechGroup(journal,1,'broadcast',text);
  await advance();
  await page.locator('#speech-pause').click();
  const stage = page.locator('#stage-viewport');
  assert.equal(await stage.getAttribute('data-speech-docked'),null);
  await stage.evaluate(el => el.scrollIntoView({block:'start'}));
  assert.ok(Math.abs((await stage.boundingBox()).y) < 1);
  const airborne = structuredClone(world);
  airborne.tick++;
  Object.assign(airborne.robots.PYRA,{pose:'ascent',grounded:false,y:64,vy:8});
  journal.push({kind:'state',world:airborne,tick:airborne.tick});
  await advance();
  const bubble = page.locator('#stage-viewport[data-speech-docked] .bubble.speaking');
  assert.ok((await bubble.boundingBox()).y >= 0,'Newly docked text must stay on screen');
  await page.locator('#transcript').evaluate(el=>el.scrollIntoView({block:'start'}));
  const previous = await page.evaluate(()=>scrollY);
  journal.push({kind:'state',world:{...airborne,tick:3},tick:3});
  await advance();
  assert.equal(await page.evaluate(()=>scrollY),previous);
});

test('a failed first recording render preserves the live reader and manual draft', {timeout:45000}, async t => {
  const page = await pageFor(t, await server(t,'manual'), {width:1280,height:850});
  const {journal,advance} = await phaseFixture(page);
  addSpeechGroup(journal,1,'broadcast',Object.fromEntries(speechRoles.map(role=>[role,'Live '+role])));
  await advance();
  await page.locator('#speech-pause').click();
  await page.locator('.recording-picker summary').click();
  await page.locator('#read-speech').click();
  const selected = await messageIdentity(page.locator('#speech-reader-text'));
  await page.evaluate(() => {
    const input = document.querySelector('#editors input[data-ticks]');
    input.value = '47';
    const original = Element.prototype.append;
    Element.prototype.append = function(...nodes) {
      if (this.id === 'transcript') {
        Element.prototype.append = original;
        throw Error('Injected initial rendering failure');
      }
      return original.apply(this,nodes);
    };
  });
  const buffer = Buffer.from([{kind:'dialogue',phase:'broadcast',role:'PYRA',text:'Replacement'},
    {kind:'match',mode:'reactive'}].map((r,i)=>JSON.stringify({...r,window:1,seq:i+1,tick:0,run_id:'other'})).join('\n'));
  await page.locator('#replay-file').setInputFiles({name:'replacement.jsonl',mimeType:'application/x-ndjson',buffer});
  await page.waitForFunction(()=>document.querySelector('#replay-feedback').textContent.includes('previous viewer'));
  await advance();
  assert.deepEqual(await messageIdentity(page.locator('#speech-reader-text')),selected);
  assert.equal(await page.locator('#editors input[data-ticks]').first().inputValue(),'47');
  assert.equal(await page.locator('#transcript article').count(),3);
  assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(),'Live SPECTRA');
});

test('a live render failure retains the selected reader and pending captions on recovery', {timeout: 45000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 390, height: 844});
  const {journal, advance} = await phaseFixture(page);
  const first = Object.fromEntries(speechRoles.map(role => [role, 'First ' + role]));
  const second = Object.fromEntries(speechRoles.map(role => [role, 'Second ' + role]));
  addSpeechGroup(journal, 1, 'broadcast', first);
  await advance();
  await page.getByRole('button', {name: 'Pause captions'}).click();
  await page.getByRole('button', {name: 'Read current speech'}).click();
  const dialog = page.getByRole('dialog', {name: 'Public speech'});
  const complete = dialog.getByRole('region', {name: 'Complete message'});
  const selected = await messageIdentity(complete);
  await page.evaluate(() => {
    window.renderFailureInjected = false;
    const append = Element.prototype.append;
    Element.prototype.append = function(...nodes) {
      if (this.id === 'transcript') {
        Element.prototype.append = append;
        window.renderFailureInjected = true;
        throw Error('Injected live rendering failure');
      }
      return append.apply(this, nodes);
    };
  });
  addSpeechGroup(journal, 2, 'broadcast', second);
  await page.clock.runFor(600);
  assert.equal(await page.evaluate(() => window.renderFailureInjected), true);
  await page.clock.runFor(1500);
  await page.locator('#journal-seq').filter({hasText: new RegExp('^' + journal.length + '$')}).waitFor();
  assert.equal(await page.locator('#transcript article').count(), 6);
  assert.ok(await dialog.isVisible());
  assert.equal(await complete.textContent(), first.SPECTRA);
  assert.deepEqual(await messageIdentity(complete), selected);
  await dialog.getByRole('button', {name: 'Return to conversation'}).click();
  for (const text of [first.PYRA, first.FLUX, second.SPECTRA]) {
    await page.getByRole('button', {name: 'Next caption'}).click();
    assert.equal(await page.locator('.bubble.speaking .bubble-message').textContent(), text);
  }
});

test('recording replacement gives a fresh source while failure and seek retain it', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 390, height: 844});
  await page.clock.install();
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles(recording.file);
  await page.locator('#replay-controls:visible').waitFor();
  const index = recording.rows.findIndex(row => row.kind === 'dialogue');
  const first = recording.rows[index];
  assert.ok(first);
  const seek = async position => {
    await page.locator('#replay-position').fill(String(position));
    await page.locator('#replay-position').dispatchEvent('input');
  };
  await seek(index + 1);
  assert.equal(await page.locator('.bubble.speaking').count(), 0, 'Seek rebuilds silently');
  await page.getByRole('button', {name: 'Read latest'}).click();
  const dialog = page.getByRole('dialog', {name: 'Public speech'});
  const complete = dialog.getByRole('region', {name: 'Complete message'});
  assert.equal(await complete.textContent(), first.text);
  const original = await messageIdentity(complete);
  assert.equal(original.seq, String(first.seq));
  assert.equal(original.role, first.role);
  assert.equal(original.window, String(first.window));
  assert.equal(original.phase, first.phase);
  await page.locator('#replay-file').setInputFiles({name: 'invalid.jsonl', mimeType: 'application/x-ndjson',
    buffer: Buffer.from('{"kind":"role_observation","data":{"hud":"PRIVATE"}}')});
  await page.locator('#replay-feedback').filter({hasText: /ordered public events/}).waitFor();
  assert.ok(await dialog.isVisible());
  assert.deepEqual(await messageIdentity(complete), original, 'Failed replacement preserves the reader');
  assert.doesNotMatch(await page.locator('body').textContent(), /PRIVATE/);
  await page.locator('#replay-file').setInputFiles(recording.file);
  await page.locator('#replay-feedback').filter({hasText: /Loaded public events/}).waitFor();
  assert.equal(await dialog.isVisible(), false, 'Successful replacement clears the old selection');
  await seek(index + 1);
  const row = page.locator('#transcript article').first();
  const replacement = await messageIdentity(row);
  assert.notEqual(replacement.sourceId, original.sourceId);
  for (const key of ['viewerSession', 'runId', 'seq', 'role', 'window', 'phase']) assert.equal(replacement[key], original[key]);
  await seek(index + 2);
  await seek(index + 1);
  assert.deepEqual(await messageIdentity(page.locator('#transcript article').first()), replacement,
    'Seeking retains the recording instance');
  assert.equal(await page.locator('.bubble.speaking').count(), 0);
});

test('inference presentation follows public readiness, stays active, and does not repeat speech after reconnect',
  {timeout: 45000}, async t => {
    const origin = await server(t, 'reactive');
    const page = await pageFor(t, origin, {width: 1280, height: 850});
    const fixture = await phaseFixture(page);
    const {journal} = fixture;
    journal.push({kind: 'phase_open', window: 1, phase: 'broadcast'});
    await page.clock.runFor(300);
    await page.locator('#phase').filter({hasText: /^Broadcast$/}).waitFor();
    const indicators = page.locator('.thinking-indicator:visible');
    assert.equal(await indicators.count(), 3);
    await page.evaluate(() => {
      window.blinkCounts = {};
      for (const blink of document.querySelectorAll('.robot-blink')) {
        const role = blink.parentElement.dataset.robot;
        window.blinkCounts[role] = 0;
        new MutationObserver(() => { if (!blink.hidden) window.blinkCounts[role]++; })
          .observe(blink, {attributes: true, attributeFilter: ['hidden']});
      }
    });
    const before = await page.locator('#stage').getAttribute('data-tick');
    const frames = [], motions = [], lights = [];
    for (let second = 1; second <= 10; second++) {
      await page.clock.runFor(1000);
      frames.push(await page.locator('[data-robot="SPECTRA"] .robot-art').evaluate(node => node.style.backgroundPosition));
      motions.push(await page.locator('[data-robot="PYRA"] .robot-art').evaluate(node => node.style.transform));
      lights.push(await page.locator('.machine-light').first().evaluate(node => node.style.opacity));
      if (second === 3) journal.push({kind: 'ready', window: 1, phase: 'broadcast', role: 'SPECTRA',
        disposition: 'ready', notes: 'PRIVATE_SENTINEL_SHOULD_NOT_APPEAR'});
      if (second === 6) journal.push({kind: 'ready', window: 1, phase: 'broadcast', role: 'FLUX', disposition: 'fallback'});
      if (second === 8) journal.push({kind: 'ready', window: 2, phase: 'broadcast', role: 'PYRA', disposition: 'ready'});
    }
    assert.equal(await page.locator('#stage').getAttribute('data-tick'), before);
    assert.ok(new Set(frames).size > 1 && new Set(motions).size > 4 && new Set(lights).size > 4);
    assert.ok(Object.values(await page.evaluate(() => window.blinkCounts)).every(count => count > 0),
      'Each robot blinks during the ten-second wait');
    assert.equal(await indicators.count(), 1);
    assert.equal(await page.locator('[data-bubble="PYRA"] .thinking-indicator').isVisible(), true);
    assert.equal(await page.locator('[data-robot="PYRA"]').getAttribute('data-thinking'), 'true');
    assert.equal(await page.locator('#transcript article').count(), 0);
    assert.doesNotMatch(await page.locator('body').textContent(), /PRIVATE_SENTINEL/);
    await page.locator('#stage-viewport').screenshot({path: join(output, 'phase-2d-inference.png')});

    journal.push({kind: 'ready', window: 1, phase: 'broadcast', role: 'PYRA', disposition: 'ready'},
      {kind: 'dialogue', window: 1, phase: 'broadcast', role: 'SPECTRA', text: 'The bridge is ahead.'},
      {kind: 'phase_closed', window: 1, phase: 'broadcast'});
    await page.clock.runFor(300);
    await page.locator('.bubble.speaking').waitFor();
    assert.equal(await indicators.count(), 0);
    assert.equal(await page.locator('[data-robot="PYRA"]').getAttribute('data-attention'), 'speaker');
    assert.equal(await page.locator('[data-robot="PYRA"]').getAttribute('data-gaze'), 'left');
    await page.locator('#stage-viewport').screenshot({path: join(output, 'phase-2d-speech.png')});
    await page.locator('#stage-camera').selectOption('PYRA');
    await page.locator('#stage-viewport[data-speech-docked]').waitFor();
    journal.push({kind: 'phase_open', window: 2, phase: 'commit'});
    await page.clock.runFor(300);
    assert.equal(await page.locator('[data-robot="PYRA"] .thought-badge').isVisible(), true,
      'Readiness remains visible when current speech is docked');
    await page.clock.runFor(3000);
    assert.equal(await page.locator('.bubble.speaking').count(), 0);

    fixture.disconnect(true);
    await page.clock.runFor(500);
    await page.locator('#connection').filter({hasText: /^Reconnecting$/}).waitFor();
    fixture.disconnect(false);
    await page.clock.runFor(2000);
    await page.locator('#connection').filter({hasText: /^Connected$/}).waitFor();
    assert.equal(await page.locator('#transcript article').count(), 1);
    assert.equal(await page.locator('.bubble.speaking').count(), 0);

    fixture.limit(journal.length - 1);
    await page.clock.runFor(2000);
    assert.equal(await page.locator('#transcript article').count(), 1);
    assert.equal(await page.locator('.bubble.speaking').count(), 0, 'A cursor rebuild does not repeat delivered speech');
    fixture.limit(Infinity);
    await page.reload();
    await page.locator('#transcript article').waitFor();
    assert.equal(await page.locator('.bubble.speaking').count(), 0, 'Refreshing the same tab does not repeat delivered speech');
  });

test('reduced motion keeps the readiness content while decorative motion stops', {timeout: 45000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 390, height: 844}, 'reduce');
  const {journal} = await phaseFixture(page);
  journal.push({kind: 'phase_open', window: 1, phase: 'commit'});
  await page.clock.runFor(300);
  await page.locator('[data-ready="PYRA"]').filter({hasText: /Pending/}).waitFor();
  assert.equal(await page.locator('[data-bubble="PYRA"] .thinking-indicator').isVisible(), true);
  assert.match(await page.locator('#stage-readiness').textContent(), /PYRA: thinking/);
  const before = await page.locator('[data-robot="PYRA"] .robot-art').evaluate(node => [node.style.transform, node.style.backgroundPosition]);
  await page.clock.runFor(5000);
  const after = await page.locator('[data-robot="PYRA"] .robot-art').evaluate(node => [node.style.transform, node.style.backgroundPosition]);
  assert.deepEqual(after, before);
  assert.equal(await page.locator('.ambient-mote:visible').count(), 0);
  assert.equal(await page.locator('.robot-blink:visible, .robot-detail:visible').count(), 0);
  journal.push({kind: 'ready', window: 1, phase: 'commit', role: 'PYRA', disposition: 'fallback'});
  await page.clock.runFor(300);
  await page.locator('[data-ready="PYRA"]').filter({hasText: /Fallback/}).waitFor();
  assert.equal(await page.locator('[data-bubble="PYRA"] .thinking-indicator').isVisible(), false);
  assert.match(await page.locator('#stage-readiness').textContent(), /PYRA: fallback/);
  await page.locator('#stage-viewport').screenshot({path: join(output, 'phase-2d-reduced-mobile.png')});
});

test('offline delayed callout keeps the room animated for a real ten-second phase', {timeout: 45000}, async t => {
  const origin = await server(t, 'two-route', '--viable-route', 'right', '--first-callout-delay', '10', '--phase-timeout', '20');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.locator('#start:enabled').click();
  await page.locator('[data-ready="SPECTRA"][data-state="ready"]').waitFor();
  await page.locator('[data-ready="PYRA"][data-state="ready"]').waitFor();
  assert.equal(await page.locator('[data-ready="FLUX"]').getAttribute('data-state'), 'pending');
  assert.equal(await page.locator('[data-robot="FLUX"] .thought-badge').isVisible(), true);
  const tick = await page.locator('#stage').getAttribute('data-tick');
  const before = await page.locator('[data-robot="FLUX"] .robot-art').evaluate(node => node.style.transform);
  await page.waitForTimeout(2000);
  assert.notEqual(await page.locator('[data-robot="FLUX"] .robot-art').evaluate(node => node.style.transform), before);
  assert.equal(await page.locator('#stage').getAttribute('data-tick'), tick);
  assert.equal(await page.locator('#transcript article').count(), 0);
  await page.locator('#stage-viewport').screenshot({path: join(output, 'phase-2d-live-offline-delay.png')});
  await page.locator('#transcript article').first().waitFor({timeout: 15000});
  const rows = await events(page);
  const late = rows.find(event => event.kind === 'ready' && event.window === 1 && event.phase === 'broadcast' && event.role === 'FLUX');
  assert.ok(late.elapsed_seconds >= 10, 'The offline controller really waited ten seconds');
});

test('public recording playback uses recorded waits, supports pause and seek, and keeps earlier speech silent',
  {timeout: 45000}, async t => {
    const origin = await server(t, 'reactive');
    const page = await pageFor(t, origin, {width: 1280, height: 850});
    const match = (await events(page)).find(event => event.kind === 'match');
    const rows = [
      {...match, world: presentationFixture(), wall_seconds: 0},
      {kind: 'phase_open', phase: 'broadcast', wall_seconds: 0},
      {kind: 'ready', phase: 'broadcast', role: 'SPECTRA', disposition: 'ready', wall_seconds: 1},
      {kind: 'ready', phase: 'broadcast', role: 'FLUX', disposition: 'ready', wall_seconds: 2},
      {kind: 'ready', phase: 'broadcast', role: 'PYRA', disposition: 'ready', wall_seconds: 10},
      {kind: 'dialogue', phase: 'broadcast', role: 'SPECTRA', text: 'Released after the barrier.', wall_seconds: 10},
      {kind: 'phase_closed', phase: 'broadcast', wall_seconds: 10},
      {kind: 'state', world: presentationFixture(), wall_seconds: 11},
    ].map((row, i) => ({...row, run_id: match.run_id, seq: i + 1, tick: 1, window: 1}));
    await page.clock.install();
    await page.locator('.recording-picker summary').click();
    await page.locator('#replay-file').setInputFiles({name: 'events.jsonl', mimeType: 'application/x-ndjson',
      buffer: Buffer.from(rows.map(row => JSON.stringify(row)).join('\n'))});
    await page.locator('#replay-controls:visible').waitFor();
    assert.equal(await page.locator('#start').isDisabled(), true);
    await page.getByRole('button', {name: 'Play recording'}).click();
    await page.clock.runFor(5000);
    assert.equal(await page.locator('[data-bubble="PYRA"] .thinking-indicator').isVisible(), true);
    assert.equal(await page.locator('#transcript article').count(), 0);
    await page.getByRole('button', {name: 'Pause recording'}).click();
    await page.clock.runFor(3000);
    assert.equal(await page.locator('#transcript article').count(), 0);
    await page.getByRole('button', {name: 'Play recording'}).click();
    await page.clock.runFor(4900);
    assert.equal(await page.locator('#transcript article').count(), 0);
    await page.clock.runFor(400);
    await page.locator('.bubble.speaking .bubble-message').filter({hasText: 'Released after the barrier.'}).waitFor();
    assert.equal(await page.locator('[data-bubble="PYRA"] .thinking-indicator').isVisible(), false);
    await page.locator('#replay-position').fill('2');
    await page.locator('#replay-position').dispatchEvent('input');
    assert.equal(await page.locator('[data-bubble="PYRA"] .thinking-indicator').isVisible(), true);
    assert.equal(await page.locator('#transcript article').count(), 0);
    await page.locator('#replay-position').fill('7');
    await page.locator('#replay-position').dispatchEvent('input');
    assert.equal(await page.locator('#transcript article').count(), 1);
    assert.equal(await page.locator('.bubble.speaking').count(), 0, 'Seeking does not play prior speech');
    await page.locator('#replay-file').setInputFiles({name: 'private.jsonl', mimeType: 'application/x-ndjson',
      buffer: Buffer.from('{"kind":"role_observation","data":{"hud":"secret"}}')});
    await page.locator('#replay-feedback').filter({hasText: /ordered public events/}).waitFor();
    assert.doesNotMatch(await page.locator('body').textContent(), /secret/);
  });

test('opening a recording ignores a failed live poll already in flight', {timeout: 45000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.locator('#connection').filter({hasText: /^Connected$/}).waitFor();
  const match = (await events(page)).find(event => event.kind === 'match');
  const pending = Promise.withResolvers(), release = Promise.withResolvers();
  await page.route('**/api/events?after=*', async route => {
    pending.resolve();
    await release.promise;
    await route.fulfill({json: {}});
  });
  try {
    await pending.promise;
    await page.locator('.recording-picker summary').click();
    await page.locator('#replay-file').setInputFiles({name: 'events.jsonl', mimeType: 'application/x-ndjson',
      buffer: Buffer.from(JSON.stringify({...match, world: presentationFixture()}) + '\n')});
    await page.locator('#replay-controls:visible').waitFor();
    release.resolve();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#connection').textContent(), 'Recording');
    assert.equal(await page.locator('#stage').getAttribute('data-tick'), '1');
  } finally {
    release.resolve();
  }
});

test('motion preference leaves complete offline simulation, collisions, and sampled player inputs identical',
  {timeout: 90000}, async t => {
    const directory = await mkdtemp(join(output, 'motion-comparison-'));
    const paths = ['animated', 'reduced', 'disconnected'].map(label => join(directory, label));
    const origins = await Promise.all(paths.map(path => server(t, 'reactive-audit', '--adaptive', '--discussion', 'every', '--out', path)));
    const pages = await Promise.all(origins.slice(0, 2).map((origin, index) =>
      pageFor(t, origin, {width: 1280, height: 850}, index ? 'reduce' : 'no-preference')));
    // The control run never opens the spectator, requests events or renders a frame.
    const control = origins[2];
    const status = async () => {
      const response = await fetch(control + 'api/status');
      assert.equal(response.status, 200);
      return response.json();
    };
    const {token, run_id} = await status();
    const started = await fetch(control + 'api/start', {method:'POST', body:JSON.stringify({run_id}),
      headers:{'X-Relay-Token':token, 'Content-Type':'application/json'}});
    assert.ok(started.ok, 'Offline control started');
    await started.json();
    await Promise.all(pages.map(page => page.locator('#start:enabled').click()));
    await Promise.all(pages.map(page => page.locator('#result:visible').filter({hasText: 'Checkpoint complete'}).waitFor({timeout: 60000})));
    const deadline = Date.now() + 15000;
    while ((await status()).status !== 'ended') {
      assert.ok(Date.now() < deadline, 'Offline control finished');
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    const lines = async (path, file) => (await readFile(join(path, file), 'utf8')).trim().split('\n').map(JSON.parse);
    const recordings = await Promise.all(paths.map(async path => {
      const simulation = (await lines(path, 'simulation.jsonl')).map(({run_id, ...record}) => record);
      const collisions = (await lines(path, 'events.jsonl')).filter(event => event.kind === 'consequence')
        .map(({run_id, seq, wall_seconds, ...event}) => event);
      const observations = (await lines(path, 'private.jsonl')).filter(record => record.kind === 'role_observation')
        .map(({tick, window, data}) => ({tick, window, data}));
      const journal = await lines(path, 'events.jsonl');
      const result = journal.find(event => event.kind === 'result');
      assert.ok(result && result.world && Object.keys(result.world.robots).length === 3, 'Final public world exists');
      const requests = (await lines(path, 'request_hashes.jsonl')).sort((a, b) =>
        `${a.window}/${a.phase}/${a.role}`.localeCompare(`${b.window}/${b.phase}/${b.role}`));
      const expected = journal.filter(event => event.kind === 'phase_open').flatMap(event =>
        ['SPECTRA', 'PYRA', 'FLUX'].map(role => `${event.window}/${event.phase}/${role}`)).sort();
      assert.ok(expected.length > 0);
      assert.deepEqual(requests.map(r => `${r.window}/${r.phase}/${r.role}`).sort(), expected);
      const privateNotes = (await lines(path, 'private.jsonl')).filter(record => record.kind === 'private_notes')
        .map(({tick, window, data}) => ({tick, window, data}));
      const dialogue = journal.filter(event => event.kind === 'dialogue')
        .map(({run_id, seq, wall_seconds, ...event}) => event);
      const decisions = journal.filter(event => event.kind === 'window_started')
        .map(({run_id, seq, wall_seconds, ...event}) => event);
      return {simulation, collisions, observations, requests, privateNotes, dialogue, decisions,
        result: {completed: result.completed, stop_reason: result.stop_reason, tick: result.tick, world: result.world}};
    }));
    assert.ok(recordings[0].collisions.length > 0 && recordings[0].observations.length > 0);
    assert.ok(recordings[0].privateNotes.length > 0 && recordings[0].dialogue.length > 0);
    assert.ok(recordings[0].requests.some(request => request.phase === 'commit' && request.has_public_votes),
      'The compared inputs include released public vote context');
    assert.ok(recordings[0].collisions.some(event => event.event_kind === 'landing'));
    assert.ok(recordings[0].decisions.length);
    for (const field of ['simulation', 'collisions', 'observations', 'requests', 'privateNotes', 'dialogue', 'decisions', 'result']) {
      for (const other of recordings.slice(1)) {
        assert.ok(JSON.stringify(recordings[0][field]) === JSON.stringify(other[field]),
          `${field} differs across animated, reduced-motion and disconnected runs`);
      }
    }
    const recorded = await lines(paths[0], 'events.jsonl');
    const readyIndex = recorded.findIndex(event => event.kind === 'ready' && event.phase === 'broadcast');
    const checkpointIndex = recorded.findIndex(event => event.kind === 'checkpoint');
    assert.ok(readyIndex > 0 && checkpointIndex > readyIndex);
    const replay = pages[0];
    await replay.locator('.recording-picker summary').click();
    await replay.locator('#replay-file').setInputFiles(join(paths[0], 'events.jsonl'));
    await replay.locator('#replay-controls:visible').waitFor();
    await replay.locator('#replay-position').fill(String(readyIndex + 1));
    await replay.locator('#replay-position').dispatchEvent('input');
    assert.equal(await replay.locator(`[data-ready="${recorded[readyIndex].role}"]`).getAttribute('data-state'), 'ready');
    assert.equal(await replay.locator('#transcript article').count(), 0);
    await replay.locator('#replay-position').fill(String(checkpointIndex + 1));
    await replay.locator('#replay-position').dispatchEvent('input');
    assert.equal(await replay.locator('#stage').getAttribute('data-tick'), String(recorded[checkpointIndex].tick));
    assert.equal(await replay.locator('.bubble.speaking').count(), 0);
  });

let remediationRecording;
async function advanceReplayClock(page, ms, label) {
  let timer;
  try {
    await Promise.race([page.clock.runFor(ms), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Virtual replay clock stalled during ' + label)), 15000);
    })]);
  } finally { clearTimeout(timer); }
}

async function genuinePublicRecording() {
  if (!remediationRecording) remediationRecording = (async () => {
    const retained = process.env.PARALLAX_TEST_PUBLIC_RECORDING;
    if (retained) return {file: retained, rows: (await readFile(retained, 'utf8')).trim().split('\n').map(JSON.parse)};
    const directory = await mkdtemp(join(output, 'remediation-recorded-'));
    const path = join(directory, 'match');
    runPython(['-m', 'parallax_relay.realtime', '--offline', 'reactive', '--adaptive', '--out', path]);
    const file = join(path, 'events.jsonl');
    return {file, rows: (await readFile(file, 'utf8')).trim().split('\n').map(JSON.parse)};
  })();
  return remediationRecording;
}

test('F1 pausing a real recording holds the current conversation', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.clock.install();
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles(recording.file);
  await page.locator('#replay-controls:visible').waitFor();
  await page.getByRole('button', {name: 'Play recording'}).click();
  const dialogue = recording.rows.find(row => row.kind === 'dialogue');
  assert.ok(dialogue && Number.isFinite(dialogue.wall_seconds));
  await advanceReplayClock(page, Math.ceil(dialogue.wall_seconds * 1000 + 250), 'first released dialogue');
  await page.locator('.bubble.speaking').waitFor();
  await advanceReplayClock(page, 300, 'pre-pause reading');
  await page.getByRole('button', {name: 'Pause recording'}).click();
  const sample = () => page.evaluate(() => ({position: document.querySelector('#replay-label').textContent,
    speaker: document.querySelector('.bubble.speaking')?.dataset.bubble,
    text: document.querySelector('.bubble.speaking .bubble-message')?.textContent,
    seq: document.querySelector('.bubble.speaking .bubble-message')?.dataset.seq,
    scroll: document.querySelector('.bubble.speaking .bubble-message')?.scrollTop}));
  const before = await sample();
  await advanceReplayClock(page, 9000, 'paused recording');
  const after = await sample();
  assert.deepEqual(after, before, 'Pausing must hold the active released line and its reading position');
  await page.evaluate(() => {
    window.postPauseTurns = [];
    let previous = document.querySelector('.bubble.speaking .bubble-message')?.dataset.seq || '';
    new MutationObserver(() => {
      const seq = document.querySelector('.bubble.speaking .bubble-message')?.dataset.seq || '';
      if (seq && seq !== previous) window.postPauseTurns.push(Number(seq));
      previous = seq;
    }).observe(document.querySelector('#bubbles'), {childList: true, subtree: true, attributes: true});
  });
  await page.getByRole('button', {name: 'Play recording'}).click();
  await advanceReplayClock(page, 500, 'resumed reading');
  assert.equal((await sample()).seq, before.seq, 'The remaining reading time survives the pause');
  await advanceReplayClock(page, 10000, 'next released line');
  assert.ok((await page.evaluate(() => window.postPauseTurns)).some(seq => seq > Number(before.seq)),
    'A later queued message is presented after resuming');
});

test('F3 a cursor rebuild does not redeliver an accessibility announcement', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const dialogue = recording.rows.filter(row => row.window === 1 && row.phase === 'broadcast' && row.kind === 'dialogue');
  assert.equal(dialogue.length, 3);
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const info = await page.evaluate(async () => (await (await fetch('/api/status')).json()));
  const rows = recording.rows.map(row => ({...row, run_id: info.run_id}));
  let through = dialogue[0].seq - 1;
  await page.route('**/api/events?after=*', route => {
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    const reset = after > through;
    return route.fulfill({json: {run_id: info.run_id, cursor: through, reset, has_more: false,
      events: rows.filter(row => row.seq <= through && (reset || row.seq > after))}});
  });
  await page.addInitScript(() => {
    addEventListener('DOMContentLoaded', () => {
      const target = document.querySelector('#announcements');
      new MutationObserver(() => {
        if (!target.textContent) return;
        const previous = JSON.parse(sessionStorage.getItem('test-announcements') || '[]');
        previous.push(target.textContent);
        sessionStorage.setItem('test-announcements', JSON.stringify(previous));
      }).observe(target, {childList: true, characterData: true, subtree: true});
    });
  });
  await page.clock.install();
  await page.reload();
  await page.locator('#journal-seq').filter({hasText: String(through)}).waitFor();
  through = dialogue.at(-1).seq;
  await page.clock.runFor(500);
  await page.waitForFunction(() => document.querySelector('#announcements').textContent.length > 0);
  const before = await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-announcements') || '[]').length);
  assert.equal(before, 1);
  await page.reload();
  await page.locator('#transcript article').last().waitFor();
  through = dialogue[0].seq - 1;
  await page.clock.runFor(500);
  await page.locator('#journal-seq').filter({hasText: String(through)}).waitFor();
  through = dialogue.at(-1).seq;
  await page.clock.runFor(500);
  await page.locator('#transcript article').last().waitFor();
  const after = await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-announcements') || '[]').length);
  assert.equal(after, before, 'A rebuilt public conversation must not be announced twice');
  const next = rows.filter(row => row.window === 2 && row.phase === 'broadcast' && row.kind === 'dialogue');
  assert.equal(next.length, 3);
  through = next.at(-1).seq;
  await page.clock.runFor(1000);
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-announcements') || '[]').length), before + 1,
    'A new conversation is announced once after recovery');
});

test('F5 readiness after phase closure cannot overwrite the final role status', {timeout: 45000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const {journal, advance} = await phaseFixture(page);
  journal.push({kind: 'phase_open', window: 1, phase: 'broadcast'},
    {kind: 'ready', window: 1, phase: 'broadcast', role: 'SPECTRA', disposition: 'ready'},
    {kind: 'phase_closed', window: 1, phase: 'broadcast'});
  await advance();
  assert.equal(await page.locator('[data-ready="SPECTRA"]').getAttribute('data-state'), 'ready');
  journal.push({kind: 'ready', window: 1, phase: 'broadcast', role: 'SPECTRA', disposition: 'fallback'});
  await advance();
  assert.equal(await page.locator('[data-ready="SPECTRA"]').getAttribute('data-state'), 'ready');
  journal.push({kind: 'phase_open', window: 2, phase: 'broadcast'},
    {kind: 'dialogue', window: 2, phase: 'broadcast', role: 'SPECTRA', text: 'New conversation.'},
    {kind: 'ready', window: 2, phase: 'broadcast', role: 'PYRA', disposition: 'ready'},
    {kind: 'ready', window: 2, phase: 'broadcast', role: 'PYRA', disposition: 'fallback'},
    {kind: 'ready', window: 1, phase: 'broadcast', role: 'FLUX', disposition: 'ready'},
    {kind: 'phase_closed', window: 1, phase: 'broadcast'});
  await advance();
  assert.equal(await page.locator('[data-ready="PYRA"]').getAttribute('data-state'), 'ready');
  assert.equal(await page.locator('[data-ready="FLUX"]').getAttribute('data-state'), 'pending');
  assert.match(await page.locator('#stage-readiness').textContent(), /FLUX: thinking/);
  assert.doesNotMatch(await page.locator('#announcements').textContent(), /New conversation/);
  journal.push({kind: 'ready', window: 2, phase: 'broadcast', role: 'FLUX', disposition: 'fallback'},
    {kind: 'phase_closed', window: 2, phase: 'broadcast'});
  await advance();
  assert.equal(await page.locator('[data-ready="FLUX"]').getAttribute('data-state'), 'fallback');
  assert.match(await page.locator('#stage-readiness').textContent(), /No team replies pending/);
});

test('F6 seeking a completed real recording to zero clears the room', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.clock.install();
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles(recording.file);
  await page.locator('#replay-controls:visible').waitFor();
  await page.getByRole('button', {name: 'Play recording'}).click();
  await page.clock.fastForward(120000);
  await page.locator('#result:visible').waitFor();
  await page.locator('#replay-position').fill('0');
  await page.locator('#replay-position').dispatchEvent('input');
  assert.doesNotMatch(await page.locator('#match-activity').textContent(), /Match ended/);
  assert.equal(await page.locator('.machine-light:visible').count(), 0);
  assert.equal(await page.locator('[data-robot] .robot-art:visible').count(), 0);
  assert.equal(await page.locator('#scenery').isVisible(), false);
  assert.equal(await page.locator('#scene-heading').textContent(), 'Waiting for a room');
  assert.equal(await page.locator('#match-activity').textContent(), 'Before recording');
  await page.locator('#replay-position').fill('1');
  await page.locator('#replay-position').dispatchEvent('input');
  assert.match(await page.locator('#scene-heading').textContent(), /Raised Span/);
  assert.equal(await page.locator('#result').isVisible(), false);
  assert.equal(await page.locator('#transcript article').count(), 0);
});

test('F8 pending cues avoid neighboring sprites and labels at actual narrow-room positions', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 360, height: 850});
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles(recording.file);
  await page.locator('#replay-controls:visible').waitFor();
  const open = recording.rows.findIndex(row => row.kind === 'phase_open');
  assert.ok(open > 0);
  await page.locator('#replay-position').fill(String(open + 1));
  await page.locator('#replay-position').dispatchEvent('input');
  const overlapping = await page.evaluate(() => {
    const visible = node => !node.hidden && node.getClientRects().length > 0;
    const badges = [...document.querySelectorAll('.thought-badge')].filter(visible);
    const sprites = [...document.querySelectorAll('.robot-art')].filter(visible);
    const labels = [...document.querySelectorAll('.bubble')].filter(visible);
    const hit = (a, b) => { const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
      return x.left < y.right && x.right > y.left && x.top < y.bottom && x.bottom > y.top; };
    return badges.some(badge => [...sprites.filter(sprite => sprite.parentElement !== badge.parentElement), ...labels]
      .some(other => hit(badge, other)));
  });
  await page.locator('#stage-viewport').screenshot({path: join(output, 'remediation-F8-after.png')});
  assert.equal(overlapping, false, 'Visible thinking badges must not overlap labels or neighboring sprites');
  assert.match(await page.locator('#stage-thinking').textContent(), /SPECTRA.*PYRA.*FLUX/);
});

test('F2 failed replacement stays usable and hostile imported text remains inert', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const controls = [];
  page.on('request', request => { if (request.method() !== 'GET') controls.push(request.url()); });
  await page.clock.install();
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles(recording.file);
  await page.locator('#replay-controls:visible').waitFor();
  const saved = await page.locator('#replay-label').textContent();
  const invalid = [recording.rows[0], {...recording.rows[1], kind: 'window_started',
    plans: {PYRA: [null]}, dispositions: {PYRA: 'ok'}}];
  await page.locator('#replay-file').setInputFiles({name: 'invalid.jsonl', mimeType: 'application/x-ndjson',
    buffer: Buffer.from(invalid.map(row => JSON.stringify(row)).join('\n'))});
  await page.locator('#replay-feedback').filter({hasText: /line 2/}).waitFor();
  assert.equal(await page.locator('#replay-label').textContent(), saved);
  const hostile = '<img src=x onerror="window.__recordingExecuted=1">';
  const rows = recording.rows.map(row => row.kind === 'dialogue' ? {...row, text: hostile} : row);
  await page.locator('#replay-file').setInputFiles({name: 'hostile.jsonl', mimeType: 'application/x-ndjson',
    buffer: Buffer.from(rows.map(row => JSON.stringify(row)).join('\n'))});
  await page.locator('#replay-feedback').filter({hasText: /Loaded public events/}).waitFor();
  const first = rows.findIndex(row => row.kind === 'dialogue');
  await page.locator('#replay-position').fill(String(first + 1));
  await page.locator('#replay-position').dispatchEvent('input');
  assert.match(await page.locator('#transcript').textContent(), /<img src=x/);
  assert.equal(await page.locator('#transcript img').count(), 0);
  assert.equal(await page.evaluate(() => window.__recordingExecuted), undefined);
  assert.deepEqual(controls, []);
});

test('F2 an unexpected seek rendering error stops safely and permits recovery', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles(recording.file);
  await page.locator('#replay-controls:visible').waitFor();
  await page.evaluate(() => {
    const append = Element.prototype.append;
    Element.prototype.append = function(...nodes) {
      if (this.id === 'transcript') { Element.prototype.append = append; throw Error('Injected rendering failure'); }
      return append.apply(this, nodes);
    };
  });
  const first = recording.rows.findIndex(row => row.kind === 'dialogue');
  await page.locator('#replay-position').fill(String(first + 1));
  await page.locator('#replay-position').dispatchEvent('input');
  await page.locator('#replay-feedback').filter({hasText: /could not be displayed/}).waitFor();
  assert.match(await page.locator('#replay-label').textContent(), /^Event 0 of/);
  await page.locator('#replay-position').fill(String(first + 1));
  await page.locator('#replay-position').dispatchEvent('input');
  assert.equal(await page.locator('#transcript article').count(), 1);
});

test('F4 replay scheduler holds a recovered ten-second barrier through pause and resume', {timeout: 45000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const match = (await events(page)).find(event => event.kind === 'match');
  const rows = [
    {...match, world: presentationFixture()},
    {kind: 'phase_open', phase: 'broadcast'},
    {kind: 'ready', phase: 'broadcast', role: 'PYRA', disposition: 'ready', elapsed_seconds: 1},
    {kind: 'dialogue', phase: 'broadcast', role: 'PYRA', text: 'Released after the recorded barrier.'},
    {kind: 'phase_closed', phase: 'broadcast', elapsed_seconds: 10},
    {kind: 'state', world: presentationFixture(), wall_seconds: 11},
  ].map((row, i) => ({...row, run_id: match.run_id, seq: i + 1, tick: 1, window: 1}));
  await page.clock.install();
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles({name: 'mixed.jsonl', mimeType: 'application/x-ndjson',
    buffer: Buffer.from(rows.map(row => JSON.stringify(row)).join('\n'))});
  await page.locator('#replay-controls:visible').waitFor();
  await page.getByRole('button', {name: 'Play recording'}).click();
  await page.clock.runFor(5000);
  await page.getByRole('button', {name: 'Pause recording'}).click();
  await page.clock.runFor(9000);
  assert.equal(await page.locator('#transcript article').count(), 0);
  await page.getByRole('button', {name: 'Play recording'}).click();
  await page.clock.runFor(4900);
  assert.equal(await page.locator('#transcript article').count(), 0);
  await page.clock.runFor(200);
  assert.equal(await page.locator('#transcript article').count(), 1);
});

test('F1 replay pause preserves explicit hold while reduced motion still advances', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  for (const motion of ['manual', 'reduce']) {
    const origin = await server(t, 'reactive');
    const page = await pageFor(t, origin, {width: 1280, height: 850}, motion === 'reduce' ? 'reduce' : 'no-preference');
    await page.clock.install();
    await page.locator('.recording-picker summary').click();
    await page.locator('#replay-file').setInputFiles(recording.file);
    await page.getByRole('button', {name: 'Play recording'}).click();
    const first = recording.rows.find(row => row.kind === 'dialogue');
    await advanceReplayClock(page, Math.ceil(first.wall_seconds * 1000 + 300), motion + ' first released dialogue');
    const speaking = page.locator('.bubble.speaking');
    await speaking.waitFor();
    if (motion === 'manual') await page.getByRole('button', {name: 'Pause captions'}).click();
    const text = await speaking.textContent();
    await page.getByRole('button', {name: 'Pause recording'}).click();
    await advanceReplayClock(page, 9000, motion + ' paused recording');
    assert.equal(await page.locator('.bubble.speaking').textContent(), text, 'Recording pause freezes the active caption');
    await page.getByRole('button', {name: 'Play recording'}).click();
    await advanceReplayClock(page, 9000, motion + ' resumed recording');
    if (motion === 'manual') {
      assert.equal(await page.locator('.bubble.speaking').textContent(), text, 'Explicit caption hold survives replay resume');
      assert.equal(await page.getByRole('button', {name: 'Resume captions'}).count(), 1);
    } else {
      const current = await page.locator('.bubble.speaking').allTextContents();
      assert.ok(current.length === 0 || current[0] !== text, 'Reduced motion does not implicitly hold captions');
      assert.equal(await page.getByRole('button', {name: 'Pause captions'}).count(), 1);
    }
  }
});

test('F3 in-memory accessibility receipts survive cursor rebuilding without session storage', {timeout: 45000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const fixture = await phaseFixture(page);
  await page.evaluate(() => {
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem;
    Storage.prototype.getItem = function(key) { if (key.startsWith('parallax-')) throw Error('disabled'); return get.call(this, key); };
    Storage.prototype.setItem = function(key, value) { if (key.startsWith('parallax-')) throw Error('disabled'); return set.call(this, key, value); };
    window.deliveryCount = 0;
    const target = document.querySelector('#announcements');
    new MutationObserver(() => { if (target.textContent) window.deliveryCount++; }).observe(target, {childList: true, subtree: true});
  });
  fixture.journal.push({kind: 'phase_open', window: 1, phase: 'broadcast'},
    ...speechRoles.map(role => ({kind: 'dialogue', window: 1, phase: 'broadcast', role, text: role + ' public message.'})));
  await page.clock.runFor(600);
  assert.equal(await page.evaluate(() => window.deliveryCount), 1);
  fixture.limit(1);
  await page.clock.runFor(600);
  fixture.limit(Infinity);
  await page.clock.runFor(1000);
  assert.equal(await page.evaluate(() => window.deliveryCount), 1);
  assert.equal(await page.locator('#transcript article').count(), 3);
});

test('F6 switching room recordings resets world state and preserves an explicit camera choice', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const world = JSON.parse(runPython(['-c', 'import json; from parallax_relay.realtime import two_route; print(json.dumps(two_route.initial_world("right").snapshot()))']));
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 390, height: 850});
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles(recording.file);
  await page.locator('#replay-position').fill(String(recording.rows.length));
  await page.locator('#replay-position').dispatchEvent('input');
  assert.equal(await page.locator('#result').isVisible(), true);
  await page.locator('#stage-camera').selectOption('PYRA');
  const rows = [
    {...recording.rows[0], room: 'Two-route development room', room_version: 'two-route-physics-v1', mode: 'two-route'},
    {...recording.rows[1], world},
  ];
  await page.locator('#replay-file').setInputFiles({name: 'two-route.jsonl', mimeType: 'application/x-ndjson',
    buffer: Buffer.from(rows.map(row => JSON.stringify(row)).join('\n'))});
  await page.locator('#replay-position').fill('2');
  await page.locator('#replay-position').dispatchEvent('input');
  assert.equal(await page.locator('#scene-heading').textContent(), 'Two-route development room');
  assert.equal(await page.locator('#stage-camera').inputValue(), 'PYRA');
  assert.equal(await page.locator('#result').isVisible(), false);
  assert.equal(await page.locator('#transcript article').count(), 0);
  assert.match(await page.locator('#bridge').textContent(), /Both retracted/);
});

test('F8 collision-aware cues fit actual rooms, viewports, cameras, text and motion settings', {timeout: 90000}, async t => {
  const worlds = JSON.parse(runPython(['-c', 'import json; from parallax_relay.realtime import physics,two_route; print(json.dumps([physics.initial_world().snapshot(),two_route.initial_world("right").snapshot(),two_route.initial_world("right",room_version=two_route.RELAY_ROOM_VERSION).snapshot()]))']));
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 360, height: 850});
  const {journal} = await phaseFixture(page);
  journal.push({kind: 'phase_open', window: 1, phase: 'broadcast'});
  await page.clock.runFor(300);
  await page.locator('#speech-size').selectOption('largest');
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  for (const [room, world] of worlds.entries()) {
    journal.push({kind: 'state', world});
    await page.clock.runFor(300);
    for (const width of [320, 360, 390, 1280]) {
      await page.setViewportSize({width, height: 850});
      for (const camera of ['room', 'SPECTRA', 'PYRA', 'FLUX']) {
        await page.locator('#stage-camera').selectOption(camera);
        await page.clock.runFor(150);
        const overlaps = await page.evaluate(() => {
          const visible = node => !node.hidden && node.getClientRects().length > 0;
          const badges = [...document.querySelectorAll('.thought-badge')].filter(visible);
          const sprites = [...document.querySelectorAll('.robot-art')].filter(visible);
          const labels = [...document.querySelectorAll('.bubble')].filter(visible);
          const hit = (a, b) => { const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
            return x.left < y.right && x.right > y.left && x.top < y.bottom && x.bottom > y.top; };
          return badges.some((badge, i) => [...sprites, ...labels, ...badges.slice(i + 1)].some(other => hit(badge, other)));
        });
        assert.equal(overlaps, false, `room ${room}, width ${width}, camera ${camera}`);
        assert.match(await page.locator('#stage-thinking').textContent(), /SPECTRA.*PYRA.*FLUX/);
      }
    }
    await page.locator('#stage-viewport').screenshot({path: join(output, `remediation-F8-room-${room}.png`)});
  }
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.clock.runFor(300);
  assert.match(await page.locator('#stage-thinking').textContent(), /SPECTRA.*PYRA.*FLUX/);
  await page.locator('#stage-viewport').screenshot({path: join(output, 'remediation-F8-reduced.png')});
});

test('F1 every released recorded line is presented in order and the recording can replay at the end', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.clock.install();
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles(recording.file);
  await page.evaluate(() => {
    window.presented = [];
    window.stageTurns = [];
    let previous = '';
    const seen = new Set();
    const record = () => {
      const active = document.querySelector('.bubble.speaking .bubble-message')?.dataset.seq || '';
      if (active && active !== previous) window.stageTurns.push(Number(active));
      previous = active;
      const entries = [...document.querySelectorAll('#caption-history .caption-history-entry'),
        ...document.querySelectorAll('.bubble.speaking .bubble-message')];
      for (const node of entries) {
        const seq = Number(node.dataset.seq);
        if (seq && !seen.has(seq)) { seen.add(seq); window.presented.push(seq); }
      }
    };
    const observer = new MutationObserver(record);
    observer.observe(document.querySelector('#bubbles'), {subtree: true, childList: true, attributes: true});
    observer.observe(document.querySelector('#caption-history'), {subtree: true, childList: true, attributes: true});
  });
  await page.getByRole('button', {name: 'Play recording'}).click();
  await page.clock.runFor(180000);
  const expected = recording.rows.filter(row => row.kind === 'dialogue').map(row => row.seq);
  assert.ok(expected.length >= 3);
  assert.deepEqual(await page.evaluate(() => window.presented), expected,
    'Every released line appears on stage or in catch-up history in journal order');
  const turns = await page.evaluate(() => window.stageTurns);
  assert.equal(new Set(turns).size, turns.length, 'No released line gets a duplicate stage turn');
  assert.deepEqual(turns, expected.filter(seq => turns.includes(seq)), 'Stage turns stay in journal order');
  const historySequences = await page.locator('#caption-history .caption-history-entry')
    .evaluateAll(nodes => nodes.map(node => node.dataset.seq));
  assert.equal(new Set(historySequences).size, historySequences.length, 'No catch-up history entry is duplicated');
  assert.deepEqual(await page.locator('#transcript article').evaluateAll(rows => rows.map(row => Number(row.dataset.seq))), expected);
  assert.equal(await page.locator('#result').isVisible(), true);
  await page.getByRole('button', {name: 'Play recording'}).click();
  const first = recording.rows.find(row => row.kind === 'dialogue');
  await page.clock.runFor(Math.ceil(first.wall_seconds * 1000 + 300));
  assert.equal(await page.locator('.bubble.speaking .bubble-message').getAttribute('data-seq'), String(expected[0]));
});

test('F5 stale manual readiness cannot seal a newer open slot', {timeout: 45000}, async t => {
  const origin = await server(t, 'manual');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const {journal, advance} = await phaseFixture(page);
  journal.push({kind: 'phase_open', window: 1, phase: 'commit'},
    {kind: 'manual_request', window: 1, role: 'PYRA', request_id: 'old'},
    {kind: 'phase_closed', window: 1, phase: 'commit'},
    {kind: 'phase_open', window: 2, phase: 'commit'},
    {kind: 'manual_request', window: 2, role: 'PYRA', request_id: 'new'},
    {kind: 'ready', window: 1, phase: 'commit', role: 'PYRA', disposition: 'fallback'});
  await advance();
  const submit = page.locator('[data-editor="PYRA"] [data-submit]');
  assert.equal(await submit.isEnabled(), true);
  assert.match(await page.locator('[data-editor="PYRA"] [data-feedback]').textContent(), /Window 2 is accepting a plan/);
  assert.equal(await page.locator('[data-ready="PYRA"]').getAttribute('data-state'), 'pending');
  journal.push({kind: 'ready', window: 2, phase: 'commit', role: 'PYRA', disposition: 'ready'});
  await advance();
  assert.equal(await submit.isDisabled(), true);
  assert.match(await page.locator('[data-editor="PYRA"] [data-feedback]').textContent(), /sealed for window 2/);
});

test('F2 asynchronous replay rendering failure is contained and recoverable', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.clock.install();
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles(recording.file);
  await page.evaluate(() => {
    const append = Element.prototype.append;
    Element.prototype.append = function(...nodes) {
      if (this.id === 'transcript') { Element.prototype.append = append; throw Error('Injected asynchronous rendering failure'); }
      return append.apply(this, nodes);
    };
  });
  await page.getByRole('button', {name: 'Play recording'}).click();
  const first = recording.rows.find(row => row.kind === 'dialogue');
  await page.clock.runFor(Math.ceil(first.wall_seconds * 1000 + 500));
  await page.locator('#replay-feedback').filter({hasText: /could not be displayed/}).waitFor();
  assert.match(await page.locator('#replay-label').textContent(), /^Event 0 of/);
  await page.getByRole('button', {name: 'Play recording'}).click();
  await page.clock.runFor(Math.ceil(first.wall_seconds * 1000 + 500));
  assert.ok(await page.locator('#transcript article').count() > 0);
});

test('a successful stale live journal response cannot replace an open recording', {timeout: 45000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.locator('#connection').filter({hasText: /^Connected$/}).waitFor();
  const pending = Promise.withResolvers(), release = Promise.withResolvers();
  await page.route('**/api/events?after=*', async route => {
    pending.resolve();
    await release.promise;
    await route.fulfill({json: {run_id: 'another-run', cursor: 999, has_more: false, events: []}});
  });
  try {
    await pending.promise;
    await page.locator('.recording-picker summary').click();
    await page.locator('#replay-file').setInputFiles(recording.file);
    await page.locator('#replay-controls:visible').waitFor();
    release.resolve();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#connection').textContent(), 'Recording');
    assert.equal(await page.locator('#replay-controls').isVisible(), true);
    assert.equal(await page.locator('#start').isDisabled(), true);
  } finally { release.resolve(); }
});

test('pending successful and failed status replies cannot replace a recording', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  for (const valid of [true, false]) {
    const origin = await server(t, 'reactive');
    const page = await pageFor(t, origin, {width: 1280, height: 850});
    const info = await page.evaluate(async () => (await (await fetch('/api/status')).json()));
    const pending = Promise.withResolvers(), release = Promise.withResolvers();
    await page.route('**/api/status', async route => {
      pending.resolve();
      await release.promise;
      await route.fulfill({json: valid ? {...info, run_id: 'another-run'} : {token: ''}});
    });
    try {
      await page.reload({waitUntil: 'domcontentloaded'});
      await pending.promise;
      await page.locator('.recording-picker summary').click();
      await page.locator('#replay-file').setInputFiles(recording.file);
      await page.locator('#replay-controls:visible').waitFor();
      release.resolve();
      await page.waitForTimeout(400);
      assert.equal(await page.locator('#connection').textContent(), 'Recording');
      assert.equal(await page.locator('#start').isDisabled(), true);
    } finally { release.resolve(); }
  }
});

test('F2 a rejected import leaves an active manual match usable', {timeout: 60000}, async t => {
  const origin = await server(t, 'manual');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.locator('#start:enabled').click();
  const submit = page.locator('[data-editor="PYRA"] [data-submit]');
  await submit.waitFor({state: 'visible', timeout: 25000});
  await page.waitForFunction(() => !document.querySelector('[data-editor="PYRA"] [data-submit]').disabled, null, {timeout: 25000});
  const controls = [];
  page.on('request', request => { if (request.method() !== 'GET') controls.push(request.url()); });
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles({name: 'bad.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from('{bad')});
  await page.locator('#replay-feedback').filter({hasText: /invalid JSON/}).waitFor();
  assert.equal(await submit.isEnabled(), true);
  assert.equal(await page.locator('#replay-controls').isVisible(), false);
  assert.deepEqual(controls, []);
});

test('F3 a new run may reuse public conversation sequence numbers', {timeout: 45000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const initial = await events(page);
  const match = initial.find(event => event.kind === 'match');
  let currentRun = match.run_id;
  await page.route('**/api/status', async route => {
    const response = await route.fetch();
    await route.fulfill({response, json: {...await response.json(), run_id: currentRun}});
  });
  await page.route('**/api/events?after=*', route => {
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    const rows = [{...match}, {kind: 'phase_open', window: 1, phase: 'broadcast'},
      ...speechRoles.map(role => ({kind: 'dialogue', window: 1, phase: 'broadcast', role, text: role + ' message.'}))]
      .map((event, i) => ({...event, run_id: currentRun, seq: i + 1, tick: 0, window: event.window ?? 0}));
    return route.fulfill({json: {run_id: currentRun, cursor: rows.length, has_more: false,
      events: rows.filter(event => event.seq > after)}});
  });
  await page.addInitScript(() => {
    addEventListener('DOMContentLoaded', () => {
      const target = document.querySelector('#announcements');
      new MutationObserver(() => {
        if (target.textContent) sessionStorage.setItem('test-run-deliveries', String(Number(sessionStorage.getItem('test-run-deliveries') || 0) + 1));
      }).observe(target, {childList: true, subtree: true});
    });
  });
  await page.reload();
  await page.waitForFunction(() => sessionStorage.getItem('test-run-deliveries') === '1');
  currentRun = 'different-run';
  await page.reload();
  await page.waitForFunction(() => sessionStorage.getItem('test-run-deliveries') === '2');
  assert.equal(await page.locator('#transcript article').count(), 3);
});

test('real ten-second offline wait records opening, middle, late, release and movement frames', {timeout: 45000}, async t => {
  const origin = await server(t, 'two-route', '--viable-route', 'right', '--first-callout-delay', '10', '--phase-timeout', '20');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const snapshots = [];
  const capture = async label => {
    await page.locator('#stage-viewport').screenshot({path: join(output, `remediation-real-wait-${label}.png`)});
    snapshots.push(await page.evaluate(label => ({label, tick: document.querySelector('#stage').dataset.tick,
      phase: document.querySelector('#phase').textContent,
      readiness: Object.fromEntries([...document.querySelectorAll('[data-ready]')].map(node => [node.dataset.ready, node.dataset.state])),
      dialogueCount: document.querySelectorAll('#transcript article').length}), label));
  };
  await page.locator('#start:enabled').click();
  await page.locator('[data-ready="SPECTRA"][data-state="ready"]').waitFor();
  await page.locator('[data-ready="PYRA"][data-state="ready"]').waitFor();
  const tick = await page.locator('#stage').getAttribute('data-tick');
  await capture('opening');
  await page.waitForTimeout(3500);
  await capture('middle');
  await page.waitForTimeout(3500);
  await capture('late');
  for (const sample of snapshots) {
    assert.equal(sample.tick, tick);
    assert.equal(sample.dialogueCount, 0);
    assert.equal(sample.readiness.FLUX, 'pending');
  }
  await page.locator('#transcript article').first().waitFor({timeout: 15000});
  await capture('release');
  await page.waitForFunction(old => Number(document.querySelector('#stage').dataset.tick) > Number(old), tick, {timeout: 15000});
  await capture('movement');
  const rows = await events(page);
  assert.ok(rows.some(event => event.kind === 'ready' && event.window === 1 && event.phase === 'broadcast' &&
    event.role === 'FLUX' && event.elapsed_seconds >= 10));
  await writeFile(join(output, 'remediation-real-wait-states.json'), JSON.stringify(snapshots, null, 2));
});

test('F3 paginated cursor reconstruction does not repeat a delivered conversation', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const info = await page.evaluate(async () => (await (await fetch('/api/status')).json()));
  const rows = recording.rows.map(row => ({...row, run_id: info.run_id}));
  const group = rows.filter(row => row.window === 1 && row.phase === 'broadcast' && row.kind === 'dialogue');
  let through = group.at(-1).seq;
  await page.route('**/api/events?after=*', route => {
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    const reset = after > through, start = reset ? 0 : after;
    const events = rows.filter(row => row.seq > start && row.seq <= through).slice(0, 3);
    const cursor = events.at(-1)?.seq ?? start;
    return route.fulfill({json: {run_id: info.run_id, cursor, reset, has_more: cursor < through, events}});
  });
  await page.addInitScript(() => addEventListener('DOMContentLoaded', () => {
    window.paginatedDeliveries = 0;
    const target = document.querySelector('#announcements');
    new MutationObserver(() => { if (target.textContent) window.paginatedDeliveries++; }).observe(target, {childList: true, subtree: true});
  }));
  await page.reload();
  await page.waitForFunction(() => window.paginatedDeliveries === 1);
  through = group[0].seq - 1;
  await page.locator('#journal-seq').filter({hasText: String(through)}).waitFor();
  through = group.at(-1).seq;
  await page.locator('#transcript article').last().waitFor();
  await page.waitForFunction(() => document.querySelectorAll('#transcript article').length === 3);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.paginatedDeliveries), 1);
  assert.equal(await page.locator('#transcript article').count(), 3);
});

test('F8 pending-role cues remain legible in native and fallback fullscreen', {timeout: 60000}, async t => {
  for (const fallback of [false, true]) {
    const origin = await server(t, 'reactive');
    const page = await pageFor(t, origin, {width: 360, height: 800});
    const {journal} = await phaseFixture(page);
    journal.push({kind: 'phase_open', window: 1, phase: 'broadcast'});
    await page.clock.runFor(300);
    if (fallback) await page.evaluate(() => { document.querySelector('#stage-shell').requestFullscreen = undefined; });
    await page.locator('#stage-fullscreen').click();
    await page.waitForFunction(expected => document.querySelector('#stage-shell').dataset.presentation === expected,
      fallback ? 'game-only' : 'native');
    await page.clock.runFor(300);
    const overlaps = await page.evaluate(() => {
      const visible = node => !node.hidden && node.getClientRects().length > 0;
      const badges = [...document.querySelectorAll('.thought-badge')].filter(visible);
      const obstacles = [...document.querySelectorAll('.robot-art, .bubble')].filter(visible);
      const hit = (a, b) => { const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
        return x.left < y.right && x.right > y.left && x.top < y.bottom && x.bottom > y.top; };
      return badges.some((badge, i) => [...obstacles, ...badges.slice(i + 1)].some(other => hit(badge, other)));
    });
    assert.equal(overlaps, false);
    assert.match(await page.locator('#stage-thinking').textContent(), /SPECTRA.*PYRA.*FLUX/);
    await page.screenshot({path: join(output, fallback ? 'remediation-fullscreen-fallback.png' : 'remediation-fullscreen-native.png')});
  }
});

test('F3 every new conversation accumulated during reconnect is announced once', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const info = await page.evaluate(async () => (await (await fetch('/api/status')).json()));
  const rows = recording.rows.map(row => ({...row, run_id: info.run_id}));
  const groups = [1, 2, 3].map(window => rows.filter(row => row.window === window && row.phase === 'broadcast' && row.kind === 'dialogue'));
  assert.ok(groups.every(group => group.length === 3));
  let through = groups[0].at(-1).seq, unavailable = false;
  await page.route('**/api/events?after=*', route => {
    if (unavailable) return route.fulfill({json: {}});
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    return route.fulfill({json: {run_id: info.run_id, cursor: through, has_more: false,
      events: rows.filter(row => row.seq > after && row.seq <= through)}});
  });
  await page.addInitScript(() => addEventListener('DOMContentLoaded', () => {
    window.reconnectDeliveries = [];
    const target = document.querySelector('#announcements');
    new MutationObserver(() => { if (target.textContent) window.reconnectDeliveries.push(target.textContent); })
      .observe(target, {childList: true, subtree: true});
  }));
  await page.reload();
  await page.waitForFunction(() => window.reconnectDeliveries.length === 1);
  unavailable = true;
  await page.locator('#connection').filter({hasText: /Reconnecting/}).waitFor();
  through = groups[2].at(-1).seq;
  unavailable = false;
  await page.locator('#journal-seq').filter({hasText: String(through)}).waitFor({timeout: 15000});
  await page.waitForTimeout(1600);
  const deliveries = await page.evaluate(() => window.reconnectDeliveries);
  assert.equal(deliveries.length, 3);
  assert.ok(deliveries[0].includes('Window 1') && deliveries[1].includes('Window 2') && deliveries[2].includes('Window 3'));
});

test('F3 first attachment and same-tab refresh do not announce old history', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const info = await page.evaluate(async () => (await (await fetch('/api/status')).json()));
  const rows = recording.rows.map(row => ({...row, run_id: info.run_id}));
  const latest = rows.filter(row => row.window === 3 && row.phase === 'broadcast' && row.kind === 'dialogue');
  const through = latest.at(-1).seq;
  await page.route('**/api/status', route => route.fulfill({json: {...info, status: 'running'}}));
  await page.route('**/api/events?after=*', route => {
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    return route.fulfill({json: {run_id: info.run_id, cursor: through, has_more: false,
      events: rows.filter(row => row.seq > after && row.seq <= through)}});
  });
  await page.evaluate(() => {
    for (const key of ['parallax-announcement-receipts', 'parallax-announcement-baseline', 'parallax-speech-receipt']) sessionStorage.removeItem(key);
  });
  await page.addInitScript(() => addEventListener('DOMContentLoaded', () => {
    const target = document.querySelector('#announcements');
    new MutationObserver(() => {
      if (target.textContent) {
        const old = JSON.parse(sessionStorage.getItem('test-history-deliveries') || '[]');
        old.push(target.textContent);
        sessionStorage.setItem('test-history-deliveries', JSON.stringify(old));
      }
    }).observe(target, {childList: true, subtree: true});
  }));
  await page.reload();
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('test-history-deliveries') || '[]').length === 1);
  assert.match((await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-history-deliveries'))))[0], /Window 3/);
  await page.reload();
  await page.locator('#transcript article').last().waitFor();
  await page.waitForTimeout(1000);
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-history-deliveries')).length), 1);
});

test('F2 genuine baseline, two-route and discussion journals load and reconstruct their final worlds', {timeout: 90000}, async t => {
  const directory = await mkdtemp(join(output, 'compatibility-recordings-'));
  const fixtures = [
    {path: join(directory, 'baseline'), args: ['--offline', 'baseline']},
    {path: join(directory, 'two-route'), args: ['--offline', 'two-route']},
    {path: join(directory, 'discussion'), args: ['--offline', 'reactive', '--adaptive', '--discussion', 'every']},
  ];
  for (const fixture of fixtures) {
    runPython(['-m', 'parallax_relay.realtime', ...fixture.args, '--out', fixture.path]);
    fixture.file = join(fixture.path, 'events.jsonl');
    fixture.rows = (await readFile(fixture.file, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.ok(fixture.rows.some(row => row.kind === 'result' && row.world));
  }
  assert.ok(fixtures[2].rows.some(row => row.kind === 'votes'));
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.locator('.recording-picker summary').click();
  for (const fixture of fixtures) {
    await page.locator('#replay-file').setInputFiles(fixture.file);
    await page.locator('#replay-feedback').filter({hasText: /Loaded public events/}).waitFor();
    await page.locator('#replay-position').fill(String(fixture.rows.length));
    await page.locator('#replay-position').dispatchEvent('input');
    const result = fixture.rows.find(row => row.kind === 'result');
    assert.equal(await page.locator('#stage').getAttribute('data-tick'), String(result.world.tick));
    assert.equal(await page.locator('#result').isVisible(), true);
  }
});

test('F4 fractional recorded milliseconds do not strand the replay scheduler', {timeout: 20000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const match = (await events(page)).find(row => row.kind === 'match');
  const rows = [
    {...match, world: presentationFixture(), wall_seconds: 0},
    {kind: 'phase_open', phase: 'broadcast', wall_seconds: 0},
    {kind: 'ready', phase: 'broadcast', role: 'PYRA', disposition: 'ready', wall_seconds: .0001},
    {kind: 'phase_closed', phase: 'broadcast', wall_seconds: .0002},
    {kind: 'state', world: presentationFixture(), wall_seconds: 1},
  ].map((row, i) => ({...row, run_id: match.run_id, seq: i + 1, tick: 1, window: 1}));
  await page.clock.install();
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles({name: 'fractional.jsonl', mimeType: 'application/x-ndjson',
    buffer: Buffer.from(rows.map(row => JSON.stringify(row)).join('\n'))});
  await page.getByRole('button', {name: 'Play recording'}).click();
  await Promise.race([page.clock.runFor(10), new Promise((_, reject) => setTimeout(() => reject(Error('Replay timer failed to advance')), 3000))]);
  assert.equal(await page.locator('[data-ready="PYRA"]').getAttribute('data-state'), 'ready');
});

test('F2 a paginated live poll does not spin timers after switching to a recording', {timeout: 30000}, async t => {
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const info = await page.evaluate(async () => (await (await fetch('/api/status')).json()));
  const match = (await events(page)).find(row => row.kind === 'match');
  const pending = Promise.withResolvers(), release = Promise.withResolvers();
  let calls = 0;
  await page.route('**/api/events?after=*', async route => {
    if (calls++ === 0) return route.fulfill({json: {run_id: info.run_id, cursor: match.seq,
      has_more: true, events: [match]}});
    pending.resolve();
    await release.promise;
    return route.fulfill({json: {run_id: info.run_id, cursor: match.seq, has_more: false, events: []}});
  });
  try {
    await page.reload();
    await pending.promise;
    await page.locator('.recording-picker summary').click();
    await page.locator('#replay-file').setInputFiles({name: 'match.jsonl', mimeType: 'application/x-ndjson',
      buffer: Buffer.from(JSON.stringify(match) + '\n')});
    await page.locator('#replay-controls:visible').waitFor();
    await page.evaluate(() => {
      window.zeroDelayTimers = 0;
      const original = window.setTimeout;
      window.setTimeout = function(fn, delay, ...args) {
        if (delay === 0) window.zeroDelayTimers++;
        return original(fn, delay, ...args);
      };
    });
    release.resolve();
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.zeroDelayTimers), 0);
  } finally { release.resolve(); }
});

test('R2 and R6 rejected imports leave the previous recording usable', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles(recording.file);
  await page.locator('#replay-position').fill('12');
  await page.locator('#replay-position').dispatchEvent('input');
  const saved = await page.locator('#replay-label').textContent();
  const transcript = await page.locator('#transcript article').count();
  const prefix = recording.rows.slice(0, 2);
  const event = (plan, mode = 'reactive') => [{...prefix[0], mode}, prefix[1],
    {kind: 'window_started', run_id: prefix[0].run_id, seq: 3, tick: 0, window: 1, plans: {PYRA: [plan]}}];
  const actions = [{kind: 'RUN'}, {kind: 'RUN', direction: 0, ticks: 1},
    {kind: 'RUN', direction: 1, ticks: 0}, {kind: 'RUN', direction: 1, ticks: 2, jump_at: 2},
    {kind: 'MOVE', direction: -1}, {kind: 'TELEPORT'}, null];
  const cases = actions.map(action => event(action, action?.kind === 'MOVE' ? 'baseline' : 'reactive'));
  cases.push([{...prefix[0], sources: {PYRA: {source: {toString: null}}}}, prefix[1]]);
  const side = {bank: [-1280, -256, 0], deck: [-51200, 51200], motor: -100, shard: -500, exit: -1000};
  const world = {...prefix[1].world, two_route: {island: [0, 256, 0], routes: {
    left: side, right: {...side, bank: [256, 1280, 0]},
  }}};
  cases.push([prefix[0], {...prefix[1], world}]);
  cases.push([prefix[0], prefix[1], {...prefix[1], seq: 3, tick: 8 * 24 * 60 * 60 * 60}]);
  for (const [index, rows] of cases.entries()) {
    await page.locator('#replay-file').setInputFiles({name: `rejected-${index}.jsonl`, mimeType: 'application/x-ndjson',
      buffer: Buffer.from(rows.map(JSON.stringify).join('\n'))});
    await page.waitForFunction(() => !document.querySelector('#replay-file').value);
    assert.match(await page.locator('#replay-feedback').textContent(), /line \d+|duration/i, `Rejection ${index}`);
    assert.equal(await page.locator('#replay-label').textContent(), saved);
    assert.equal(await page.locator('#transcript article').count(), transcript);
    assert.equal(await page.locator('#connection').textContent(), 'Recording');
  }
  await page.locator('#replay-position').fill(String(recording.rows.length));
  await page.locator('#replay-position').dispatchEvent('input');
  assert.equal(await page.locator('#result').isVisible(), true);
  await writeFile(join(output, 'r2-r6-rejections.json'), JSON.stringify({rejectedCases: cases.length,
    previousTranscriptEntries: transcript, previousRecordingFinishedAfterRejections: true}, null, 2));
});

test('R1 seeking within a real conversation announces only later lines', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const group = recording.rows.filter(row => row.window === 1 && row.phase === 'broadcast' && row.kind === 'dialogue');
  assert.equal(group.length, 3);
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.clock.install();
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles(recording.file);
  await page.evaluate(() => {
    window.rereviewAnnouncements = []; window.rereviewVisual = [];
    const target = document.querySelector('#announcements');
    new MutationObserver(() => { if (target.textContent) window.rereviewAnnouncements.push(target.textContent); })
      .observe(target, {childList: true, subtree: true});
    new MutationObserver(() => {
      const text = document.querySelector('.bubble.speaking .bubble-message')?.textContent;
      if (text && window.rereviewVisual.at(-1) !== text) window.rereviewVisual.push(text);
    }).observe(document.querySelector('#bubbles'), {attributes: true, attributeFilter: ['class'], subtree: true});
  });
  const observations = [];
  for (const position of [10, 11, 12, 13]) {
    await page.locator('#replay-position').fill(String(position));
    await page.locator('#replay-position').dispatchEvent('input');
    await page.evaluate(() => { window.rereviewAnnouncements = []; window.rereviewVisual = []; });
    await page.getByRole('button', {name: 'Play recording'}).click();
    await advanceReplayClock(page, 200, 'resume after seek');
    const announcements = await page.evaluate(() => window.rereviewAnnouncements.join('\n'));
    assert.equal(await page.locator('#transcript article').count(), 3);
    for (const line of group) {
      const count = announcements.split(line.text).length - 1;
      assert.equal(count, line.seq > position ? 1 : 0, `Dialogue event ${line.seq} after seek ${position}`);
    }
    const bubble = page.locator('.bubble.speaking');
    const speaker = await bubble.count() ? await bubble.getAttribute('data-bubble') : null;
    assert.equal(speaker, group.find(line => line.seq > position)?.role ?? null);
    const expected = group.filter(line => line.seq > position).map(line => line.seq);
    for (let index = 1; index < expected.length; index++) await page.clock.fastForward(12000);
    const seen = await page.evaluate(() => window.rereviewVisual);
    const visual = seen.map(text => group.find(line => line.text === text)?.seq).filter(Boolean);
    assert.deepEqual(visual, expected, 'New visual lines appear once in journal order');
    observations.push({position, transcriptEntries: 3, announcedSequences: expected, visualSequences: visual});
  }
  await writeFile(join(output, 'r1-seek-observations.json'), JSON.stringify(observations, null, 2));
});

test('R4 replay pause holds queued DOM announcements and seek discards them', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const closure = recording.rows.find(row => row.kind === 'phase_closed' && row.window === 2 && row.phase === 'broadcast');
  assert.ok(closure);
  const rows = recording.rows.map(row => ({...row, wall_seconds: row.seq <= closure.seq ? row.seq / 1000 : 20}));
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.clock.install();
  await page.locator('.recording-picker summary').click();
  await page.locator('#replay-file').setInputFiles({name: 'compressed-public.jsonl', mimeType: 'application/x-ndjson',
    buffer: Buffer.from(rows.map(JSON.stringify).join('\n'))});
  await page.evaluate(() => {
    window.rereviewAnnouncements = [];
    const target = document.querySelector('#announcements');
    new MutationObserver(() => { if (target.textContent) window.rereviewAnnouncements.push(target.textContent); })
      .observe(target, {childList: true, subtree: true});
  });
  await page.getByRole('button', {name: 'Play recording'}).click();
  await advanceReplayClock(page, 250, 'queue two public conversations');
  assert.equal(await page.locator('#transcript article').count(), 6);
  assert.equal(await page.evaluate(() => window.rereviewAnnouncements.length), 1, 'Second announcement is pending');
  await page.getByRole('button', {name: 'Pause recording'}).click();
  const before = await page.locator('#replay-label').textContent();
  await advanceReplayClock(page, 1200, 'paused announcement queue');
  assert.equal(await page.locator('#replay-label').textContent(), before);
  assert.equal(await page.evaluate(() => window.rereviewAnnouncements.length), 1, 'No new DOM publication while paused');
  await page.getByRole('button', {name: 'Play recording'}).click();
  await advanceReplayClock(page, 800, 'resume announcements');
  assert.equal(await page.evaluate(() => window.rereviewAnnouncements.length), 2);
  const titles = await page.evaluate(() => window.rereviewAnnouncements.map(text => text.match(/Window \d+/)?.[0]));
  assert.deepEqual(titles, ['Window 1', 'Window 2']);
  await page.locator('#replay-position').fill('0');
  await page.locator('#replay-position').dispatchEvent('input');
  await page.evaluate(() => { window.rereviewAnnouncements = []; });
  await page.getByRole('button', {name: 'Play recording'}).click();
  await advanceReplayClock(page, 250, 'queue before seek');
  await page.getByRole('button', {name: 'Pause recording'}).click();
  await page.locator('#replay-position').fill('13');
  await page.locator('#replay-position').dispatchEvent('input');
  await page.evaluate(() => { window.rereviewAnnouncements = []; });
  await advanceReplayClock(page, 1200, 'seek clears old announcement queue');
  assert.equal(await page.evaluate(() => window.rereviewAnnouncements.length), 0);
  const complete = rows.filter(row => row.seq <= closure.seq);
  await page.locator('#replay-file').setInputFiles({name: 'complete-public.jsonl', mimeType: 'application/x-ndjson',
    buffer: Buffer.from(complete.map(JSON.stringify).join('\n'))});
  await page.evaluate(() => { window.rereviewAnnouncements = []; });
  await page.getByRole('button', {name: 'Play recording'}).click();
  await advanceReplayClock(page, 250, 'natural recording end');
  assert.equal(await page.getByRole('button', {name: 'Play recording'}).isVisible(), true);
  assert.equal(await page.evaluate(() => window.rereviewAnnouncements.length), 1);
  await advanceReplayClock(page, 800, 'announcements after natural end');
  assert.equal(await page.evaluate(() => window.rereviewAnnouncements.length), 2);
  await writeFile(join(output, 'r4-pause-observations.json'), JSON.stringify({
    queuedBeforePause: 1, newPublicationsWhilePaused: 0, afterResume: 2,
    oldQueueAfterSeek: 0, deliveredAfterNaturalEnd: 2,
  }, null, 2));
});

test('R5 stale readiness and closure do not alter the real window-two display', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const info = await page.evaluate(async () => (await (await fetch('/api/status')).json()));
  const open = recording.rows.findIndex(e => e.kind === 'phase_open' && e.window === 2 && e.phase === 'broadcast');
  assert.ok(open > 0);
  const sample = recording.rows[open].tick;
  assert.ok(sample > 0);
  const rows = recording.rows.slice(0, open + 1).map(row => ({...row, run_id: info.run_id}));
  await page.route('**/api/events?after=*', route => {
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    return route.fulfill({json: {run_id: info.run_id, cursor: rows.length, has_more: false,
      events: rows.filter(row => row.seq > after)}});
  });
  await page.reload();
  await page.locator('#journal-seq').filter({hasText: new RegExp('^' + rows.length + '$')}).waitFor();
  const snapshot = () => page.evaluate(() => ({tick: document.querySelector('#tick').textContent,
    stage: document.querySelector('#stage').dataset.tick, phase: document.querySelector('#phase').textContent,
    readiness: document.querySelector('#stage-readiness').textContent,
    announcement: document.querySelector('#announcements').textContent,
    manualHidden: document.querySelector('#manual').hidden}));
  const before = await snapshot();
  assert.equal(before.tick, String(sample)); assert.equal(before.stage, String(sample));
  for (const kind of ['ready', 'phase_closed']) {
    rows.push({run_id: info.run_id, seq: rows.length + 1, kind, window: 1, tick: 0, phase: 'broadcast',
      ...(kind === 'ready' ? {role: 'FLUX', disposition: 'fallback'} : {})});
    await page.locator('#journal-seq').filter({hasText: new RegExp('^' + rows.length + '$')}).waitFor();
    assert.deepEqual(await snapshot(), before, `Rejected stale ${kind} must not change presentation`);
  }
  rows.push({...recording.rows[open + 1], run_id: info.run_id, seq: rows.length + 1});
  await page.locator('#journal-seq').filter({hasText: new RegExp('^' + rows.length + '$')}).waitFor();
  assert.equal(await page.locator('[data-ready="SPECTRA"]').getAttribute('data-state'), 'ready');
  const nextState = recording.rows.findIndex(row => row.kind === 'state' && row.tick > sample);
  for (const event of recording.rows.slice(open + 2, nextState + 1)) {
    rows.push({...event, run_id: info.run_id, seq: rows.length + 1});
  }
  await page.locator('#journal-seq').filter({hasText: new RegExp('^' + rows.length + '$')}).waitFor();
  assert.equal(await page.locator('#tick').textContent(), String(recording.rows[nextState].tick));
  assert.equal(await page.locator('#stage').getAttribute('data-tick'), String(recording.rows[nextState].world.tick));
  await writeFile(join(output, 'r5-stale-observations.json'), JSON.stringify({
    dashboardTickBeforeAndAfterStale: before.tick, stageTickBeforeAndAfterStale: before.stage,
    staleKinds: ['ready', 'phase_closed'], nextValidTick: recording.rows[nextState].tick,
  }, null, 2));
});

test('R3 403 reacquisition binds visual and DOM speech receipts to the new run', {timeout: 60000}, async t => {
  const recording = await genuinePublicRecording();
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850}, 'no-preference', {}, {allowJournal403: true});
  const info = await page.evaluate(async () => (await (await fetch('/api/status')).json()));
  const group = recording.rows.filter(row => row.window === 1 && row.phase === 'broadcast' && row.kind === 'dialogue');
  let currentRun = 'rereview-run-a', through = group.at(-1).seq, rejectNext = false, rejected = 0, reacquired = 0;
  await page.route('**/api/status', route => { reacquired++; return route.fulfill({json: {...info, run_id: currentRun, status: 'running'}}); });
  await page.route('**/api/events?after=*', route => {
    if (rejectNext) { rejectNext = false; rejected++; return route.fulfill({status: 403, body: ''}); }
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    const reset = after > through;
    return route.fulfill({json: {run_id: currentRun, cursor: through, reset, has_more: false,
      events: recording.rows.filter(row => row.seq <= through && (reset || row.seq > after)).map(row => ({...row, run_id: currentRun}))}});
  });
  await page.addInitScript(() => addEventListener('DOMContentLoaded', () => {
    window.rereviewNonce = Math.random(); window.rereviewAnnouncements = []; window.rereviewVisual = [];
    const target = document.querySelector('#announcements');
    new MutationObserver(() => { if (target.textContent) window.rereviewAnnouncements.push(target.textContent); })
      .observe(target, {childList: true, subtree: true});
    const speaker = document.querySelector('#match-speaker');
    new MutationObserver(() => {
      if (['SPECTRA', 'PYRA', 'FLUX'].includes(speaker.textContent)) {
        window.rereviewVisual.push({run: document.querySelector('#run-id').textContent, role: speaker.textContent});
      }
    }).observe(speaker, {childList: true, subtree: true});
  }));
  await page.reload();
  await page.waitForFunction(() => window.rereviewAnnouncements.length === 1);
  await page.locator('.bubble.speaking').waitFor();
  const nonce = await page.evaluate(() => window.rereviewNonce);
  through = group[0].seq - 1;
  await page.locator('#journal-seq').filter({hasText: new RegExp('^' + through + '$')}).waitFor();
  through = group.at(-1).seq;
  await page.locator('#journal-seq').filter({hasText: new RegExp('^' + through + '$')}).waitFor();
  assert.equal(await page.evaluate(() => window.rereviewAnnouncements.length), 1);
  rejectNext = true; currentRun = 'rereview-run-b';
  await page.waitForFunction(() => document.querySelector('#run-id').textContent.includes('rereview-run-b'));
  await page.waitForFunction(() => window.rereviewAnnouncements.length === 2);
  assert.equal(await page.evaluate(() => window.rereviewNonce), nonce, 'No document reload');
  assert.equal(rejected, 1); assert.ok(reacquired >= 2);
  assert.equal(await page.locator('#transcript article').count(), 3);
  assert.equal(await page.locator('.bubble.speaking').getAttribute('data-bubble'), group[0].role);
  await page.waitForFunction(() => window.rereviewVisual.filter(item => item.run.includes('rereview-run-b')).length === 3,
    null, {timeout: 35000});
  await page.waitForFunction(() => document.querySelector('#match-speaker').textContent === 'No one speaking', null, {timeout: 15000});
  const visual = await page.evaluate(() => window.rereviewVisual.filter(item => item.run.includes('rereview-run-b')).map(item => item.role));
  assert.deepEqual(visual, group.map(line => line.role));
  assert.equal(await page.evaluate(() => window.rereviewAnnouncements.length), 2);
  await writeFile(join(output, 'r3-reacquisition-observations.json'), JSON.stringify({
    forbiddenResponses: rejected, statusRequests: reacquired, reloaded: false,
    newRunVisualRoles: visual, totalDomAnnouncements: 2, transcriptEntries: 3,
  }, null, 2));
});

let followupTwoRoute;
async function genuineTwoRouteRecording() {
  if (!followupTwoRoute) followupTwoRoute = (async () => {
    let file = process.env.PARALLAX_TEST_TWO_ROUTE_RECORDING;
    if (!file) {
      const directory = await mkdtemp(join(output, 'followup-two-route-'));
      const path = join(directory, 'match');
      runPython(['-m', 'parallax_relay.realtime', '--offline', 'two-route', '--viable-route', 'right', '--out', path]);
      file = join(path, 'events.jsonl');
    }
    return {file, rows: (await readFile(file, 'utf8')).trim().split('\n').map(JSON.parse)};
  })();
  return followupTwoRoute;
}

test('Follow-up 1 reconnect announces a conversation completed after attachment', {timeout: 60000}, async t => {
  const recording = await genuineTwoRouteRecording();
  const group = recording.rows.filter(row => row.window === 1 && row.phase === 'broadcast' && row.kind === 'dialogue');
  const close = recording.rows.find(row => row.window === 1 && row.phase === 'broadcast' && row.kind === 'phase_closed');
  const later = recording.rows.filter(row => row.window === 2 && row.phase === 'broadcast' && row.kind === 'dialogue');
  const laterClose = recording.rows.find(row => row.window === 2 && row.phase === 'broadcast' && row.kind === 'phase_closed');
  assert.equal(group.length, 2); assert.ok(close && later.length && laterClose);
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  const info = await page.evaluate(async () => (await (await fetch('/api/status')).json()));
  let through = group.at(-1).seq, unavailable = false;
  await page.route('**/api/status', route => route.fulfill({json: {...info, status: 'running'}}));
  await page.route('**/api/events?after=*', route => {
    if (unavailable) return route.fulfill({json: {}});
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    const reset = after > through;
    return route.fulfill({json: {run_id: info.run_id, cursor: through, reset, has_more: false,
      events: recording.rows.filter(row => row.seq <= through && (reset || row.seq > after))
        .map(row => ({...row, run_id: info.run_id}))}});
  });
  await page.evaluate(() => {
    for (const key of ['parallax-announcement-receipts', 'parallax-announcement-baseline', 'parallax-speech-receipt']) sessionStorage.removeItem(key);
  });
  await page.addInitScript(() => addEventListener('DOMContentLoaded', () => {
    window.followupAnnouncements = []; window.followupVisual = [];
    const live = document.querySelector('#announcements');
    new MutationObserver(() => { if (live.textContent) window.followupAnnouncements.push(live.textContent); })
      .observe(live, {childList: true, subtree: true});
    new MutationObserver(() => {
      const line = document.querySelector('.bubble.speaking .bubble-message')?.textContent;
      if (line && window.followupVisual.at(-1) !== line) window.followupVisual.push(line);
    }).observe(document.querySelector('#bubbles'), {attributes: true, attributeFilter: ['class'], subtree: true});
  }));
  await page.reload();
  await page.locator('#journal-seq').filter({hasText: new RegExp('^' + through + '$')}).waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('parallax-announcement-baseline')).seq), through);
  assert.equal(await page.locator('#transcript article').count(), 2);
  assert.equal(await page.evaluate(() => window.followupAnnouncements.length), 0);
  unavailable = true;
  await page.locator('#connection').filter({hasText: /Reconnecting/}).waitFor();
  through = close.seq; unavailable = false;
  await page.locator('#journal-seq').filter({hasText: new RegExp('^' + through + '$')}).waitFor();
  await page.waitForFunction(() => window.followupAnnouncements.length === 1);
  const announcement = await page.evaluate(() => window.followupAnnouncements[0]);
  assert.ok(group.every(line => announcement.includes(line.text)));
  assert.ok(announcement.indexOf(group[0].text) < announcement.indexOf(group[1].text));
  assert.equal(await page.locator('#transcript article').count(), 2);
  // Finish both original turns before this completed-conversation rewind.
  // The separate held-caption rewind test covers preserving in-flight lines.
  await page.waitForFunction(() => window.followupVisual.length >= 2 &&
    !document.querySelector('.bubble.speaking'));
  assert.deepEqual(await page.evaluate(() => window.followupVisual),group.map(row => row.text));
  through = group[0].seq - 1;
  await page.locator('#journal-seq').filter({hasText: new RegExp('^' + through + '$')}).waitFor();
  const visualBefore = await page.evaluate(() => window.followupVisual.length);
  through = close.seq;
  await page.locator('#journal-seq').filter({hasText: new RegExp('^' + through + '$')}).waitFor();
  await page.waitForTimeout(700);
  assert.equal(await page.evaluate(() => window.followupAnnouncements.length), 1);
  assert.equal(await page.evaluate(() => window.followupVisual.length), visualBefore);
  assert.equal(await page.locator('.bubble.speaking').count(), 0);
  through = laterClose.seq;
  await page.locator('#journal-seq').filter({hasText: new RegExp('^' + through + '$')}).waitFor();
  await page.waitForFunction(() => window.followupAnnouncements.length === 2);
  assert.ok((await page.evaluate(() => window.followupAnnouncements[1])).includes(later[0].text));
  await writeFile(join(output, 'followup-reconnect.json'), JSON.stringify({
    firstDialogueSequences: group.map(row => row.seq), closureSequence: close.seq,
    initialTranscriptEntries: 2, initialAnnouncements: 0, afterReconnect: 1,
    afterSameRunRebuild: 1, duplicateVisualAfterRebuild: 0,
    laterDialogueSequences: later.map(row => row.seq), laterClosureSequence: laterClose.seq,
    afterLaterConversation: 2,
  }, null, 2));
});

test('Follow-up 2 latest recording selection wins against earlier reads', {timeout: 60000}, async t => {
  const raised = await genuinePublicRecording(), twoRoute = await genuineTwoRouteRecording();
  const raisedBytes = await readFile(raised.file), twoRouteBytes = await readFile(twoRoute.file);
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.locator('.recording-picker summary').click();
  await page.evaluate(() => {
    const read = File.prototype.text;
    const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    window.followupInputClears = [];
    Object.defineProperty(HTMLInputElement.prototype, 'value', {...value, set(next) {
      if (this.id === 'replay-file') window.followupInputClears.push(next);
      return value.set.call(this, next);
    }});
    File.prototype.text = function() {
      if (!this.name.startsWith('older-')) return read.call(this);
      const file = this;
      return new Promise((resolve, reject) => {
        window.followupRead = {
          resolve: () => read.call(file).then(resolve, reject),
          reject: () => reject(Error('Older read failed')),
        };
      });
    };
  });
  const observations = [];
  for (const outcome of ['resolve', 'reject']) {
    await page.evaluate(() => { window.followupRead = null; });
    await page.locator('#replay-file').setInputFiles({name: 'older-raised.jsonl', mimeType: 'application/x-ndjson', buffer: raisedBytes});
    await page.waitForFunction(() => window.followupRead !== null);
    await page.locator('#replay-file').setInputFiles({name: 'newer-two-route.jsonl', mimeType: 'application/x-ndjson', buffer: twoRouteBytes});
    await page.locator('#replay-feedback').filter({hasText: /Loaded public events/}).waitFor();
    await page.locator('#replay-label').filter({hasText: new RegExp('^Event 1 of ' + twoRoute.rows.length + '$')}).waitFor();
    if (outcome === 'reject') {
      await page.locator('#replay-position').fill('12');
      await page.locator('#replay-position').dispatchEvent('input');
    }
    const sample = () => page.evaluate(() => ({run: document.querySelector('#run-id').textContent,
      room: document.querySelector('#scene-heading').textContent, position: document.querySelector('#replay-label').textContent,
      feedback: document.querySelector('#replay-feedback').textContent, input: document.querySelector('#replay-file').value,
      clears: window.followupInputClears.length}));
    const before = await sample();
    assert.equal(before.run, 'Run ' + twoRoute.rows[0].run_id);
    await page.evaluate(outcome => window.followupRead[outcome](), outcome);
    await page.waitForTimeout(400);
    const after = await sample();
    assert.deepEqual(after, before, 'Stale read must not change the current selection or viewer');
    observations.push({outcome, before: {run: before.run, room: before.room, position: before.position, clears: before.clears},
      after: {run: after.run, room: after.room, position: after.position, clears: after.clears}});
  }
  assert.equal(await page.locator('#transcript article').count(), 2, 'Retained recording remains seekable');
  await writeFile(join(output, 'followup-file-selection.json'), JSON.stringify(observations, null, 2));
});

test('Follow-up 3 natural EOF announces only newly encountered released dialogue', {timeout: 60000}, async t => {
  const recording = await genuineTwoRouteRecording();
  const group = recording.rows.filter(row => row.window === 1 && row.phase === 'broadcast' && row.kind === 'dialogue');
  const close = recording.rows.find(row => row.window === 1 && row.phase === 'broadcast' && row.kind === 'phase_closed');
  assert.equal(group.length, 2); assert.ok(close);
  const origin = await server(t, 'reactive');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.clock.install();
  await page.locator('.recording-picker summary').click();
  await page.evaluate(() => {
    window.followupAnnouncements = [];
    const live = document.querySelector('#announcements');
    new MutationObserver(() => { if (live.textContent) window.followupAnnouncements.push(live.textContent); })
      .observe(live, {childList: true, subtree: true});
  });
  const loadPrefix = async through => {
    const rows = recording.rows.filter(row => row.seq <= through);
    await page.locator('#replay-file').setInputFiles({name: 'public-prefix.jsonl', mimeType: 'application/x-ndjson',
      buffer: Buffer.from(rows.map(JSON.stringify).join('\n'))});
    await page.locator('#replay-feedback').filter({hasText: /Loaded public events/}).waitFor();
  };
  await loadPrefix(group.at(-1).seq);
  await page.evaluate(() => { window.followupAnnouncements = []; });
  await page.getByRole('button', {name: 'Play recording'}).click();
  await advanceReplayClock(page, Math.ceil(group.at(-1).wall_seconds * 1000 + 200), 'two-line EOF');
  assert.match(await page.locator('#replay-label').textContent(), new RegExp('^Event ' + group.at(-1).seq + ' of ' + group.at(-1).seq + '$'));
  assert.equal(await page.locator('#transcript article').count(), 2);
  let announcements = await page.evaluate(() => window.followupAnnouncements);
  assert.equal(announcements.length, 1, 'Natural EOF publishes the released group once');
  assert.ok(group.every(line => announcements[0].includes(line.text)));
  assert.ok(announcements[0].indexOf(group[0].text) < announcements[0].indexOf(group[1].text));
  await page.locator('#replay-position').fill(String(group[0].seq));
  await page.locator('#replay-position').dispatchEvent('input');
  await page.evaluate(() => { window.followupAnnouncements = []; });
  await page.getByRole('button', {name: 'Play recording'}).click();
  await advanceReplayClock(page, 250, 'seek into EOF conversation');
  announcements = await page.evaluate(() => window.followupAnnouncements);
  assert.equal(announcements.length, 1);
  assert.equal(announcements[0].includes(group[0].text), false);
  assert.equal(announcements[0].includes(group[1].text), true);
  await loadPrefix(close.seq);
  await page.evaluate(() => { window.followupAnnouncements = []; });
  await page.getByRole('button', {name: 'Play recording'}).click();
  await advanceReplayClock(page, Math.ceil(close.wall_seconds * 1000 + 800), 'closed group at EOF');
  assert.equal(await page.evaluate(() => window.followupAnnouncements.length), 1, 'Previously announced group is not repeated');
  await writeFile(join(output, 'followup-eof.json'), JSON.stringify({
    firstDialogueSequences: group.map(row => row.seq), eofSequence: group.at(-1).seq,
    transcriptEntries: 2, fullPlaybackDeliveries: 1, seekPosition: group[0].seq,
    afterSeekDeliveredSequences: [group[1].seq], alreadyClosedDeliveries: 1,
  }, null, 2));
});


test('Phase 3 manual budget, released movement, sparse replay and invalid replacement', {timeout: 45000}, async t => {
  const origin = await server(t, 'manual');
  const page = await pageFor(t, origin, {width: 1280, height: 850});
  await page.locator('#start').click();
  const editor = role => page.locator('[data-editor="' + role + '"]');
  const spectra = editor('SPECTRA');
  await spectra.locator('[data-submit]:enabled').waitFor();
  const plan = [{kind:'RUN', direction:1, ticks:60, jump:10}, {kind:'WALK', direction:1, ticks:30},
    {kind:'VENT'}, {kind:'COLLECT'}, {kind:'WALK', direction:-1, ticks:15},
    {kind:'WAIT', ticks:5}, {kind:'BRAKE', ticks:5}, {kind:'WAIT', ticks:3}];
  await configure(spectra, plan);
  assert.equal(await spectra.locator('[data-add]').isDisabled(), true);
  assert.match(await spectra.locator('[data-points]').textContent(), /8.8 slots .*0 AP remaining .*120.120 ticks/);
  await configure(editor('PYRA'), [{kind:'VENT'}, {kind:'WALK', direction:1, ticks:18}, {kind:'EMERGENCY_STOP'}]);
  await configure(editor('FLUX'), [{kind:'REROUTE'}, {kind:'RUN', direction:1, ticks:20}, {kind:'BRAKE', ticks:4}]);
  await page.evaluate(() => {
    window.gaits = new Set();
    for (const robot of document.querySelectorAll('[data-robot]')) {
      new MutationObserver(() => window.gaits.add(robot.dataset.motion))
        .observe(robot, {attributes:true, attributeFilter:['data-motion']});
    }
  });
  for (const role of ['SPECTRA', 'PYRA', 'FLUX']) await editor(role).locator('[data-submit]').click();
  await page.waitForFunction(() => document.querySelector('#stage').dataset.tick === '120');
  const rows = await events(page);
  const start = rows.find(row => row.kind === 'window_started');
  assert.equal(start.plans.SPECTRA.length, 8);
  assert.equal(start.plans.PYRA.at(-1).kind, 'EMERGENCY_STOP');
  const gaits = await page.evaluate(() => [...window.gaits]);
  for (const name of ['run','walk','brake']) assert.ok(gaits.includes(name), JSON.stringify(gaits));
  assert.match(await page.locator('#released-plans').textContent(), /Emergency stop/);
  await page.locator('.recording-picker summary').click();
  const load = events => page.locator('#replay-file').setInputFiles({name:'public.jsonl',
    mimeType:'application/x-ndjson', buffer:Buffer.from(events.map(JSON.stringify).join('\n'))});
  await load(rows);
  await page.locator('#replay-feedback').filter({hasText:'Loaded public'}).waitFor();
  const state = rows.filter(r => r.kind === 'state');
  const air = state.find(r => !r.world.robots.SPECTRA.grounded);
  const grounded = state.find(r => r.tick > air.tick && r.world.robots.SPECTRA.grounded &&
    r.world.robots.SPECTRA.pose !== 'landing');
  await load([rows[0], air, grounded]);
  await page.locator('#transition-details:visible').waitFor();
  assert.match(await page.locator('#transition-details').textContent(), /SPECTRA.*landing time/);
  await page.locator('#replay-position').fill('3');
  await page.locator('#replay-position').dispatchEvent('input');
  assert.equal(await page.locator('#stage').getAttribute('data-tick'), String(grounded.tick));
  await load([{...rows[0], max_commands:99}, air]);
  await page.locator('#replay-feedback').filter({hasText:'Invalid'}).waitFor();
  assert.equal(await page.locator('#stage').getAttribute('data-tick'), String(grounded.tick));
  await writeFile(join(output,'phase-3-dom.json'), JSON.stringify({gaits, air:air.tick, grounded:grounded.tick}));
});

function reviewLandingRecording(sparse, reverse = false) {
  const roles = ['SPECTRA', 'PYRA', 'FLUX'];
  const movement = {version: 'momentum-v1', walk: 8, run: 16, acceleration: 2, coast: 1, braking: 4, air_control: 1};
  const pose = (index, tick, grounded, vy, kind) =>
    ({x: 256 + index * 360 + (tick - 9) * 16, y: grounded ? 0 : 10,
      vx: 16, vy, facing: 1, grounded, pose: kind, motion: 'RUN'});
  const state = (tick, wall_seconds, grounded, vy, kind) =>
    ({kind: 'state', tick, wall_seconds, world: {tick, robots: Object.fromEntries(
      roles.map((role, index) => [role, pose(index, tick, grounded, vy, kind)]))}});
  const rows = [
    {kind: 'match', tick: 0, wall_seconds: 0, mode: 'reactive', room: 'Raised Span',
      movement, max_commands: 8, action_points: 12, window_ticks: 120},
    ...(reverse ? [{kind: 'window_started', tick: 1, start_tick: 1, wall_seconds: .05,
      plans: {SPECTRA: [{kind: 'RUN', ticks: 10, direction: 1, jump_at: 0},
        {kind: 'RUN', ticks: 12, direction: -1, jump_at: null}]}}] : []),
    state(9, .1, false, -13, 'descent'),
    ...(sparse ? [] : [state(10, .25, true, 0, 'landing')]),
    ...roles.map((role, index) => ({kind: 'consequence', event_kind: 'landing', role, text: role + ' landed.',
      ...pose(index, 10, true, 0, 'landing'), impact: 14, tick: 10, wall_seconds: .25})),
    state(13, .3, true, 0, 'walk'),
    state(50, 1, true, 0, 'walk'),
  ];
  if (reverse) Object.assign(rows.at(-2).world.robots.SPECTRA, {x: 308, vx: 10});
  return rows.map((row, index) => JSON.stringify({...row, seq: index + 1, window: 0, run_id: 'phase-3-landing-review'}))
    .join('\n');
}

for (const [name, sparse, reverse] of [
  ['keeps recovery during the same run', false, false],
  ['uses confirmed sparse landings', true, false],
  ['interrupts landing for a new run of the same kind', false, true],
]) {
  test('Phase 3 review replay ' + name,
    {timeout: 25000}, async t => {
      const origin = await server(t, 'reactive');
      const page = await pageFor(t, origin, {width: 1280, height: 850});
      await page.locator('#connection').filter({hasText: /^Connected$/}).waitFor();
      const start = new Date('2026-01-01T00:00:00Z');
      await page.clock.install({time: start});
      await page.clock.pauseAt(new Date(+start + 1000));
      await page.locator('.recording-picker summary').click();
      const recording = reviewLandingRecording(sparse, reverse);
      await page.locator('#replay-file').setInputFiles({
        name: sparse ? 'sparse-landing.jsonl' : 'sampled-landing.jsonl',
        mimeType: 'application/x-ndjson', buffer: Buffer.from(recording),
      });
      await page.locator('#replay-feedback').filter({hasText: 'Loaded public'}).waitFor();
      await page.evaluate(async () => {
        await Promise.all(['spectra', 'pyra', 'flux'].map(role => {
          const image = new Image();
          image.src = '/art/animations/sheets/' + role + '-motion.png';
          return image.decode();
        }));
      });
      const reading = () => page.locator('[data-robot]').evaluateAll(robots =>
        Object.fromEntries(robots.map(robot => [robot.dataset.robot, {pose: robot.dataset.motion,
          x: Number(robot.dataset.x), y: Number(robot.dataset.y)}])));
      await page.getByRole('button', {name: 'Play recording'}).click();
      await advanceReplayClock(page, 268, 'impact');
      const impact = await reading();
      for (const [index, role] of ['SPECTRA', 'PYRA', 'FLUX'].entries()) {
        assert.deepEqual(impact[role], {pose: 'land', x: 272 + index * 360, y: 0});
      }
      await advanceReplayClock(page, 58, 'moving after impact');
      const moving = await reading();
      assert.equal(await page.locator('#stage').getAttribute('data-tick'), '13');
      if (reverse) {
        assert.deepEqual(moving.SPECTRA, {pose: 'run', x: 308, y: 0});
        assert.equal(await page.locator('[data-robot=SPECTRA]').getAttribute('data-facing'), '1');
        assert.equal(moving.PYRA.pose, 'land');
        assert.equal(moving.FLUX.pose, 'land');
        await writeFile(join(output, 'phase-3-review-run-boundary.json'), JSON.stringify({impact, moving}, null, 2));
        return;
      }
      assert.ok(Object.values(moving).every(robot => robot.pose === 'land'), JSON.stringify(moving));
      await page.getByRole('button', {name: 'Pause recording'}).click();
      await advanceReplayClock(page, 1000, 'paused on landing');
      assert.deepEqual(await reading(), moving);
      await page.getByRole('button', {name: 'Play recording'}).click();
      await advanceReplayClock(page, 86, 'landing recovery');
      const recovery = await reading();
      assert.ok(Object.values(recovery).every(robot => robot.pose === 'recover'), JSON.stringify(recovery));
      const name = sparse ? 'phase-3-review-sparse' : 'phase-3-review-running';
      await page.locator('#stage-viewport').screenshot({path: join(output, name + '.png')});
      await advanceReplayClock(page, 220, 'end of recovery');
      const resumed = await reading();
      assert.ok(Object.values(resumed).every(robot => robot.pose === 'run'), JSON.stringify(resumed));
      await page.locator('#replay-position').fill(sparse ? '5' : '6');
      await page.locator('#replay-position').dispatchEvent('input');
      assert.ok(Object.values(await reading()).every(robot => robot.pose === 'run'), 'Historical landing stays quiet');
      await writeFile(join(output, name + '.json'), JSON.stringify({impact, moving, recovery, resumed}, null, 2));
    });
}

// Public imported fixtures isolate visual attention from player intent and real-time polling.
test('Phase 4 listener handoffs follow the active caption and yield to movement', {timeout:60000}, async t => {
  const page = await pageFor(t, await server(t,'reactive'), {width:1280, height:850});
  await page.locator('#connection').filter({hasText:/^Connected$/}).waitFor();
  const start = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({time:start});
  await page.clock.pauseAt(new Date(+start + 1000));
  await page.locator('.recording-picker summary').click();
  const play = async rows => {
    const buffer = Buffer.from(rows.map((event, i) => JSON.stringify({
      tick:0, window:1, wall_seconds:0, ...event, run_id:'attention', seq:i+1,
    })).join('\n'));
    await page.locator('#replay-file').setInputFiles({name:'look.jsonl', mimeType:'application/x-ndjson', buffer});
    await page.waitForFunction(() => document.querySelector('#replay-position').value === '1' &&
      document.querySelector('#replay-feedback').textContent.startsWith('Loaded public'));
    if (rows[0].movement) await page.evaluate(() => Promise.all(['spectra', 'pyra', 'flux'].map(role => {
      const sheet = new Image();
      sheet.src = '/art/animations/sheets/' + role + '-motion.png';
      return sheet.decode();
    })));
    await page.evaluate(() => document.querySelector('#replay-play').click());
  };
  const actors = () => page.locator('[data-robot]').evaluateAll(nodes => Object.fromEntries(nodes.map(el => {
    const {robot,attention,gaze,speaking,acknowledging,motion,x,y} = el.dataset;
    const art = el.querySelector('.robot-art');
    const direction = Math.sign(new DOMMatrix(getComputedStyle(art).transform).a);
    return [robot,{attention,gaze,speaking,acknowledging,motion,direction,x,y}];
  })));
  const discussion = speechRoles.map(role => ({kind:'dialogue', role, text:'Ready.', phase:'broadcast', wall_seconds:.1}));
  const poses = {SPECTRA:'optical', PYRA:'posture', FLUX:'antenna'};
  for (const positions of [[512,1280,2048],[2048,1280,512]]) {
    await play([{kind:'match',mode:'reactive'}, {kind:'state', world:speechWorld(positions)}, ...discussion]);
    await page.clock.runFor(100);
    for (const [index,speaker] of speechRoles.entries()) {
      await page.clock.runFor(250);
      const cast = await actors();
      assert.equal(await page.locator('#match-speaker').textContent(),speaker);
      assert.deepEqual(speechRoles.filter(r => cast[r].speaking === 'true'),[speaker]);
      for (const [i,listener] of speechRoles.entries()) {
        if (listener === speaker) continue;
        const direction = Math.sign(positions[index] - positions[i]);
        assert.equal(cast[listener].attention,'speaker');
        assert.equal(cast[listener].gaze,direction < 0 ? 'left' : 'right');
        assert.equal(cast[listener].direction,direction);
        assert.equal(cast[listener].acknowledging,poses[listener]);
      }
      await page.clock.runFor(1750);
    }
    await page.clock.runFor(300);
    for (const actor of Object.values(await actors())) {
      assert.equal(actor.attention,'forward');
      assert.ok(!actor.acknowledging);
    }
  }
  await page.setViewportSize({width:390,height:844});
  for (const edge of [0,3072]) {
    await play([{kind:'match',mode:'reactive'}, {kind:'state',world:speechWorld([edge,edge,edge])}, ...discussion]);
    await page.clock.runFor(2390);
    assert.equal(await page.locator('#match-speaker').textContent(),'PYRA');
    const badges = await page.locator('.attention-mark:visible').evaluateAll(nodes => nodes.map(node => {
      const {left,right,top,bottom} = node.getBoundingClientRect();
      return {text:node.textContent,left,right,top,bottom};
    }));
    for (const role of speechRoles) assert.ok(badges.some(b=>b.text.includes(role)),role + ' at ' + edge);
    for (const [i,b] of badges.entries()) {
      assert.ok(b.left >= 0 && b.right <= 390);
      for (const other of badges.slice(i+1)) assert.ok(b.right <= other.left || other.right <= b.left ||
        b.bottom <= other.top || other.bottom <= b.top,JSON.stringify(badges));
    }
  }
  await page.setViewportSize({width:1280,height:850});
  const aligned = speechWorld([512,512,512]);
  aligned.robots.PYRA.y = 256;
  await play([{kind:'match',mode:'reactive'}, {kind:'state',world:aligned}, ...discussion]);
  await page.clock.runFor(360);
  const initial = await actors();
  assert.equal(initial.PYRA.gaze,'down');
  assert.equal(initial.FLUX.gaze,'neutral');
  await page.clock.runFor(2000);
  assert.equal((await actors()).SPECTRA.gaze,'up');

  const landing = reviewLandingRecording(false).split('\n').map(JSON.parse);
  const resting = speechWorld([512,1024,1536]);
  for (const robot of Object.values(resting.robots)) robot.motion = 'WAIT';
  await play([landing[0], discussion[0], ...landing.slice(1),
    {kind:'state',tick:60,wall_seconds:1.2,world:{...resting,tick:60}}]);
  await page.clock.runFor(268);
  const interrupted = (await actors()).PYRA;
  assert.equal(interrupted.motion,'land',JSON.stringify(interrupted));
  assert.equal(interrupted.x,'632');
  assert.equal(interrupted.y,'0');
  assert.equal(interrupted.direction,1);
  assert.ok(!interrupted.acknowledging);
  await page.clock.runFor(1250);
  const returned = (await actors()).PYRA;
  assert.equal(returned.gaze,'left');
  assert.ok(!returned.acknowledging, 'No replay of a missed acknowledgment');

  // Both motor operations can arrive after a same-tick idle WAIT sample.
  // Public contacts must keep the operators facing the machine for the effect.
  const controls = speechWorld([256,768,1024]);
  for (const actor of Object.values(controls.robots)) actor.motion = 'WAIT';
  const operations = ['vented','rerouted'].map((event_kind,i) => ({
    kind:'consequence', event_kind, role:speechRoles[i+1], text:'Motor contact.',
    ...controls.robots[speechRoles[i+1]],tick:1,wall_seconds:.4,
  }));
  await play([landing[0],{kind:'state',tick:1,world:controls},discussion[0],...operations]);
  await page.clock.runFor(350);
  const before = await actors();
  for (const role of ['PYRA','FLUX']) assert.equal(before[role].gaze,'left');
  await page.clock.runFor(180);
  const operating = await actors();
  for (const role of ['PYRA','FLUX']) {
    assert.equal(operating[role].direction,1);
    assert.equal(operating[role].attention,'forward');
    assert.equal(operating[role].x,before[role].x);
    assert.equal(operating[role].y,before[role].y);
    assert.ok(!operating[role].acknowledging);
  }
  await page.clock.runFor(950);
  const idle = await actors();
  for (const role of ['PYRA','FLUX']) {
    assert.equal(idle[role].gaze,'left');
    assert.ok(!idle[role].acknowledging);
  }

  // Give a moving speaker both sides of a listener and cross the neutral band.
  // Then interrupt PYRA with busy poses, comparing the actual mark and art transform.
  const samples = [
    [512,{}],[992,{}],[1056,{}],[1536,{}],
    [512,{motion:'WALK',pose:'walk',vx:8}], [512,{motion:'RUN',pose:'walk',vx:16}],
    [512,{motion:'BRAKE',vx:12}], [512,{motion:'WAIT',vx:11}],
    [512,{motion:'RUN',vx:0}], [512,{motion:'REROUTE'}],
    [512,{motion:'RUN',pose:'ascent',grounded:false,y:32,vy:8}], [512,{}],
  ];
  const events = samples.map(([x,pose],i) => {
    const world = speechWorld([x,1024,2048]);
    world.tick = i+1;
    Object.assign(world.robots.PYRA,{motion:'WAIT'},pose);
    if (i>0 && i<4) Object.assign(world.robots.SPECTRA,{motion:'RUN',vx:16,pose:'walk'});
    return {kind:'state',world,tick:world.tick,wall_seconds:i/8};
  });
  await play([landing[0],events[0],discussion[0],...events.slice(1)]);
  for (const [i,[,pose]] of samples.entries()) {
    await page.clock.runFor(i === 0 ? 115 : 125);
    const subject = (await actors()).PYRA;
    if (i < 4) {
      assert.equal(subject.gaze,['left','neutral','neutral','right'][i]);
    } else if (i < samples.length-1) {
      assert.equal(subject.attention,'forward',JSON.stringify(subject));
      assert.equal(subject.direction,1);
      assert.equal(subject.x,'1024');
      assert.equal(subject.y,String(pose.y ?? 0));
      assert.ok(!subject.acknowledging);
    } else {
      assert.equal(subject.gaze,'left');
      assert.ok(!subject.acknowledging);
    }
  }
});

test('Phase 4 announces a new release in the exposed live region inside the reader', {timeout:30000}, async t => {
  const page = await pageFor(t, await server(t,'reactive'), {width:390,height:844});
  await page.locator('#connection').filter({hasText:/^Connected$/}).waitFor();
  const start = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({time:start});
  await page.clock.pauseAt(new Date(+start + 1000));
  await page.locator('.recording-picker summary').click();
  const rows = [{kind:'match',mode:'reactive'}, {kind:'state',world:speechWorld([512,768,1024])}];
  for (const [index,role] of speechRoles.entries()) {
    const phase = {window:index+1,phase:'broadcast',wall_seconds:index+.1};
    rows.push({...phase,kind:'phase_open'},{...phase,kind:'dialogue',role,text:'Signal ' + index},
      {...phase,kind:'phase_closed'});
  }
  const buffer = Buffer.from(rows.map((row,i) => JSON.stringify({seq:i+1,run_id:'accessible',window:0,
    tick:0,wall_seconds:0,...row})).join('\n'));
  await page.locator('#replay-file').setInputFiles({name:'signals.jsonl',mimeType:'application/x-ndjson',buffer});
  await page.locator('#replay-feedback').filter({hasText:'Loaded public'}).waitFor();
  const cdp = await page.context().newCDPSession(page);
  const exposed = async selector => {
    const {root} = await cdp.send('DOM.getDocument');
    const {nodeId} = await cdp.send('DOM.querySelector',{nodeId:root.nodeId,selector});
    const {nodes} = await cdp.send('Accessibility.getPartialAXTree',{nodeId,fetchRelatives:false});
    assert.equal(nodes[0].ignored,false,selector);
    assert.equal(nodes[0].properties.find(p => p.name === 'live')?.value.value,'polite');
  };
  await page.evaluate(() => {
    window.deliveries = [];
    for (const id of ['announcements','reader-announcements']) {
      const region = document.getElementById(id);
      new MutationObserver(() => {
        if (region.textContent) window.deliveries.push([id,region.textContent.match(/Signal \d/)?.[0]]);
      }).observe(region,{childList:true,subtree:true,characterData:true});
    }
    document.querySelector('#replay-play').click();
  });
  await page.clock.runFor(350);
  await exposed('#announcements');
  await page.locator('#read-speech').click();
  await page.clock.runFor(1000);
  await exposed('#reader-announcements');
  assert.equal(await page.locator('#speech-reader-text').textContent(),'Signal 0');
  await page.keyboard.press('Escape');
  await page.clock.runFor(1200);
  await exposed('#announcements');
  assert.deepEqual(await page.evaluate(() => window.deliveries),[
    ['announcements','Signal 0'],['reader-announcements','Signal 1'],['announcements','Signal 2'],
  ]);
});
