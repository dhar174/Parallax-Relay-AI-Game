import {Scene, ROLES, COLORS} from './scene.js';
import {Manual} from './manual.js';
import {StagePresentation} from './presentation.js';
import {MAX_RECORDING_BYTES, readRecording, replayTimeline, missingTransitions} from './replay.js';

const byId = id => document.getElementById(id);
const modeLabels = {
  reactive: 'Reactive offline controller', manual: 'Manual offline control', test: 'Offline HTTP adapter test',
  live: 'Live model run', baseline: 'Turn-based baseline · scripted offline',
  'two-route': 'Two-route offline playtest',
};
const roleNames = {SPECTRA: 'Optical', PYRA: 'Thermal', FLUX: 'Circuit'};
const phaseNames = {broadcast: 'Broadcast', negotiate: 'Negotiate', commit: 'Commit'};
const scene = new Scene(role => {
  setText('match-speaker', role || 'No one speaking');
  byId('match-speaker').style.color = COLORS[role] || '';
});
new StagePresentation(scene);
const manual = new Manual(post);
const feeds = new Map();
const groups = new Map();
const speechHistory = [];
const deliveredSpeech = new Set();
const speechReader = byId('speech-reader');
const readSpeech = byId('read-speech');
let speechIndex = -1;
const announced = new Set();
const announcementQueue = [];
const queuedAnnouncements = new Set();
const restoredAnnouncements = new Map();
let announcementRun = '', announcementBaseline = null;
const cards = new Map();
let token = null, runID = '', cursor = 0, mode = '', status = 'idle', phase = '', windowNumber = 0;
let discussion = null, routineCount = 0;
let dialogueTotal = 0, currentGroup = null, connected = false, startedHere = false;
let restoringSpeech = false, restoredSpeech = null;
let feedGeneration = 0, feedKey = '', imageURL = '', shownFeedLabel = '', announcementTimer = 0;
let controlPending = '', restartAvailable = false, roomID = '';
let recordingFailed = false, twoRoute = false, initialFramingSet = false, automaticFollow = false, cameraTouched = false;
let windowLimit = 0, skippedTicks = 0;
let awaitingReplies = false, heldRoles = [], lastBlock = '';
let replayActive = false, replayEvents = [], replaySchedule = [], replayIndex = 0;
let replayTimer = 0, replayStarted = null, replayStartTime = 0, replayElapsed = 0;
let replayAnnouncementsHeld = false, replaySelection = 0;
const teamList = new Intl.ListFormat('en');

function make(tag, parent, text = '') {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  parent.append(el);
  return el;
}

function setText(id, value) {
  const element = byId(id);
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function words(value) { return typeof value === 'string' ? value.replaceAll('_', ' ') : ''; }
function sourceLabel(data) {
  const source = typeof data === 'string' ? data : data?.source;
  const names = {reactive_local: 'reactive controller', manual: 'manual', offline_test_transport: 'offline HTTP test',
    scripted_fixture: 'scripted fixture', live_model: 'live model'};
  return [names[source] || words(source), data?.model].filter(item => typeof item === 'string' && item).join(' · ');
}

for (const role of ROLES) {
  const card = make('div', byId('team'));
  card.className = 'role-card';
  const portrait = make('span', card);
  portrait.className = 'portrait';
  portrait.setAttribute('aria-hidden', 'true');
  // The full master is always available, even when optional animation sheets are absent.
  portrait.style.backgroundImage = 'url("/art/' + role.toLowerCase() + '-idle.png")';
  portrait.style.backgroundSize = '118% auto'; portrait.style.backgroundPosition = '50% 43%';
  const title = make('div', card);
  make('div', title, role).className = 'role-name';
  const source = make('span', title, roleNames[role]);
  source.className = 'role-source';
  const ready = make('span', card, 'Pending');
  ready.className = 'readiness'; ready.dataset.ready = role;
  cards.set(role, {source, ready});
}

function setReady(role, disposition) {
  const ready = cards.get(role)?.ready;
  if (!ready) return;
  const state = ['ready', 'ok', 'accepted', 'sealed', 'valid'].includes(disposition) ? 'ready' : disposition === 'pending' ? 'pending' : 'fallback';
  ready.dataset.state = state;
  ready.textContent = state === 'ready' ? '✓ Ready' : state === 'pending' ? '· Pending' : '◇ Fallback';
  ready.setAttribute('aria-label', role + ' ' + state);
  ready.title = words(disposition);
  scene.setThinking(role, awaitingReplies && state === 'pending');
}

const illustratedFeeds = {SPECTRA: 'Optical', PYRA: 'Thermal Bloom', FLUX: 'Circuit Relief'};

function configure(data) {
  if (typeof data.mode === 'string') mode = data.mode;
  scene.configureMotion(data.movement?.version === 'momentum-v1');
  scene.baseline = mode === 'baseline';
  const relayWalk = ['two-route-relay-walk-v1', 'two-route-relay-walk-v2'].includes(data.room_version);
  twoRoute = mode === 'two-route' || data.room_version === 'two-route-physics-v1' || relayWalk;
  if (!initialFramingSet && data.room_version) {
    initialFramingSet = true;
    if (!cameraTouched) {
      const follow = relayWalk && matchMedia('(max-width: 600px)').matches ? 'SPECTRA' : '';
      if (follow || automaticFollow) {
        byId('stage-camera').value = follow || 'room';
        scene.setFraming(scene.presentation, follow || null);
      }
      automaticFollow = Boolean(follow);
    }
  }
  const picker = byId('sensor-select');
  for (const option of picker.options) {
    const role = option.value;
    if (!ROLES.includes(role)) continue;
    const name = illustratedFeeds[role] || roleNames[role] + ' feed';
    option.textContent = role + ' · ' + name;
  }
  setText('terrain-description', twoRoute ? 'Two bridges lead from the starting island to raised banks. FLUX can read which circuit is closed.' :
    scene.baseline ? 'A flat lane from columns 0 to 12. Powering the bridge connects columns 5–7.' :
    'A gap separates the banks at columns 5–7. Powering the bridge extends its deck at height zero. The far bank starts at column 7.5, half a tile higher.');
  setText('goal-description', twoRoute ? 'Follow the callout, cool and power that bridge, then collect its shard and reach its exit with all three robots.' :
    scene.baseline ? 'Unlock the exit and bring all three robots to extraction.' :
    'Power the bridge, recover the shard, then bring all three robots to the raised exit at column 12, grounded.');
  if (relayWalk) setText('goal-description', 'Power the bridge, recover the shard, service the exit relay together, and extract.');
  const room = typeof data.room === 'string' ? data.room : data.room?.name;
  if (room) {
    const label = /split.?span|dev.?bridge|(?:physical|physics).*bridge|bridge.*(?:room|v1)/i.test(room) ? 'The Split Span' : words(room);
    setText('scene-heading', label);
  }
  setText('source', modeLabels[mode] || words(mode) || 'Local match');
  byId('pacing').hidden = data.window_policy !== 'settle-6';
  if (!byId('pacing').hidden) {
    windowLimit = data.window_ticks;
    if (!byId('window-summary').textContent) setText('window-summary', 'Up to ' + windowLimit + ' ticks per window');
  }
  manual.configure(mode, data);
  for (const role of ROLES) {
    const source = data.sources?.[role] ?? data.players?.[role]?.source;
    if (source) cards.get(role).source.textContent = roleNames[role] + ' · ' + sourceLabel(source);
  }
  startControl();
}

function canPlayAgain() {
  return status === 'ended' && restartAvailable && mode !== 'manual';
}

function startControl() {
  const start = byId('start');
  const canStart = !replayActive && status === 'idle' && mode !== 'live';
  const canRestart = !replayActive && status !== 'idle' && restartAvailable;
  start.disabled = !connected || Boolean(controlPending) || !(canStart || canRestart);
  const label = controlPending || (canRestart ? (canPlayAgain() ? 'Play again' : 'Restart Match') :
    canStart ? 'Start match' :
    status === 'ended' ? 'Match ended' : status === 'running' ? 'Match running' : 'Waiting for launcher');
  if (start.firstChild.nodeValue !== label + ' ') start.firstChild.nodeValue = label + ' ';
  start.querySelector('span').hidden = !(canStart || canPlayAgain()) || Boolean(controlPending);
  byId('room-picker').hidden = !roomID || replayActive;
  byId('room-select').disabled = replayActive || !roomID || !connected || Boolean(controlPending) || status === 'running';
}

function connection(state) {
  if (byId('connection').dataset.state === state) return;
  connected = state === 'connected';
  byId('connection').dataset.state = state;
  updateMatchStatus();
  setText('connection', connected ? 'Connected' : state === 'connecting' ? 'Connecting' : 'Reconnecting');
  scene.setConnected(connected && status !== 'ended');
  manual.online = connected && !replayActive;
  manual.refresh();
  startControl();
}

async function request(path, options = {}) {
  const headers = {...options.headers};
  if (path !== '/api/status') headers['X-Relay-Token'] = token;
  const response = await fetch(path, {cache: 'no-store', ...options, headers});
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new Error(typeof body.error === 'string' ? body.error : 'Request failed (' + response.status + ').');
    error.status = response.status;
    throw error;
  }
  return response;
}

async function post(path, value) {
  const response = await request(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(value)});
  return response.json();
}

function clearFeed() {
  feedGeneration++;
  feedKey = ''; shownFeedLabel = '';
  const img = byId('sensor-image');
  img.removeAttribute('src'); img.alt = ''; img.hidden = true;
  byId('sensor-details').hidden = true;
  if (imageURL) { URL.revokeObjectURL(imageURL); imageURL = ''; }
}

function resizeSensorImage(enlarged) {
  const scroll = byId('sensor-scroll');
  scroll.classList.toggle('enlarged', enlarged);
  if (enlarged) scroll.tabIndex = 0;
  else {
    scroll.removeAttribute('tabindex');
    scroll.scrollLeft = 0;
  }
}

async function showFeed() {
  const role = byId('sensor-select').value;
  const illustration = illustratedFeeds[role];
  const spectator = role === 'SPECTATOR';
  byId('stage-viewport').hidden = byId('stage-controls').hidden = !spectator;
  byId('room-guide').hidden = !spectator;
  byId('sensor-view').hidden = spectator;
  const zoom = byId('sensor-zoom');
  zoom.hidden = !illustration;
  resizeSensorImage(Boolean(illustration) && zoom.getAttribute('aria-pressed') === 'true');
  scene.zoom.hidden = !spectator || !scene.usesManualPan();
  if (spectator) {
    if (feedKey || imageURL) clearFeed();
    scene.paint(true);
    return;
  }
  const sample = feeds.get(role);
  const viewKey = runID + '/' + role + '/';
  const key = viewKey + (sample?.window ?? '');
  if (key === feedKey) return;
  const scroll = byId('sensor-scroll');
  if (!feedKey.startsWith(viewKey)) clearFeed();
  feedKey = key;
  const generation = ++feedGeneration;
  if (!sample) { setText('sensor-caption', 'Waiting for a sampled ' + role + ' observation.'); return; }
  const feedName = illustration || roleNames[role] + ' feed';
  const label = role + ' · ' + feedName + ' · Player input · Window ' + sample.window + ' · Sampled at tick ' + sample.tick;
  setText('sensor-caption', shownFeedLabel ? shownFeedLabel + ' · Updating…' : 'Loading ' + label);
  let candidateURL = '';
  try {
    const response = await request('/api/feed/' + role + '/' + sample.window,
      {headers: {'X-Relay-Run-ID': runID}});
    const description = response.headers.get('X-Relay-Sensor-Description');
    const blob = await response.blob();
    if (generation !== feedGeneration) return;
    candidateURL = URL.createObjectURL(blob);
    const candidate = new Image();
    candidate.src = candidateURL;
    await candidate.decode();
    if (generation !== feedGeneration) return;

    const img = byId('sensor-image');
    const previousPan = scroll.scrollLeft;
    const previousURL = imageURL;
    img.alt = role + ' ' + feedName + ' player input for window ' + sample.window + (description ? '. ' + description : '');
    img.src = candidateURL;
    img.hidden = false;
    imageURL = candidateURL;
    candidateURL = '';
    if (previousURL) URL.revokeObjectURL(previousURL);
    shownFeedLabel = label;
    setText('sensor-caption', label);
    if (zoom.getAttribute('aria-pressed') === 'true' && illustration) scroll.scrollLeft = previousPan;
    const details = byId('sensor-details');
    details.hidden = !illustration || !description;
    if (!details.hidden) setText('sensor-details', description);
  } catch {
    if (generation === feedGeneration) {
      setText('sensor-caption', shownFeedLabel
        ? shownFeedLabel + ' · New image unavailable.'
        : label + ' · Image unavailable.');
    }
  } finally {
    if (candidateURL) URL.revokeObjectURL(candidateURL);
  }
}

function pumpAnnouncements() {
  if (announcementTimer || !announcementQueue.length || (replayActive && replayAnnouncementsHeld)) return;
  const item = announcementQueue.shift();
  queuedAnnouncements.delete(item.key);
  setText('announcements', item.text);
  announced.add(item.key);
  if (!replayActive) {
    try { sessionStorage.setItem('parallax-announcement-receipts', JSON.stringify({run_id: runID, keys: [...announced]})); }
    catch { /* Keep in-memory receipts if storage is unavailable. */ }
  }
  announcementTimer = setTimeout(() => { announcementTimer = 0; pumpAnnouncements(); }, 600);
}

function bindAnnouncementRun() {
  if (replayActive || !runID || announcementRun === runID) return;
  announced.clear(); announcementRun = runID; announcementBaseline = null;
  try {
    const receipt = JSON.parse(sessionStorage.getItem('parallax-announcement-receipts') || 'null');
    if (receipt?.run_id === runID && Array.isArray(receipt.keys)) {
      for (const key of receipt.keys) if (typeof key === 'string') announced.add(key);
    }
    const baseline = JSON.parse(sessionStorage.getItem('parallax-announcement-baseline') || 'null');
    if (baseline?.run_id === runID && Number.isSafeInteger(baseline.seq) && baseline.seq >= 0) {
      announcementBaseline = baseline.seq;
    }
  } catch { /* In-memory receipts continue to work for this page. */ }
}

function bindRun(nextRun) {
  if (runID && runID !== nextRun) deliveredSpeech.clear();
  runID = nextRun;
  bindAnnouncementRun();
}

function announceGroup(group, historical, eligibilitySeq = group?.lastSeq) {
  if (!group) return;
  if (historical) {
    if (!replayActive) {
      group.eligibilitySeq ??= eligibilitySeq;
      restoredAnnouncements.set(group.key, group);
    }
    return;
  }
  bindAnnouncementRun();
  const lines = replayActive ? group.replayLines.splice(0) : group.lines;
  if (!lines.length) return;
  const key = replayActive ? group.key + '/' + lines[0].seq + '-' + lines.at(-1).seq : group.key;
  if (announced.has(key) || queuedAnnouncements.has(key)) return;
  queuedAnnouncements.add(key);
  announcementQueue.push({key, text: group.title + '. ' + lines.map(line => replayActive ? line.text : line).join('. ')});
  pumpAnnouncements();
}

function updateSpeechNavigation() {
  byId('speech-previous').setAttribute('aria-disabled', String(speechIndex <= 0));
  byId('speech-next').setAttribute('aria-disabled', String(speechIndex >= speechHistory.length - 1));
}

function readMessage(index) {
  const entry = speechHistory[index];
  if (!entry) return;
  speechIndex = index;
  const label = byId('speech-reader-label');
  label.style.setProperty('--role-color', COLORS[entry.role]);
  label.textContent = entry.role + ' · ' + entry.title;
  const text = byId('speech-reader-text');
  text.textContent = entry.text;
  text.scrollTop = 0;
  updateSpeechNavigation();
}

readSpeech.addEventListener('click', () => {
  if (!speechHistory.length) return;
  readMessage(speechHistory.length - 1);
  speechReader.showModal();
});
byId('speech-previous').addEventListener('click', () => readMessage(speechIndex - 1));
byId('speech-next').addEventListener('click', () => readMessage(speechIndex + 1));

function dialogue(event, historical) {
  if (!ROLES.includes(event.role) || typeof event.text !== 'string' || !event.text.trim()) return;
  const stage = phaseNames[event.phase] ? event.phase : phase;
  const key = event.window + '/' + stage;
  if (currentGroup?.key !== key) announceGroup(currentGroup, historical, event.seq);
  let group = groups.get(key);
  if (!group) {
    const section = make('section', byId('transcript'));
    const title = 'Window ' + event.window + ' · ' + (phaseNames[stage] || 'Public dialogue');
    make('h3', section, title);
    group = {key, title, section, lines: [], replayLines: [], lastSeq: event.seq};
    groups.set(key, group);
  }
  currentGroup = group;
  const row = make('article', group.section);
  row.dataset.seq = event.seq; row.dataset.role = event.role; row.dataset.tick = event.tick;
  const label = make('div', row);
  label.className = 'log-meta';
  const speaker = make('b', label, event.role);
  speaker.style.setProperty('--role-color', COLORS[event.role]);
  label.append(document.createTextNode(' · Tick ' + event.tick + (event.source ? ' · ' + sourceLabel(event.source) : '')));
  make('p', row, event.text);
  const message = {role: event.role, text: event.text, title: group.title, seq: event.seq};
  speechHistory.push(message);
  readSpeech.disabled = false;
  if (speechReader.open) updateSpeechNavigation();
  group.lines.push(event.role + '. ' + event.text);
  if (replayActive && !historical) group.replayLines.push({seq: event.seq, text: event.role + '. ' + event.text});
  group.lastSeq = event.seq;
  if (group.lines.length === ROLES.length) announceGroup(group, historical, event.seq);
  setText('dialogue-count', ++dialogueTotal + (dialogueTotal === 1 ? ' message' : ' messages'));
  byId('dialogue-empty').hidden = true;
  if (restoringSpeech) {
    if (restoredSpeech?.key !== key) restoredSpeech = {key, messages: []};
    restoredSpeech.messages.push(message);
  } else enqueueSpeech(message);
}

function enqueueSpeech(message) {
  if (deliveredSpeech.has(message.seq)) return;
  if (!replayActive) {
    try {
      const previous = JSON.parse(sessionStorage.getItem('parallax-speech-receipt') || 'null');
      if (previous?.run_id === runID && Number.isSafeInteger(previous.seq) && previous.seq >= message.seq) return;
      sessionStorage.setItem('parallax-speech-receipt', JSON.stringify({run_id: runID, seq: message.seq}));
    } catch {
      // Some browser privacy settings disable storage; in-memory deduplication remains active.
    }
  }
  deliveredSpeech.add(message.seq);
  scene.queueSpeech(message);
}

function describeAction(action) {
  if (!action || typeof action.kind !== 'string') return 'Unavailable';
  if (action.kind === 'MOVE') return (action.direction === -1 || action.direction === 1) && Number.isInteger(action.steps)
    ? 'Move ' + (action.direction === -1 ? 'left' : 'right') + ' ' + action.steps + (action.steps === 1 ? ' tile' : ' tiles') : 'Unavailable';
  if (action.kind === 'RUN' || action.kind === 'WALK') return (action.direction === -1 || action.direction === 1) && Number.isInteger(action.ticks)
    ? (action.kind === 'RUN' ? 'Run ' : 'Walk ') + (action.direction === -1 ? 'left' : 'right') + ' for ' + action.ticks +
      ' ticks' + (action.jump_at == null ? '' : ', jump at +' + action.jump_at) : 'Unavailable';
  if (action.kind === 'BRAKE') return 'Brake for ' + action.ticks + ' ticks';
  if (action.kind === 'EMERGENCY_STOP') return 'Emergency stop (2 AP)';
  if (action.kind === 'WAIT') return Number.isInteger(action.ticks) ? 'Wait ' + action.ticks + (action.ticks === 1 ? ' tick' : ' ticks') : 'Wait';
  return ['JUMP', 'VENT', 'REROUTE', 'COLLECT', 'UNLOCK'].includes(action.kind) ? words(action.kind).toLowerCase() : 'Unavailable';
}

function released(event) {
  const details = byId('released-plans'), list = details.querySelector('ul');
  list.replaceChildren();
  const planMap = event.plans;
  if (planMap && typeof planMap === 'object') {
    for (const role of ROLES) {
      const plan = planMap[role];
      let label = event.automatic_braking?.includes(role)
        ? 'Automatic braking by host · ' + words(event.dispositions?.[role] || 'fallback') : 'Neutral';
      if (Array.isArray(plan) && plan.length) label = plan.map(describeAction).join(' → ');
      else if (plan && typeof plan.kind === 'string') label = describeAction(plan);
      make('li', list, role + ' · ' + label);
    }
  }
  details.hidden = !list.children.length;
  details.querySelector('summary').textContent = 'Released plans · Window ' + event.window + ' · Tick ' + (event.start_tick ?? event.tick);
}

function consequence(event) {
  if (typeof event.text !== 'string' || !event.text) return;
  if (event.event_kind === 'blocked') {
    const role = ROLES.includes(event.role) ? event.role : '';
    lastBlock = role && !event.text.startsWith(role + ' ') ? role + ' · ' + event.text : event.text;
  }
  const item = document.createElement('li');
  item.dataset.seq = event.seq; item.dataset.tick = event.tick; item.dataset.eventKind = event.event_kind || 'event';
  const meta = make('span', item, 'Window ' + event.window + ' · Tick ' + event.tick);
  meta.className = 'log-meta';
  make('p', item, event.text);
  byId('consequences').prepend(item);
  byId('events-empty').hidden = true;
  scene.contact(event);
}

function updateWorld(world) {
  if (!world) return;
  scene.setWorld(world);
  if (Number.isSafeInteger(world.tick)) setText('tick', world.tick);
  if (world.two_route) {
    const route = world.two_route.powered_route;
    setText('bridge', route === 'left' ? 'Left powered' : route === 'right' ? 'Right powered' : 'Both retracted');
  } else if (typeof world.bridge_powered === 'boolean') {
    setText('bridge', world.bridge_powered ? 'Powered' : 'Retracted');
  }
  if (typeof world.exit_unlocked === 'boolean') setText('exit-state', world.exit_unlocked ? 'Unlocked' : 'Locked');
}

function matchGoal(world) {
  if (world?.completed) return 'Team extracted';
  if (typeof world?.bridge_powered !== 'boolean') return 'Waiting for room state';
  if (!world.bridge_powered) return 'Power the bridge';
  if (!world.shard_collected) return 'Recover the shard';
  if (world.two_route?.relay && !world.two_route.relay.opened) return 'Service the exit relay';
  return world.exit_unlocked ? 'Reach extraction' : 'Unlock the exit';
}

function matchActivity() {
  if (!connected) return 'Waiting for the connection';
  if (status === 'ended') return 'Match ended';
  if (status === 'idle') return replayActive ? 'Before recording' : 'Ready to start';
  if (awaitingReplies) {
    const pending = ROLES.filter(role => cards.get(role).ready.dataset.state === 'pending');
    const task = phase === 'commit' ? 'action plans' : 'discussion replies';
    return pending.length ? 'Waiting for ' + task + ' from ' + teamList.format(pending) : 'Collecting ' + task;
  }
  if (phase === 'action') {
    if (!heldRoles.length) return 'Carrying out the released plans';
    if (scene.momentum && heldRoles.some(role => scene.world?.robots[role]?.vx)) {
      return teamList.format(heldRoles) + ' · waiting with passive coasting';
    }
    return teamList.format(heldRoles) + (heldRoles.length === 1 ? ' planned a hold' : ' planned to hold');
  }
  return 'Preparing the next team action';
}

function updateMatchStatus() {
  setText('match-goal', matchGoal(scene.world));
  setText('match-activity', matchActivity());
  setText('stage-readiness', awaitingReplies ? ROLES.map(role => {
    const state = cards.get(role).ready.dataset.state;
    return role + ': ' + (state === 'pending' ? 'thinking' : state === 'ready' ? 'ready' : 'fallback');
  }).join('. ') + '.' : 'No team replies pending.');
  const thinking = awaitingReplies ? ROLES.filter(role => cards.get(role).ready.dataset.state === 'pending') : [];
  byId('stage-thinking').hidden = !thinking.length;
  setText('stage-thinking', thinking.length ? 'Thinking: ' + teamList.format(thinking) : '');
  byId('match-block').hidden = !lastBlock;
  setText('match-block', lastBlock ? 'Blocked · ' + lastBlock : '');
}

function eventRow(event, historical) {
  // Rejected phase events must not alter any presentation metadata either.
  if (event.kind === 'phase_closed' &&
      !(awaitingReplies && event.phase === phase && event.window === windowNumber)) return;
  if (event.kind === 'ready' &&
      !(awaitingReplies && event.phase === phase && event.window === windowNumber &&
        cards.get(event.role)?.ready.dataset.state === 'pending')) return;
  if (['phase_open', 'window_started', 'checkpoint'].includes(event.kind) && Number.isSafeInteger(event.window) && event.window > 0) {
    windowNumber = event.window; setText('window', windowNumber);
  }
  if (Number.isSafeInteger(event.tick)) setText('tick', event.tick);
  switch (event.kind) {
    case 'match':
      configure(event);
      if (event.world) updateWorld(event.world);
      break;
    case 'discussion': {
      if (event.skipped) routineCount++;
      const label = event.skipped ? 'Routine movement' :
        event.policy !== 'every' && ['after_routine', 'requested', 'incomplete_round', 'public_change'].includes(event.reason)
          ? 'Regrouping' : 'Team discussion';
      discussion = {skipped: event.skipped, label};
      byId('discussion-summary').hidden = false;
      setText('discussion-summary', event.policy === 'every' ? 'Full discussion' : label + ' · ' +
        words(event.policy) + ' · ' + routineCount + (routineCount === 1 ? ' discussion skipped' : ' discussions skipped'));
      break;
    }
    case 'phase_open':
      announceGroup(currentGroup, historical, event.seq);
      currentGroup = null;
      phase = event.phase; status = 'running'; awaitingReplies = true;
      setText('phase', discussion ? (phase === 'commit' ? 'Deciding actions' :
        discussion.label) : phaseNames[phase] || words(phase));
      setText('team-caption', phase === 'commit' ? 'Collecting sealed plans' : 'Public discussion');
      if (phase !== 'commit') manual.close(event.window, 'Waiting for the next commit phase.');
      for (const role of ROLES) setReady(role, 'pending');
      break;
    case 'manual_request': if (!replayActive) manual.request(event); break;
    case 'phase_closed':
      if (awaitingReplies && event.phase === phase && event.window === windowNumber) {
        awaitingReplies = false;
        scene.clearThinking();
        if (currentGroup) { announceGroup(currentGroup, historical, event.seq); currentGroup = null; }
      }
      break;
    case 'ready':
      if (awaitingReplies && event.phase === phase && event.window === windowNumber &&
          cards.get(event.role)?.ready.dataset.state === 'pending') {
        setReady(event.role, event.disposition);
        manual.ready(event.role, event.disposition, words(event.status), event.window);
      }
      break;
    case 'observation':
      if (ROLES.includes(event.role)) feeds.set(event.role, {window: event.window, tick: event.tick});
      break;
    case 'dialogue': dialogue(event, historical); break;
    case 'window_started':
      if (scene.momentum) scene.motion.setPlans(event.plans, event.start_tick ?? event.tick);
      announceGroup(currentGroup, historical, event.seq); currentGroup = null;
      phase = 'action'; status = 'running'; awaitingReplies = false; lastBlock = '';
      scene.clearThinking();
      heldRoles = ROLES.filter(role => {
        const plan = event.plans?.[role];
        return event.dispositions?.[role] === 'ok' && Array.isArray(plan) && plan.length &&
          plan.every(action => action.kind === 'WAIT');
      });
      setText('phase', scene.baseline ? 'Turn resolution' : discussion?.skipped ? 'Routine movement' : 'In motion');
      setText('team-caption', 'Shared start · Tick ' + (event.start_tick ?? event.tick));
      manual.close(event.window, 'Programs have started.');
      released(event);
      break;
    case 'state': updateWorld(event.world); break;
    case 'checkpoint':
      updateWorld(event.world); phase = 'checkpoint'; awaitingReplies = false;
      scene.clearThinking();
      if (!byId('pacing').hidden && Number.isSafeInteger(event.action_ticks)) {
        const label = {settled: 'settled', limit: 'reached the limit', victory: 'completed the room'}[event.finish];
        setText('window-summary', 'Window ' + event.window + ' ' + label + ' in ' + event.action_ticks + (event.action_ticks === 1 ? ' tick' : ' ticks'));
        if (event.finish === 'settled') skippedTicks += windowLimit - event.action_ticks;
        setText('ticks-saved', skippedTicks + ' idle ticks skipped');
      }
      setText('phase', 'Checkpoint');
      setText('team-caption', 'Window ' + event.window + ' ended · Tick ' + event.tick);
      break;
    case 'consequence': consequence(event); break;
    case 'result':
      announceGroup(currentGroup, historical, event.seq); currentGroup = null;
      status = 'ended'; phase = 'ended'; awaitingReplies = false; setText('phase', 'Finished');
      scene.clearThinking();
      setText('team-caption', 'Match ended');
      manual.close(event.window, 'The match has ended.');
      if (event.world) updateWorld(event.world);
      const outcome = event.completed ? 'Checkpoint complete' :
        'Run stopped · ' + (words(event.stop_reason) || 'Reason unavailable');
      setText('result', outcome + ' · Tick ' + event.tick);
      byId('result').dataset.error = 'false'; byId('result').hidden = false; scene.setConnected(false);
      break;
  }
}

function resetPage() {
  cursor = 0; windowNumber = 0; phase = ''; dialogueTotal = 0; currentGroup = null;
  restoringSpeech = false; restoredSpeech = null; restoredAnnouncements.clear();
  recordingFailed = false; awaitingReplies = false; heldRoles = []; lastBlock = '';
  groups.clear(); feeds.clear(); announcementQueue.length = 0; queuedAnnouncements.clear();
  if (speechReader.open) speechReader.close();
  speechHistory.length = 0; speechIndex = -1; readSpeech.disabled = true;
  setText('speech-reader-label', ''); setText('speech-reader-text', '');
  clearTimeout(announcementTimer); announcementTimer = 0;
  clearFeed(); scene.reset(); manual.close(0, '', true);
  discussion = null; routineCount = 0;
  byId('discussion-summary').hidden = true;
  setText('discussion-summary', '');
  skippedTicks = 0;
  scene.baseline = false; twoRoute = false; windowLimit = 0;
  byId('pacing').hidden = true;
  manual.configure('', {});
  setText('window-summary', ''); setText('ticks-saved', '');
  byId('transcript').replaceChildren(); byId('consequences').replaceChildren();
  byId('dialogue-empty').hidden = byId('events-empty').hidden = false;
  byId('result').hidden = byId('released-plans').hidden = true;
  byId('released-plans').querySelector('ul').replaceChildren();
  setText('announcements', ''); setText('dialogue-count', ''); setText('phase', 'Ready to start');
  setText('team-caption', 'Awaiting the match'); setText('window', '—'); setText('tick', '—');
  setText('bridge', '—'); setText('exit-state', '—');
  setText('scene-heading', 'Waiting for a room');
  setText('terrain-description', 'Waiting for room information.');
  setText('goal-description', 'Waiting for room information.');
  for (const role of ROLES) cards.get(role).source.textContent = roleNames[role];
  for (const role of ROLES) setReady(role, 'pending');
  updateMatchStatus();
}

function applyPage(page, replay, {silent = false} = {}) {
  if (!page || typeof page.run_id !== 'string' || !Number.isSafeInteger(page.cursor) || !Array.isArray(page.events)) {
    throw new Error('Invalid journal response.');
  }
  if (runID && page.run_id !== runID || page.cursor < cursor) { resetPage(); replay = true; }
  if (page.reset) replay = true;
  bindRun(page.run_id);
  setText('run-id', 'Run ' + runID);
  const unseen = page.events.filter(row => Number.isSafeInteger(row.seq) && row.seq > cursor);
  let last = cursor;
  for (const event of unseen) {
    // The server retains every semantic event and coalesces superseded poses.
    if (event.seq <= last || event.run_id && event.run_id !== runID) throw new Error('Journal sequence changed.');
    last = event.seq;
  }
  if (page.cursor < last || page.has_more && page.cursor <= cursor) throw new Error('Journal cursor changed.');
  // On first attachment, start with the latest conversation and keep the full transcript.
  restoringSpeech ||= replay && cursor === 0;
  scene.batching = true; scene.historical = replay;
  try { for (const event of unseen) eventRow(event, replay); }
  finally { scene.batching = false; scene.historical = false; }
  if (replay) scene.cues.clear();
  cursor = page.cursor; setText('journal-seq', cursor);
  const restored = restoringSpeech && !page.has_more;
  if (restored) {
    if (!silent) for (const message of restoredSpeech?.messages ?? []) enqueueSpeech(message);
    restoringSpeech = false; restoredSpeech = null;
  }
  if (replay && !page.has_more && !replayActive) {
    const groups = [...restoredAnnouncements.values()];
    const pending = announcementBaseline === null ? groups.slice(-1) : groups.filter(group => group.eligibilitySeq > announcementBaseline);
    if (!silent) for (const group of pending) announceGroup(group, false);
    restoredAnnouncements.clear();
  }
  if (!page.has_more && !replayActive && announcementBaseline === null) {
    // Earlier conversations on a first attachment are available in the transcript.
    // A later reconnect can distinguish new conversations from that old history.
    announcementBaseline = page.cursor;
    try { sessionStorage.setItem('parallax-announcement-baseline', JSON.stringify({run_id: runID, seq: page.cursor})); }
    catch { /* The baseline remains valid for this page. */ }
  }
  if (restored || unseen.length) {
    scene.releaseSpeech();
    if (byId('sensor-select').value !== 'SPECTATOR') void showFeed();
    startControl();
  }
  // A failed final write cannot append a result to its own journal.
  if (page.recording_error === true && !page.has_more && !recordingFailed) {
    recordingFailed = true; status = 'ended'; phase = 'ended'; awaitingReplies = false;
    scene.clearThinking();
    updateWorld(page.last_recorded_world);
    scene.cues.clear(); scene.setConnected(false);
    manual.close(windowNumber, 'The recording failed.');
    setText('phase', 'Finished'); setText('team-caption', 'Match ended');
    const tick = byId('tick').textContent;
    setText('result', 'Recording failed · last recorded tick ' + (tick === '—' ? 'unavailable' : tick));
    byId('result').dataset.error = 'true'; byId('result').hidden = false;
    startControl();
  }
  if (unseen.length || recordingFailed) updateMatchStatus();
}

function updateReplayControls() {
  byId('replay-position').value = String(replayIndex);
  setText('replay-label', 'Event ' + replayIndex + ' of ' + replayEvents.length);
  byId('replay-position').setAttribute('aria-valuetext', 'Event ' + replayIndex + ' of ' + replayEvents.length);
  setText('replay-play', replayStarted === null ? 'Play recording' : 'Pause recording');
}

function pauseReplay({holdSpeech = true} = {}) {
  if (replayStarted !== null) replayElapsed = replayStartTime + scene.clock.now() - replayStarted;
  replayStarted = null;
  clearTimeout(replayTimer);
  replayTimer = 0;
  if (replayActive) {
    scene.setReplayPaused(holdSpeech);
    replayAnnouncementsHeld = holdSpeech;
    if (holdSpeech) { clearTimeout(announcementTimer); announcementTimer = 0; }
    else pumpAnnouncements();
  }
  updateReplayControls();
}

function seekReplay(index) {
  pauseReplay();
  replayIndex = Math.max(0, Math.min(replayEvents.length, index));
  replayElapsed = replayIndex ? replaySchedule[replayIndex - 1] : 0;
  status = 'idle'; mode = '';
  resetPage();
  deliveredSpeech.clear();
  announced.clear(); announcementRun = ''; announcementBaseline = null;
  runID = replayEvents[0].run_id;
  const selected = replayEvents.slice(0, replayIndex);
  applyPage({run_id: runID, cursor: selected.at(-1)?.seq ?? 0, has_more: false, events: selected}, true, {silent: true});
  scene.setConnected(true);
  manual.online = false;
  manual.refresh();
  setText('source', 'Recording · ' + (modeLabels[mode] || words(mode) || 'public events'));
  startControl();
  updateReplayControls();
}

function replayFailure() {
  pauseReplay();
  status = 'idle'; mode = ''; replayIndex = 0; replayElapsed = 0;
  resetPage();
  updateReplayControls();
  setText('replay-feedback', 'The recording could not be displayed. Playback stopped at the beginning; choose another recording or return to live view.');
}

function seekSafely(index) {
  try { seekReplay(index); return true; }
  catch { replayFailure(); return false; }
}

function replayStep() {
  if (!replayActive || replayStarted === null) return;
  try {
  replayElapsed = replayStartTime + scene.clock.now() - replayStarted;
  const start = replayIndex;
  while (replayIndex < replayEvents.length && replaySchedule[replayIndex] <= replayElapsed && replayIndex - start < 256) {
    replayIndex++;
  }
  if (replayIndex > start) {
    const selected = replayEvents.slice(start, replayIndex);
    applyPage({run_id: runID, cursor: selected.at(-1).seq, has_more: false, events: selected}, false);
  }
  updateReplayControls();
  if (replayIndex === replayEvents.length) {
    announceGroup(currentGroup, false);
    currentGroup = null;
    pauseReplay({holdSpeech: false});
    return;
  }
  // Fractional millisecond timestamps must not be truncated to a zero-delay
  // timer while the next event is still in the future.
  replayTimer = setTimeout(replayStep, Math.max(0, Math.min(100, Math.ceil(replaySchedule[replayIndex] - replayElapsed))));
  } catch { replayFailure(); }
}

byId('replay-file').addEventListener('change', async event => {
  const selection = ++replaySelection;
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    if (file.size > MAX_RECORDING_BYTES) throw Error('Recording is too large.');
    const contents = await file.text();
    if (selection !== replaySelection) return;
    const events = readRecording(contents);
    const timeline = replayTimeline(events);
    const previous = {active: replayActive, events: replayEvents, schedule: replaySchedule, index: replayIndex};
    pauseReplay();
    replayEvents = events;
    replaySchedule = timeline.times;
    replayActive = true;
    initialFramingSet = false;
    byId('replay-controls').hidden = false;
    byId('replay-position').max = String(events.length);
    byId('sensor-select').value = 'SPECTATOR';
    byId('sensor-select').disabled = true;
    showFeed();
    connection('connected');
    setText('connection', 'Recording');
    if (!seekSafely(1)) {
      replayEvents = previous.events; replaySchedule = previous.schedule; replayActive = previous.active;
      if (previous.active) {
        byId('replay-position').max = String(previous.events.length);
        seekSafely(previous.index);
      } else {
        byId('replay-controls').hidden = true;
        byId('sensor-select').disabled = false;
        token = null; runID = ''; cursor = 0;
      }
      setText('replay-feedback', 'The recording could not be displayed. The previous viewer remains available.');
      return;
    }
    const details = byId('transition-details'), gaps = missingTransitions(events);
    details.hidden = !gaps.length;
    details.querySelector('ul').replaceChildren();
    for (const gap of gaps) make('li', details.querySelector('ul'),
      gap.role + ' · ticks ' + gap.from + '–' + gap.to + ' · landing time and impact unavailable');
    setText('replay-feedback', ['Loaded public events. Player input images are not included.', ...timeline.warnings].join(' '));
  } catch (error) {
    if (selection === replaySelection) setText('replay-feedback', error instanceof Error ? error.message : 'Could not read the recording.');
  } finally { if (selection === replaySelection) event.target.value = ''; }
});
byId('replay-position').addEventListener('input', event => seekSafely(Number(event.target.value)));
byId('replay-play').addEventListener('click', () => {
  if (replayStarted !== null) { pauseReplay(); return; }
  if (replayIndex === replayEvents.length && !seekSafely(0)) return;
  scene.setReplayPaused(false);
  replayAnnouncementsHeld = false;
  pumpAnnouncements();
  replayStartTime = replayElapsed;
  replayStarted = scene.clock.now();
  replayStep();
});
byId('replay-exit').addEventListener('click', () => window.location.reload());

byId('stage-camera').addEventListener('change', () => { cameraTouched = true; automaticFollow = false; });
byId('sensor-select').addEventListener('change', showFeed);
byId('sensor-zoom').addEventListener('click', event => {
  const button = event.currentTarget;
  const enlarged = button.getAttribute('aria-pressed') !== 'true';
  button.setAttribute('aria-pressed', String(enlarged));
  resizeSensorImage(enlarged);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) scene.paint(true); });
byId('start').addEventListener('click', async () => {
  if (byId('start').disabled) return;
  const restarting = status !== 'idle';
  const playAgain = canPlayAgain();
  controlPending = restarting ? 'Restarting…' : 'Starting…';
  startControl();
  byId('start-feedback').hidden = true;
  try {
    const body = restartAvailable ? {run_id: runID} : {};
    if (playAgain) body.start = true;
    await post(restarting ? '/api/restart' : '/api/start', body);
    if (restarting) {
      // Reload the room on the same URL so old drafts and in-flight reads are discarded.
      window.location.reload();
      return;
    }
    startedHere = true;
    if (status !== 'ended') status = 'running';
    byId('scene-heading').focus({preventScroll: true});
  } catch (error) {
    setText('start-feedback', error.message);
    byId('start-feedback').hidden = false;
  }
  controlPending = ''; startControl();
});

byId('room-select').addEventListener('change', async event => {
  const picker = event.currentTarget;
  if (picker.disabled || picker.value === roomID) return;
  controlPending = 'Switching room…';
  startControl();
  byId('start-feedback').hidden = true;
  try {
    await post('/api/room', {run_id: runID, room_id: picker.value});
    window.location.reload();
  } catch (error) {
    picker.value = roomID;
    setText('start-feedback', error.message);
    byId('start-feedback').hidden = false;
    controlPending = ''; startControl();
  }
});

let backoff = 90, reconnecting = false, boot = true, rebuilding = false;
async function poll() {
  try {
    if (replayActive) return;
    if (!token) {
      const info = await (await request('/api/status')).json();
      if (replayActive) return;
      if (typeof info.token !== 'string' || !info.token) throw new Error('Session unavailable.');
      token = info.token;
      restartAvailable = info.restart_available === true;
      roomID = info.room_id || '';
      if (roomID) byId('room-select').value = roomID;
      if (runID && info.run_id !== runID) { resetPage(); startedHere = false; }
      status = info.status || 'idle'; bindRun(info.run_id || '');
      configure(info);
    }
    const page = await (await request('/api/events?after=' + cursor)).json();
    if (replayActive) return;
    if (runID && typeof page.run_id === 'string' && page.run_id !== runID) {
      window.location.reload();
      return;
    }
    // Decide whether an initial attachment is historical on its first page.
    // A phase_open in that page may change status before later pages arrive.
    rebuilding ||= Boolean(page.reset) || reconnecting || (boot && cursor === 0 && status !== 'idle' && !startedHere);
    applyPage(page, rebuilding);
    if (page.has_more) { backoff = 0; return; }
    connection('connected');
    if (reconnecting && byId('sensor-select').value !== 'SPECTATOR') { clearFeed(); void showFeed(); }
    backoff = status === 'ended' ? 1800 : status === 'idle' ? 200 : 65;
    reconnecting = false; boot = false; rebuilding = false;
  } catch (error) {
    if (replayActive) return;
    reconnecting = true;
    if (error.status === 403) token = null;
    if (error.message === 'Journal sequence changed.' || error.message === 'Journal cursor changed.') {
      resetPage(); token = null;
    }
    connection(cursor || !boot ? 'reconnecting' : 'connecting');
    backoff = Math.min(Math.max(180, backoff * 1.6), 2400);
  } finally {
    // Recording mode exits by reloading the live viewer. Do not keep a
    // paginated zero-delay polling loop alive while its data is ignored.
    if (!replayActive) setTimeout(poll, backoff);
  }
}
poll();
