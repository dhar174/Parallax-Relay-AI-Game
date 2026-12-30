import {Motion} from './motion.js';
export const ROLES = ['SPECTRA', 'PYRA', 'FLUX'];
export const COLORS = {SPECTRA: '#31547b', PYRA: '#86411c', FLUX: '#006557'};
const FRAME_COUNT = {idle: 4, walk: 6, jump: 4};
const JUMP_FRAME = {takeoff: 0, ascent: 1, descent: 2, landing: 3};
const STATIC_CROPS = {
  floor: [300, 199, 1573, 318], bridge: [299, 197, 1575, 358],
  'motor-console': [340, 117, 625, 954], 'memory-shard': [554, 142, 430, 718],
  'energy-cell': [289, 270, 527, 868], 'exit-open': [162, 176, 810, 1020],
  'exit-closed': [162, 176, 810, 1020],
};
// Source masters have different transparent margins from the 256-pixel atlases.
const STATIC_FEET = {SPECTRA: [585, 1158, 1090], PYRA: [600, 1136, 967], FLUX: [591, 1150, 1101]};
const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
const finite = Number.isFinite;
const BUBBLE_INSET = 6;
const BUBBLE_GAP = 5;
const WORDS_PER_MINUTE = 160;
const SHORT_HOLD = 2000;
const MAX_SPEECH_HOLD = 6000;
const CATCH_UP_WAIT = 3000;
const CATCH_UP_QUIET = 2000;
const ROOM = {left: -.95, right: 12.95, bottom: -2.25, top: 3.5};

// Presentation time is deliberately independent of simulation ticks, connection
// state, and the source of an event. It never changes a world or player input.
export class PresentationClock {
  now() { return performance.now(); }
}

function cameraCenter(value, span, min, max) {
  return span >= max - min ? (min + max) / 2 : clamp(value, min + span / 2, max - span / 2);
}

function roomBounds(world) {
  if (!world?.two_route?.relay) return ROOM;
  const {left, right} = world.two_route.routes;
  return {...ROOM, left: left.bank[0] / 256 - .45, right: right.bank[1] / 256 + .45};
}

function cameraFrame(width, height, tile, x, y, bounds) {
  const cx = cameraCenter(x, width / tile, bounds.left, bounds.right);
  const cy = cameraCenter(y, height / tile, bounds.bottom, bounds.top);
  return {tile, originX: width / 2 - cx * tile, originY: height / 2 + cy * tile};
}

function containsRobot(frame, width, height, x, y) {
  const footX = frame.originX + x * frame.tile;
  const footY = frame.originY - y * frame.tile;
  return footX >= frame.tile * .44 && footX <= width - frame.tile * .44 &&
    footY >= frame.tile * .84 && footY <= height;
}

function make(tag, className, parent) {
  const node = document.createElement(tag);
  node.className = className;
  parent.append(node);
  return node;
}

function readingDuration(text, shortHold) {
  const words = text.match(/\S+/gu) || [];
  const units = words.reduce((total, word) => total + Math.ceil(Array.from(word).length / 16), 0);
  return Math.min(MAX_SPEECH_HOLD, Math.max(shortHold, units * 60_000 / WORDS_PER_MINUTE));
}

// The same function can take elapsed time and duration from a future audio player.
function advanceMessage(message, elapsedMs, durationMs) {
  const remaining = message.scrollHeight - message.clientHeight;
  if (remaining <= 0) return;
  const lineHeight = parseFloat(getComputedStyle(message).lineHeight);
  const steps = Math.ceil(remaining / lineHeight);
  const line = Math.floor(elapsedMs / durationMs * (steps + 1));
  message.scrollTop = Math.min(remaining, line * lineHeight);
}

function bubbleBox(head, width, height, view, placed) {
  const min = BUBBLE_INSET;
  const maxX = view.width - width - min, maxY = view.height - height - min;
  const gap = BUBBLE_GAP;
  const naturalX = clamp(head.x - width / 2, min, maxX);
  const naturalY = clamp(head.y - height - 8, min, maxY);
  const xs = [naturalX, min, maxX, ...placed.flatMap(box => [box.left - width - gap, box.right + gap])];
  const ys = [naturalY, min, maxY, head.y + 10, ...placed.flatMap(box => [box.top - height - gap, box.bottom + gap])];
  let best, bestCost = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      const left = clamp(x, min, maxX), top = clamp(y, min, maxY);
      const right = left + width, bottom = top + height;
      if (placed.some(box => left < box.right + gap && right > box.left - gap &&
          top < box.bottom + gap && bottom > box.top - gap)) continue;
      const cost = Math.abs(left - naturalX) + Math.abs(top - naturalY);
      if (cost < bestCost) { bestCost = cost; best = {left, top, right, bottom}; }
    }
  }
  return best;
}

export class Scene {
  constructor(onSpeakerChange) {
    this.onSpeakerChange = onSpeakerChange;
    this.stage = document.querySelector('#stage');
    this.stageShell = document.querySelector('#stage-shell');
    this.stageViewport = document.querySelector('#stage-viewport');
    this.scroll = document.querySelector('#stage-scroll');
    this.zoom = document.querySelector('#zoom');
    this.bubbleLayer = document.querySelector('#bubbles');
    this.canvas = document.querySelector('#scenery');
    this.canvas.hidden = true;
    this.context = this.canvas.getContext('2d');
    this.clock = new PresentationClock();
    this.motion = new Motion(this.clock);
    this.actors = {};
    this.assets = new Map();
    this.world = null;
    this.stateTick = null;
    this.baseline = false;
    this.connected = false;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.speechQueue = [];
    this.activeSpeech = null;
    this.planningSpeech = false;
    this.speechShortHold = SHORT_HOLD;
    this.speechCatchUpEntries = null;
    this.speechCatchUpLastArrival = null;
    this.speechCatchUpClosing = false;
    this.speechCatchUpResumeHold = false;
    this.speechTimer = 0;
    this.speechPausedAt = null;
    this.speechPausedTotal = 0;
    this.speechUserPaused = false;
    this.speechReplayPaused = false;
    this.positionText = new Map();
    this.cues = new Map();
    this.thinking = new Set();
    this.batching = false;
    this.frame = 0;
    this.lastPaint = 0;
    this.historical = false;
    this.presentation = '';
    this.followRole = null;
    this.followCenter = null;
    this.projectedFrame = null;
    this.cameraAnimation = 0;
    this.manualEnlarged = false;
    this.manualPan = 0;
    this.ambient = make('div', 'ambient-effects', this.stage);
    this.ambient.setAttribute('aria-hidden', 'true');
    this.machineLights = Array.from({length: 3}, () => make('span', 'machine-light', this.ambient));
    this.motes = Array.from({length: 3}, () => make('span', 'ambient-mote', this.ambient));
    for (const key of Object.keys(STATIC_CROPS)) this.load(key, '/art/' + key + '.png');
    for (const role of ROLES) {
      const slug = role.toLowerCase();
      this.load(slug, '/art/' + slug + '-idle.png');
      for (const action of Object.keys(FRAME_COUNT)) {
        const key = slug + '-' + action;
        this.load(key, '/art/animations/sheets/' + key + '.png', FRAME_COUNT[action]);
      }
      const mark = make('div', 'actor', document.querySelector('#actors'));
      mark.dataset.robot = role;
      const art = make('span', 'robot-art', mark);
      const effect = make('span', 'robot-effect', mark);
      const blink = make('span', 'robot-blink', mark);
      const detail = make('span', 'robot-detail', mark);
      blink.hidden = detail.hidden = true;
      const attentionMark = make('span', 'attention-mark', mark);
      attentionMark.hidden = true;
      attentionMark.setAttribute('aria-hidden', 'true');
      const thought = make('span', 'thought-badge', mark);
      thought.textContent = '…';
      thought.hidden = true;
      thought.setAttribute('aria-hidden', 'true');
      const leader = make('span', 'leader', this.bubbleLayer);
      leader.style.setProperty('--role-color', COLORS[role]);
      const bubble = make('div', 'bubble', this.bubbleLayer);
      bubble.dataset.bubble = role;
      bubble.style.setProperty('--role-color', COLORS[role]);
      const speaker = make('b', 'bubble-speaker', bubble);
      speaker.textContent = role;
      const thinking = make('span', 'thinking-indicator', speaker);
      thinking.textContent = ' · thinking';
      thinking.hidden = true;
      thinking.setAttribute('aria-hidden', 'true');
      const context = make('span', 'bubble-context', bubble);
      context.hidden = true;
      const message = make('span', 'bubble-message', bubble);
      message.dir = 'auto';
      message.hidden = true;
      this.actors[role] = {mark, art, effect, blink, detail, thought, attentionMark, leader, bubble, context, message, thinking};
      mark.hidden = bubble.hidden = leader.hidden = true;
    }
    this.resize = new ResizeObserver(() => this.paint(true));
    this.resize.observe(this.stage);
    this.resize.observe(this.scroll);
    this.reduced.addEventListener('change', () => this.paint(true));
    document.querySelector('#speech-size').addEventListener('change', event => {
      this.stageShell.dataset.speechSize = event.target.value;
      this.paint(true);
    });
    this.scroll.addEventListener('scroll', () => this.paint(true), {passive: true});
    this.zoom.addEventListener('click', () => {
      this.manualEnlarged = !this.manualEnlarged;
      this.manualPan = 0;
      this.syncPan();
      this.paint(true);
    });
    document.querySelector('#stage-camera').addEventListener('change', event => {
      const role = event.target.value;
      this.setFraming(this.presentation, ROLES.includes(role) ? role : null);
    });
  }

  usesManualPan() {
    return !this.presentation && !this.followRole;
  }

  syncPan() {
    const manual = this.usesManualPan();
    const enlarged = manual && this.manualEnlarged;
    this.zoom.hidden = !manual;
    this.zoom.setAttribute('aria-pressed', String(enlarged));
    this.zoom.textContent = enlarged ? 'Room overview' : 'Enlarge room';
    this.scroll.classList.toggle('enlarged', enlarged);
    this.scroll.setAttribute('aria-label', enlarged ? 'Enlarged room. Use arrow keys to pan.' :
      this.followRole ? `Following ${this.followRole}` : 'Room overview');
    this.scroll.scrollLeft = enlarged ? this.manualPan : 0;
  }

  setFraming(presentation, followRole) {
    if (this.usesManualPan()) this.manualPan = this.scroll.scrollLeft;
    this.presentation = presentation;
    this.followRole = followRole;
    this.followCenter = null;
    if (presentation) this.stageShell.dataset.presentation = presentation;
    else delete this.stageShell.dataset.presentation;
    this.syncPan();
    this.paint(true);
  }

  setPresentation(mode) {
    this.setFraming(mode, this.followRole);
  }

  load(key, path, frames) {
    const image = new Image();
    image.onload = () => {
      if (frames && (image.naturalWidth !== frames * 256 || image.naturalHeight !== 256)) return;
      this.assets.set(key, image);
      this.paint(true);
    };
    image.src = path;
  }

  reset() {
    this.world = null;
    this.stateTick = null;
    this.sceneryKey = null;
    this.motion.reset();
    this.machineActions?.clear();
    this.motion.pause(this.speechReplayPaused);
    this.momentum = false;
    this.canvas.hidden = true;
    this.followCenter = null;
    this.projectedFrame = null;
    cancelAnimationFrame(this.cameraAnimation);
    this.cameraAnimation = 0;
    this.speechQueue.length = 0;
    this.speechCatchUpEntries = null;
    this.speechCatchUpLastArrival = null;
    this.speechCatchUpClosing = false;
    this.speechCatchUpResumeHold = false;
    clearTimeout(this.speechTimer);
    this.speechTimer = 0;
    this.setActiveSpeech(null, true);
    this.clearThinking();
    this.cues.clear();
    this.stage.removeAttribute('data-tick');
    document.querySelector('#await-scene').hidden = false;
    document.querySelector('#scene-description').textContent = 'Waiting for the first world sample.';
    this.positionText.clear();
    const awaiting = document.createElement('li');
    awaiting.textContent = 'Waiting for the first world sample.';
    document.querySelector('#room-positions').replaceChildren(awaiting);
    for (const actor of Object.values(this.actors)) {
      actor.mark.hidden = actor.leader.hidden = actor.bubble.hidden = true;
    }
    for (const effect of [...this.machineLights, ...this.motes]) effect.hidden = true;
    this.paint(true);
  }

  configureMotion(enabled) {
    if (enabled && !this.motionRequested) {
      this.motionRequested = true;
      for (const role of ROLES) {
        const key = role.toLowerCase() + '-motion';
        this.load(key, '/art/animations/sheets/' + key + '.png', 30);
      }
    }
    this.momentum = enabled;
  }

  setWorld(world, contact = null) {
    if (!world || !ROLES.every(role => finite(world.robots?.[role]?.x) && finite(world.robots[role].y))) return;
    if (this.momentum) {
      for (const role of ROLES) this.motion.sample(role, world.robots[role], world.tick, this.historical);
    }
    this.world = world;
    if (contact === null) this.stateTick = world.tick;
    else if (!this.historical && !this.baseline) this.motion.contact(contact, world);
    this.canvas.hidden = false;
    this.stage.dataset.tick = world.tick;
    document.querySelector('#await-scene').hidden = true;
    const positions = document.querySelector('#room-positions');
    if (!this.positionText.size) {
      positions.replaceChildren();
      for (const role of ROLES) this.positionText.set(role, make('li', '', positions));
    }
    document.querySelector('#scene-description').textContent = ROLES.map(role => {
      const r = world.robots[role];
      const description = role + ' at column ' + (r.x / 256).toFixed(1) + ', height ' + (r.y / 256).toFixed(1) +
        ' tiles, ' + (r.grounded ? 'grounded' : 'airborne') + ', ' + r.pose;
      const speed = Math.abs(r.vx ?? 0);
      const steps = Math.floor(speed / 4);
      const stopping = speed * steps - 2 * steps * (steps + 1);
      const movement = this.momentum ? ' · velocity ' + (r.vx ?? 0) + ' units/tick · ' +
        (r.grounded ? 'braking distance ' + stopping + ' units on flat ground' : 'airborne, brakes unavailable') : '';
      this.positionText.get(role).textContent = description + movement + '.';
      return description;
    }).join('. ') + '.';
    this.paint(true);
  }

  contact(event) {
    const role = event.role;
    if (!this.world || !ROLES.includes(role) || !finite(event.x) || !finite(event.y)) return;
    const robot = {...this.world.robots[role]};
    for (const key of ['x', 'y', 'vx', 'vy', 'facing', 'grounded', 'pose', 'motion']) {
      if (event[key] !== undefined) robot[key] = event[key];
    }
    if (this.world.tick > event.tick) return;
    if (!this.historical && ['vented', 'relay_vented', 'rerouted', 'relay_powered'].includes(event.event_kind)) {
      this.machineActions ??= new Map();
      this.machineActions.set(role, this.motion.now() + (event.event_kind.endsWith('vented') ? 600 : 850));
      this.acknowledging?.eligible.delete(role);
    } else if (['fell', 'respawn'].includes(event.event_kind)) this.machineActions?.delete(role);
    if (!this.momentum && !this.historical && (event.event_kind === 'takeoff' || event.event_kind === 'landing')) {
      this.cues.set(role, {pose: event.event_kind, tick: event.tick, until: this.clock.now() + 100});
      clearTimeout(this.frame); this.frame = 0;
    } else if (['fell', 'respawn', 'underside_contact'].includes(event.event_kind)) {
      this.cues.delete(role);
    }
    if (this.stateTick === event.tick) {
      // The full state already reflects the entire tick, including later contacts.
      if (!this.historical && !this.baseline) this.motion.contact(event, this.world);
      this.paint(true);
    } else {
      // Sparse recordings can carry several roles' poses in the contacts alone.
      // Apply each pose before deciding whether its reaction is eligible.
      this.setWorld({...this.world, tick: event.tick, robots: {...this.world.robots, [role]: robot}}, event);
    }
  }

  queueSpeech(message) {
    // The presentation clock freezes while either caption or recording pause is
    // active, so arrivals during a hold accrue no artificial waiting time.
    if (this.speechPausedAt !== null && this.speechCatchUpEntries &&
        this.activeSpeech && this.activeSpeech.duration <= 2500) this.speechCatchUpResumeHold = true;
    this.speechQueue.push({...message, queuedAt: this.speechTime()});
  }

  releaseSpeech() {
    // Apply a whole poll before deciding whether a deadline starts a new turn.
    this.updateSpeechScroll();
    // World and pose updates were batched too, even when speech did not change.
    this.paint(true);
  }

  makeActiveSpeech(message, now, catchUp = false) {
    const hold = clamp(this.speechShortHold ?? SHORT_HOLD, 1500, 2500);
    return {...message, start: now, duration: readingDuration(message.text, hold), catchUp};
  }

  setActiveSpeech(next, silent = false) {
    if (this.activeSpeech) {
      const actor = this.actors[this.activeSpeech.role];
      delete actor.bubble.dataset.dismissing;
      actor.message.hidden = true;
      actor.message.textContent = '';
      actor.context.hidden = true;
      actor.context.textContent = '';
      for (const key of ['seq', 'sourceId', 'window', 'phase']) delete actor.message.dataset[key];
    }
    this.activeSpeech = next;
    if (next) {
      const {message, context} = this.actors[next.role];
      message.textContent = next.text;
      message.hidden = false;
      message.scrollTop = 0;
      context.textContent = next.title || '';
      context.hidden = !next.title;
      for (const key of ['seq', 'sourceId', 'window', 'phase']) {
        if (next[key] != null) message.dataset[key] = String(next[key]);
      }
    }
    const historical = this.historical;
    if (silent) this.historical = true;
    try { this.updateSpeechAttention(); }
    finally { this.historical = historical; }
    this.onSpeakerChange?.(next?.role ?? null, next, this.speechCatchUpEntries?.slice() ?? null,
      !silent && !historical);
  }

  // A same-source cursor rebuild retains queued lines and freezes presentation time.
  snapshotSpeech() {
    const now = this.speechTime();
    return {
      active: this.activeSpeech && {...this.activeSpeech},
      elapsed: this.activeSpeech ? now - this.activeSpeech.start : 0,
      queue: this.speechQueue.map(message => ({message: {...message}, waited: now - message.queuedAt})),
      catchUpEntries: this.speechCatchUpEntries?.map(message => ({...message})) ?? null,
      quietElapsed: this.speechCatchUpEntries ? now - this.speechCatchUpLastArrival : 0,
      catchUpClosing: this.speechCatchUpClosing,
      catchUpResumeHold: this.speechCatchUpResumeHold,
    };
  }

  restoreSpeech(snapshot) {
    const now = this.speechTime();
    this.speechQueue.splice(0, this.speechQueue.length, ...snapshot.queue.map(({message, waited}) =>
      ({...message, queuedAt: now - waited})));
    this.speechCatchUpEntries = snapshot.catchUpEntries?.map(message => ({...message})) ?? null;
    this.speechCatchUpLastArrival = this.speechCatchUpEntries ? now - snapshot.quietElapsed : null;
    this.speechCatchUpClosing = snapshot.catchUpClosing;
    this.speechCatchUpResumeHold = snapshot.catchUpResumeHold;
    const active = snapshot.active ? {...snapshot.active, start: now - snapshot.elapsed} : null;
    if (this.speechCatchUpEntries && active) this.speechCatchUpEntries[this.speechCatchUpEntries.length - 1] = active;
    this.setActiveSpeech(active, true);
    this.paint(true);
    // Allow newly eligible lines to join the release batch before advancing an
    // expired restored turn.
    clearTimeout(this.speechTimer);
    this.speechTimer = 0;
    this.paintSpeechScroll();
    this.scheduleSpeech();
  }

  speechTime() {
    return (this.speechPausedAt ?? this.clock.now()) - this.speechPausedTotal;
  }

  setSpeechPaused(paused) {
    this.speechUserPaused = Boolean(paused);
    this.syncSpeechPause();
  }

  setReplayPaused(paused) {
    this.motion.pause(paused);
    this.speechReplayPaused = Boolean(paused);
    this.syncSpeechPause();
  }

  syncSpeechPause() {
    const paused = this.speechUserPaused || this.speechReplayPaused;
    if (paused && this.activeSpeech) delete this.actors[this.activeSpeech.role].bubble.dataset.dismissing;
    if (paused) this.speechPausedAt ??= this.clock.now();
    else if (this.speechPausedAt !== null) {
      this.speechPausedTotal += this.clock.now() - this.speechPausedAt;
      this.speechPausedAt = null;
    }
    this.updateSpeechScroll();
  }

  stepSpeech() {
    // Recording pause owns the replay clock; manual caption stepping is only
    // available during a separate explicit caption hold.
    if (!this.speechUserPaused || this.speechReplayPaused || !this.speechQueue.length) return;
    this.speechCatchUpEntries = null;
    this.speechCatchUpLastArrival = null;
    this.speechCatchUpClosing = false;
    this.speechCatchUpResumeHold = false;
    this.setActiveSpeech(this.makeActiveSpeech(this.speechQueue.shift(), this.speechTime()));
    this.paint(true);
  }

  updateSpeechScroll() {
    clearTimeout(this.speechTimer);
    this.speechTimer = 0;
    if (this.planningSpeech) {
      this.paintSpeechScroll();
      return;
    }
    const now = this.speechTime();
    if (this.speechPausedAt !== null) {
      this.paint(true);
      return;
    }

    if (this.speechCatchUpEntries) {
      const resumeHold = this.speechCatchUpResumeHold && this.speechQueue.length;
      if (resumeHold && now - this.activeSpeech.start < this.activeSpeech.duration) {
        this.paintSpeechScroll();
        this.scheduleSpeech();
        return;
      }
      if (resumeHold) {
        // Lines received during a hold join after the remaining short turn.
        this.speechCatchUpClosing = false;
        this.speechCatchUpLastArrival = now;
      }
      this.speechCatchUpResumeHold = false;
      const quietFor = now - this.speechCatchUpLastArrival;
      if (this.speechQueue.length && quietFor <= CATCH_UP_QUIET) {
        this.speechCatchUpClosing = false;
        this.speechCatchUpEntries.push(...this.speechQueue.splice(0));
        this.speechCatchUpLastArrival = now;
        const last = this.speechCatchUpEntries.length - 1;
        const next = this.makeActiveSpeech(this.speechCatchUpEntries[last], now, true);
        this.speechCatchUpEntries[last] = next;
        this.setActiveSpeech(next);
        this.paint(true);
      } else if (quietFor >= CATCH_UP_QUIET) {
        this.speechCatchUpClosing = true;
      }
      if (!this.speechCatchUpClosing || now - this.activeSpeech.start < this.activeSpeech.duration) {
        this.paintSpeechScroll();
        this.scheduleSpeech();
        return;
      }
      this.speechCatchUpEntries = null;
      this.speechCatchUpLastArrival = null;
      this.speechCatchUpClosing = false;
    }

    const speech = this.activeSpeech;
    const expired = speech && now - speech.start >= speech.duration;
    // At a deadline the expired line no longer counts as a remaining group.
    // Evaluate catch-up before choosing the next individual line.
    const remaining = [...(speech && !expired ? [speech] : []), ...this.speechQueue];
    const groups = new Set(remaining.map(item => JSON.stringify([item.sourceId ?? '', item.groupKey ?? item.title])));
    const overdue = this.speechQueue.length && now - this.speechQueue[0].queuedAt >= CATCH_UP_WAIT;
    const eligible = groups.size > 1 && (this.speechQueue.length > 3 || overdue);
    const longLine = speech && speech.duration > 2500;
    if (eligible && (!speech || expired || longLine)) {
      this.speechCatchUpEntries = [...(speech ? [speech] : []), ...this.speechQueue.splice(0)];
      this.speechCatchUpLastArrival = now;
      const last = this.speechCatchUpEntries.length - 1;
      const next = this.makeActiveSpeech(this.speechCatchUpEntries[last], now, true);
      this.speechCatchUpEntries[last] = next;
      this.setActiveSpeech(next);
      this.paint(true);
    } else if (!speech || expired) {
      const next = this.speechQueue.shift();
      if (speech || next) {
        this.setActiveSpeech(next ? this.makeActiveSpeech(next, now) : null);
        this.paint(true);
      }
    }
    this.paintSpeechScroll();
    this.scheduleSpeech();
  }

  scheduleSpeech() {
    if (this.activeSpeech && this.speechPausedAt === null) {
      const now = this.speechTime();
      let deadline = this.activeSpeech.start + this.activeSpeech.duration;
      if (this.speechCatchUpEntries) {
        if (!this.speechCatchUpClosing && !(this.speechCatchUpResumeHold && this.speechQueue.length)) {
          deadline = this.speechCatchUpLastArrival + CATCH_UP_QUIET;
        }
      } else if (this.speechQueue.length) {
        const groups = new Set([this.activeSpeech, ...this.speechQueue].map(item =>
          JSON.stringify([item.sourceId ?? '', item.groupKey ?? item.title])));
        const waitingDeadline = this.speechQueue[0].queuedAt + CATCH_UP_WAIT;
        if (groups.size > 1 && waitingDeadline > now) deadline = Math.min(deadline, waitingDeadline);
      }
      // Fade within the current turn. A cloned bubble left on stage after
      // handoff can cover the next caption or a newly placed listener label.
      const untilFade = this.activeSpeech.start + this.activeSpeech.duration - now - 120;
      const bubble = this.actors[this.activeSpeech.role].bubble;
      if (untilFade <= 0 && !this.reduced.matches) bubble.dataset.dismissing = 'true';
      const delay = Math.max(0, Math.ceil(Math.min(100, deadline - now, untilFade > 0 ? untilFade : Infinity)));
      // A same-instant release wins a tie even if this timer runs first. Keep
      // the timer path active in hidden tabs and do not delay ordinary scroll
      // ticks that precede the next actual deadline.
      const nearDeadline = deadline - now <= 100;
      const tick = () => {
        const current = this.speechTime();
        if (current === deadline || (nearDeadline && current < deadline)) {
          this.speechTimer = setTimeout(tick, Math.max(1, Math.ceil(deadline - current) + 1));
        } else this.updateSpeechScroll();
      };
      this.speechTimer = setTimeout(tick, delay);
    }
  }

  paintSpeechScroll() {
    const speech = this.activeSpeech;
    if (speech && this.speechPausedAt === null && !this.reduced.matches) {
      advanceMessage(this.actors[speech.role].message, this.speechTime() - speech.start, speech.duration);
    }
  }

  setConnected(value) {
    this.connected = value;
    this.paint(true);
  }

  setThinking(role, pending) {
    if (!ROLES.includes(role)) return;
    if (pending) this.thinking.add(role);
    else this.thinking.delete(role);
    this.actors[role].thinking.hidden = !pending;
    this.actors[role].thought.hidden = !pending;
    this.actors[role].mark.dataset.thinking = String(pending);
  }

  clearThinking() {
    for (const role of ROLES) this.setThinking(role, false);
  }

  machinery() {
    const world = this.world;
    if (!world) return [];
    if (!world.two_route) return [{x: 4 * 256, y: 0}];
    const positions = Object.values(world.two_route.routes || {})
      .filter(route => finite(route.motor)).map(route => ({x: route.motor, y: 0}));
    if (finite(world.two_route.relay?.x)) positions.push({x: world.two_route.relay.x, y: 128});
    return positions;
  }

  // Attention never supersedes a movement, contact or machinery pose. In
  // particular, a stationary BRAKE or REROUTE is not an idle listener.
  attentionEligible(role, robot) {
    if (!robot?.grounded || robot.pose !== 'idle' || (robot.vx || 0) || (robot.vy || 0) ||
        (robot.motion && robot.motion !== 'WAIT')) return false;
    if (this.motion.now() < (this.machineActions?.get(role) ?? -Infinity)) return false;
    const cue = this.cues.get(role);
    if (cue && !this.historical && this.clock.now() < cue.until && this.world.tick - cue.tick <= 8) return false;
    if (this.momentum) {
      const motionCue = this.motion.actors.get(role)?.cue;
      if (motionCue && this.motion.now() - motionCue.start < motionCue.duration) return false;
      if (this.motion.frame(role, this.reduced.matches)) return false;
    }
    return true;
  }

  // The scheduler invokes this only at a genuine speech handoff. A listener
  // which was busy at that instant, or is interrupted, never performs a late
  // acknowledgement on returning to idle.
  updateSpeechAttention() {
    const speech = this.activeSpeech;
    const canReact = speech && !speech.catchUp && !this.historical && !this.reduced.matches && this.world;
    this.acknowledging = {
      start: this.speechTime(),
      eligible: new Set(canReact ? ROLES.filter(role => role !== speech.role &&
        this.attentionEligible(role, this.world.robots[role])) : []),
    };
    for (const role of ROLES) {
      const actor = this.actors[role];
      actor.lookDirection = null;
      actor.bubble.classList.toggle('speaking', speech?.role === role);
      delete actor.bubble.dataset.attention;
      if (speech?.role === role) actor.mark.dataset.speaking = 'true';
      else delete actor.mark.dataset.speaking;
      delete actor.mark.dataset.acknowledging;
    }
  }

  attention(role, robot) {
    const actor = this.actors[role];
    const facing = robot.facing < 0 ? -1 : 1;
    const speaker = this.activeSpeech?.role;
    const teammate = speaker && speaker !== role ? this.world.robots[speaker] : null;
    if (teammate) {
      const dx = teammate.x - robot.x, dy = teammate.y - robot.y;
      // Keep the last horizontal choice in the deadband; tiny position changes
      // around a vertically aligned partner must not flip the sprite.
      const horizontal = Math.abs(dx);
      if (horizontal >= 96) actor.lookDirection = Math.sign(dx);
      else if (horizontal < 64 || (actor.lookDirection && Math.sign(dx) !== actor.lookDirection)) actor.lookDirection = null;
      const gaze = actor.lookDirection ? (actor.lookDirection < 0 ? 'left' : 'right') :
        Math.abs(dy) >= 64 ? (dy > 0 ? 'up' : 'down') : 'neutral';
      return {direction: actor.lookDirection ?? facing, gaze, target: 'speaker'};
    }
    actor.lookDirection = null;
    if (this.thinking.has(role)) {
      const nearby = this.machinery().filter(item => Math.abs(item.x - robot.x) <= 4 * 256 &&
        Math.abs(item.y - robot.y) <= 2 * 256).sort((a, b) => Math.abs(a.x - robot.x) - Math.abs(b.x - robot.x));
      if (nearby.length && Math.abs(nearby[0].x - robot.x) >= 16) {
        const direction = Math.sign(nearby[0].x - robot.x);
        return {direction, gaze: direction < 0 ? 'left' : 'right', target: 'machinery'};
      }
    }
    return {direction: facing, gaze: facing < 0 ? 'left' : 'right', target: 'forward'};
  }

  paintAmbient(view, now) {
    const moving = !this.reduced.matches;
    const machines = this.machinery();
    for (let i = 0; i < this.machineLights.length; i++) {
      const light = this.machineLights[i], machine = machines[i];
      light.hidden = !machine;
      if (!machine) continue;
      const size = view.tile * .4;
      Object.assign(light.style, {left: (view.x(machine.x) - size / 2) + 'px',
        top: (view.y(machine.y) - view.tile * .69) + 'px', width: size + 'px', height: size + 'px',
        opacity: String(moving ? .15 + .08 * (1 + Math.sin(now / 1050 + i)) : .18)});
    }
    for (let i = 0; i < this.motes.length; i++) {
      const mote = this.motes[i];
      mote.hidden = !moving;
      if (moving) Object.assign(mote.style, {left: (20 + i * 29 + Math.sin(now / 2800 + i) * 1.2) + '%',
        top: (18 + i * 13 + Math.cos(now / 3100 + i) * 2) + '%',
        opacity: String(.22 + .12 * (1 + Math.sin(now / 1300 + i)))});
    }
  }

  camera() {
    const width = this.stage.clientWidth, height = this.stage.clientHeight;
    if (!width || !height) {
      this.projectedFrame = null;
      return null;
    }
    const bounds = roomBounds(this.world);
    if (this.usesManualPan()) {
      this.projectedFrame = null;
      const tile = width / (bounds.right - bounds.left);
      const center = (bounds.left + bounds.right) / 2;
      return this.projection(width, height, {tile, originX: width / 2 - center * tile, originY: height * .775});
    }

    const overviewTile = Math.min(width / (bounds.right - bounds.left), height / (bounds.top - bounds.bottom));
    const overview = cameraFrame(width, height, overviewTile, (bounds.left + bounds.right) / 2,
      (bounds.bottom + bounds.top) / 2, bounds);
    const previous = this.projectedFrame;
    const resized = previous?.width !== width || previous?.height !== height;
    if (resized) this.followCenter = null;
    const robot = this.world?.robots[this.followRole];
    let target = overview, start = previous;
    if (robot) {
      const tile = Math.max(overviewTile, Math.min(width / (width < height ? 5 : 6.5), height / 3.5));
      const x = robot.x / 256, y = robot.y / 256;
      const headCenter = y + .42;
      const horizontal = width / tile * .12, vertical = height / tile * .18;
      const cx = clamp(this.followCenter?.x ?? x, x - horizontal, x + horizontal);
      const cy = clamp(this.followCenter?.y ?? headCenter, headCenter - vertical, headCenter + vertical);
      this.followCenter = {
        x: cameraCenter(cx, width / tile, bounds.left, bounds.right),
        y: cameraCenter(cy, height / tile, bounds.bottom, bounds.top),
      };
      target = cameraFrame(width, height, tile, this.followCenter.x, this.followCenter.y, bounds);
      // Reveal a distant target or respawn before easing back into close framing.
      if (previous && !resized && !containsRobot(previous, width, height, x, y)) start = overview;
    }

    const now = this.clock.now();
    let frame = target;
    if (start && !resized && !this.reduced.matches && !document.hidden) {
      const weight = 1 - Math.exp(-clamp(now - previous.time, 0, 40) / 115);
      const blend = key => start[key] + (target[key] - start[key]) * weight;
      const next = {tile: blend('tile'), originX: blend('originX'), originY: blend('originY')};
      const remaining = Math.max(Math.abs(next.originX - target.originX), Math.abs(next.originY - target.originY),
        14 * Math.abs(next.tile - target.tile));
      if (remaining > .5) {
        frame = next;
        if (!this.cameraAnimation) {
          this.cameraAnimation = requestAnimationFrame(() => {
            this.cameraAnimation = 0;
            this.paint(true);
          });
        }
      }
    }
    this.projectedFrame = {...frame, width, height, time: now};
    return this.projection(width, height, frame);
  }

  projection(width, height, {tile, originX, originY}) {
    return {
      width, height, tile,
      x: x => originX + x / 256 * tile,
      y: y => originY - y / 256 * tile,
    };
  }

  drawScenery(view) {
    const ctx = this.context;
    const pixelRatio = Math.min(devicePixelRatio || 1, 2);
    // Moving actors and speech use DOM layers. Reuse the painted room until a
    // surface, prop, asset or camera changes. Always draw active motor effects.
    const world = this.world;
    const key = JSON.stringify([view.width, view.height, view.tile, view.x(0), view.y(0),
      pixelRatio, this.assets.size, this.baseline, !!world, world?.two_route,
      world?.bridge_powered, world?.shard_collected, world?.cell_collected, world?.exit_unlocked]);
    if (!this.reduced.matches && this.motion.machineryActive()) this.sceneryKey = null;
    else {
      if (key === this.sceneryKey) return;
      this.sceneryKey = key;
    }
    const w = Math.round(view.width * pixelRatio), h = Math.round(view.height * pixelRatio);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, view.width, view.height);
    const {tile, x, y} = view;
    const high = this.baseline ? 0 : 128;
    const img = (name, left, top, width, height, fallback) => {
      const image = this.assets.get(name);
      if (image) ctx.drawImage(image, ...STATIC_CROPS[name], left, top, width, height);
      else { ctx.fillStyle = fallback; ctx.fillRect(left, top, width, height); }
    };
    const bank = (first, last, elevation) => {
      const top = y(elevation);
      // The rock face continues below the deck. Its vertical edge is also the collision face.
      const left = x((first - .5) * 256), right = x((last + .5) * 256);
      const depth = ctx.createLinearGradient(0, top, 0, view.height);
      depth.addColorStop(0, '#ba9269'); depth.addColorStop(.6, '#e1bc94'); depth.addColorStop(1, '#e5c7a7');
      ctx.fillStyle = depth;
      ctx.fillRect(left, top + tile * .17, right - left, view.height - top);
      ctx.fillStyle = '#aa8768';
      ctx.fillRect(first === 0 ? right - 2 : left, top + tile * .2, 2, view.height - top);
      // The graphic begins at the exact collider top and ends on its two faces.
      for (let i = first; i < last + 1; i += 2) {
        const count = Math.min(2, last - i + 1);
        img('floor', x((i - .5) * 256), top, count * tile, .36 * tile, '#ab895a');
      }
    };
    const prop = (key, position, elevation, width, height, color) => {
      img(key, x(position) - width * tile / 2, y(elevation) - height * tile, width * tile, height * tile, color);
    };
    if (world?.two_route) {
      const {island, routes, powered_route: powered, relay} = world.two_route;
      const drawBank = ([left, right, elevation]) => bank(left / 256 + .5, right / 256 - .5, elevation);
      drawBank(island);
      for (const [name, route] of Object.entries(routes)) {
        drawBank(route.bank);
        if (powered === name) {
          const [left, right] = route.deck;
          img('bridge', x(left), y(0), x(right) - x(left), tile * .25, '#99805b');
        }
        prop('motor-console', route.motor, 0, .53, .77, '#a46431');
        this.motion.draw(ctx, view, name, route.motor, 0, powered === name, route.deck, this.reduced.matches);
        if (powered !== name || !world.shard_collected) prop('memory-shard', route.shard, high + 45, .34, .54, '#ba7014');
        const unlocked = powered === name && world.exit_unlocked;
        prop(unlocked ? 'exit-open' : 'exit-closed', route.exit, high, .86, 1.07, '#80745d');
      }
      if (relay && finite(relay.x)) {
        prop('motor-console', relay.x, high, .64, .85, '#a46431');
        this.motion.draw(ctx, view, 'relay', relay.x, high, relay.opened, null, this.reduced.matches);
        ctx.fillStyle = relay.opened ? '#367d65' : '#a46431';
        ctx.fillRect(x(relay.x) - tile * .09, y(high) - tile, tile * .18, tile * .12);
      }
    } else {
      bank(0, 4, 0);
      bank(8, 12, high);
      if (world) {
        if (world.bridge_powered) img('bridge', x(1152), y(0), tile * 3, tile * .25, '#99805b');
        prop('motor-console', 4 * 256, 0, .53, .77, '#a46431');
        if (!this.baseline) this.motion.draw(ctx, view, 'span', 1024, 0, world.bridge_powered,
          [1152, 1920], this.reduced.matches);
        if (!world.shard_collected) prop('memory-shard', 9 * 256, high + 45, .34, .54, '#ba7014');
        if (!world.cell_collected) prop('energy-cell', 10 * 256, high + 30, .31, .52, '#427780');
        prop(world.exit_unlocked ? 'exit-open' : 'exit-closed', 12 * 256, high, .86, 1.07, '#80745d');
      }
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 ' + Math.max(10, Math.min(13, tile * .19)) + 'px Consolas, monospace';
    ctx.fillStyle = '#493c28';
    const bounds = roomBounds(world);
    const lastColumn = Math.floor(bounds.right), firstColumn = Math.ceil(bounds.left);
    const labelWidth = Math.max(ctx.measureText(String(firstColumn)).width, ctx.measureText(String(lastColumn)).width);
    const columnStep = Math.max(world?.two_route?.relay ? 2 : 1, Math.ceil((labelWidth + 8) / tile));
    const poweredDeck = world?.two_route
      ? world.two_route.routes[world.two_route.powered_route]?.deck
      : world?.bridge_powered && !this.baseline && [1152, 1920];
    for (let col = Math.ceil(firstColumn / columnStep) * columnStep; col <= lastColumn; col += columnStep) {
      const raised = world?.two_route ? col <= 2 || col >= 10 : col > 7;
      const underBracing = poweredDeck && col * 256 >= poweredDeck[0] && col * 256 <= poweredDeck[1];
      // At an island gap the end column sits on both the raised face and
      // the deck boundary. Keep its label below the lowest support.
      const labelY = underBracing ? y(0) + tile * .57 : y(raised ? high : 0) + tile * .37;
      ctx.fillText(String(col), x(col * 256), labelY + 9);
    }
  }

  sprite(role, robot, view, now) {
    const actor = this.actors[role];
    const footX = view.x(robot.x), footY = view.y(robot.y);
    // The normalized art's nominal 216 visible pixels cover the 192-unit standing height.
    const size = view.tile * (192 / 256) * (256 / 216);
    let pose = Object.hasOwn(JUMP_FRAME, robot.pose) || robot.pose === 'walk' ? robot.pose : 'idle';
    const cue = this.cues.get(role);
    if (cue && !this.historical && now < cue.until && this.world.tick - cue.tick <= 8 &&
        !(cue.pose === 'landing' && ['takeoff', 'ascent', 'descent'].includes(pose)) &&
        !(cue.pose === 'takeoff' && ['landing', 'descent'].includes(pose))) pose = cue.pose;
    const action = Object.hasOwn(JUMP_FRAME, pose) ? 'jump' : pose;
    const slug = role.toLowerCase();
    const selected = this.assets.get(slug + '-' + action);
    const atlas = selected || this.assets.get(slug + '-idle');
    actor.mark.hidden = false;
    actor.mark.style.left = footX + 'px'; actor.mark.style.top = footY + 'px';
    Object.assign(actor.mark.dataset, {x: robot.x, y: robot.y, pose, authoritativePose: robot.pose, facing: robot.facing});
    const clip = this.momentum && this.assets.has(slug + '-motion') && this.motion.frame(role, this.reduced.matches);
    actor.mark.dataset.motion = clip?.pose || pose;
    const eligible = this.attentionEligible(role, robot);
    const facing = robot.facing < 0 ? -1 : 1;
    const attention = eligible ? this.attention(role, robot) :
      {direction: facing, gaze: facing < 0 ? 'left' : 'right', target: 'forward'};
    const direction = this.reduced.matches ? facing : attention.direction;
    Object.assign(actor.mark.dataset, {attention: attention.target, gaze: attention.gaze});
    if (attention.target === 'speaker') {
      actor.bubble.dataset.attention = 'speaker';
      actor.bubble.dataset.gaze = attention.gaze;
    } else {
      delete actor.bubble.dataset.attention;
      delete actor.bubble.dataset.gaze;
    }
    const speaking = role === this.activeSpeech?.role;
    actor.attentionMark.hidden = !speaking && attention.target !== 'speaker';
    const symbol = speaking ? '▶' :
      ({left: '←', right: '→', up: '↑', down: '↓', neutral: '◉'}[attention.gaze] || '◉');
    actor.attentionMark.textContent = this.stageViewport.hasAttribute('data-speech-docked') ? symbol + ' ' + role : symbol;
    const badgeLeft = footX + size / 2 + 18 <= view.width ? size / 2 + 2 : -size / 2 - 18;
    actor.attentionMark.style.left = badgeLeft + 'px';
    actor.attentionMark.style.top = Math.max(-footY + 2, -size * .94 + size * .12) + 'px';
    const machineryBusy = this.motion.now() < (this.machineActions?.get(role) ?? -Infinity);
    const motion = !clip && !this.speechReplayPaused && !this.reduced.matches && action === 'idle' && !machineryBusy;
    const offset = {SPECTRA: 0, PYRA: 1.8, FLUX: 3.6}[role];
    const wave = Math.sin(now / 760 + offset);
    if (!eligible || this.reduced.matches) this.acknowledging?.eligible.delete(role);
    const reactionElapsed = this.speechTime() - (this.acknowledging?.start ?? this.speechTime());
    const reacting = motion && attention.target === 'speaker' && this.acknowledging?.eligible.has(role) &&
      reactionElapsed >= 0 && reactionElapsed < 1000;
    const reaction = reacting ? Math.sin(Math.PI * Math.min(1, reactionElapsed / 850)) : 0;
    if (reacting) actor.mark.dataset.acknowledging = {SPECTRA: 'optical', PYRA: 'posture', FLUX: 'antenna'}[role];
    else delete actor.mark.dataset.acknowledging;
    const art = actor.art.style;
    art.width = size + 'px'; art.height = size + 'px';
    const frameTop = -size * 239 / 256;
    art.left = -size / 2 + 'px'; art.top = frameTop + 'px';
    actor.thought.style.left = size * .2 + 'px';
    actor.thought.style.top = (frameTop - 9) + 'px';
    if (!clip) art.transform = 'scaleX(' + direction + ') translateY(' +
      (motion ? (-size * .012 * (1 + wave)) : 0) + 'px) rotate(' +
      (motion ? (wave * (role === 'PYRA' ? 1.5 : .8) + (role === 'PYRA' ? reaction * 3 : 0)) : 0) + 'deg)';
    const effect = actor.effect.style;
    actor.effect.hidden = !motion;
    if (motion) Object.assign(effect, {width: Math.max(3, size * .1) + 'px', height: Math.max(2, size * .045) + 'px',
      left: (direction * size * (.13 + .025 * wave) - size * .05) + 'px',
      top: (frameTop + size * (.32 + (attention.target === 'speaker' && attention.gaze === 'up' ? -.08 :
        attention.target === 'speaker' && attention.gaze === 'down' ? .08 : 0))) + 'px',
      transform: 'rotate(' + (role === 'SPECTRA' ? reaction * 20 : 0) + 'deg)',
      opacity: String(.35 + .25 * (1 + Math.sin(now / (role === 'PYRA' ? 500 : 780) + offset)))});
    const blinking = motion && (now + offset * 1000) % 6100 < 280;
    actor.blink.hidden = !blinking;
    if (blinking) {
      const eye = {SPECTRA: [.52, .37, .23], PYRA: [.51, .35, .28], FLUX: [.49, .42, .25]}[role];
      const eyeWidth = size * eye[2];
      const eyeCenter = (-size / 2 + size * (eye[0] + eye[2] / 2)) * direction;
      Object.assign(actor.blink.style, {left: (eyeCenter - eyeWidth / 2) + 'px',
        top: (frameTop + size * eye[1]) + 'px', width: eyeWidth + 'px', height: Math.max(2, size * .065) + 'px'});
    }
    actor.detail.hidden = !motion || role === 'SPECTRA';
    if (motion && role !== 'SPECTRA') {
      const cycle = Math.sin(now / (role === 'PYRA' ? 700 : 440) + offset);
      Object.assign(actor.detail.style, {left: (role === 'PYRA' ? -size * .29 : size * .02) + 'px',
        top: (frameTop + size * (role === 'PYRA' ? .48 : .03)) + 'px',
        width: Math.max(4, size * .12) + 'px', height: Math.max(3, size * .08) + 'px',
        opacity: String(.3 + .3 * (1 + cycle)),
        transform: 'rotate(' + (cycle * (role === 'PYRA' ? 8 : 18) + (role === 'FLUX' ? reaction * 24 : 0)) +
          'deg) scale(' + (1 + .15 * cycle) + ')'});
    }
    if (clip) {
      art.transform = 'scale(' + facing + ',' + clip.scale + ')';
      art.backgroundImage = 'url("' + this.assets.get(slug + '-motion').src + '")';
      art.backgroundSize = size * 30 + 'px ' + size + 'px';
      art.backgroundPosition = -clip.frame * size + 'px 0';
    } else if (atlas) {
      const key = selected ? action : 'idle';
      let frame = selected && action === 'jump' ? JUMP_FRAME[pose] : 0;
      if (!this.reduced.matches && key !== 'jump') {
        frame = key === 'walk' ? Math.floor(this.world.tick * 8 / 60) % 6 : Math.floor(now / 500) % 4;
      }
      art.backgroundImage = 'url("' + atlas.src + '")';
      art.backgroundSize = size * FRAME_COUNT[key] + 'px ' + size + 'px';
      art.backgroundPosition = -frame * size + 'px 0';
    } else {
      const source = this.assets.get(slug);
      art.backgroundImage = source ? 'url("' + source.src + '")' : 'none';
      if (source) {
        const [px, py, visible] = STATIC_FEET[role], scale = size * 216 / 256 / visible;
        art.backgroundSize = source.naturalWidth * scale + 'px ' + source.naturalHeight * scale + 'px';
        art.backgroundPosition = (size / 2 - px * scale) + 'px ' + (size * 239 / 256 - py * scale) + 'px';
      }
    }
    return {role, x: footX, y: footY - size * .87, size, frameTop: footY + frameTop};
  }

  syncSpeechDock() {
    // Small views and follow cameras keep text out of the action entirely.
    // If no collision-free overlay was found, retain the separate area until
    // this caption ends rather than covering a robot, landing or machinery.
    if (!this.activeSpeech) this.forceSpeechDock = false;
    if (this.world && this.activeSpeech && ROLES.some(role => {
      const robot = this.world.robots[role];
      const landing = this.cues.get(role);
      const motion = this.motion.actors.get(role)?.cue;
      return !robot.grounded || robot.pose === 'landing' ||
        (landing?.pose === 'landing' && this.clock.now() < landing.until) ||
        (motion?.name === 'land' && this.motion.now() - motion.start < motion.duration);
    })) this.forceSpeechDock = true;
    const docked = Boolean(this.world && this.activeSpeech &&
      (this.activeSpeech.catchUp || !this.usesManualPan() || this.scroll.clientWidth < 480 || this.forceSpeechDock));
    if (docked === this.stageViewport.hasAttribute('data-speech-docked')) return;
    // When the stage starts at the top of the page, browser scroll anchoring
    // can push a new dock entirely above the viewport. Only compensate for
    // that layout shift if the viewer was already looking at the stage.
    this.pendingDockTop = docked && !this.presentation ? this.stageViewport.getBoundingClientRect().top : null;
    this.stageViewport.toggleAttribute('data-speech-docked', docked);
    if (docked) {
      this.bubbleLayer.removeAttribute('aria-hidden');
      this.bubbleLayer.setAttribute('role', 'region');
      this.bubbleLayer.setAttribute('aria-label', 'Current public speech');
      this.bubbleLayer.tabIndex = 0;
    } else {
      if (document.activeElement === this.bubbleLayer) document.querySelector('#stage-camera').focus({preventScroll: true});
      this.bubbleLayer.setAttribute('aria-hidden', 'true');
      for (const attribute of ['role', 'aria-label', 'tabindex']) this.bubbleLayer.removeAttribute(attribute);
    }
  }

  placeBubbles(worldHeads, projection) {
    const view = {width: this.scroll.clientWidth, height: projection.height};
    const pan = this.scroll.scrollLeft;
    const docked = this.stageViewport.hasAttribute('data-speech-docked');
    const heads = worldHeads.map(head => {
      const x = head.x - pan;
      const side = x < 0 ? 'left' : x > view.width ? 'right' :
        head.y < 0 ? 'above' : head.y > view.height ? 'below' : '';
      const actor = this.actors[head.role];
      actor.bubble.hidden = head.role !== this.activeSpeech?.role && Boolean(docked || side);
      actor.leader.hidden = true;
      if (side && !docked) actor.bubble.dataset.offscreen = side;
      else delete actor.bubble.dataset.offscreen;
      return {...head, x, side, actor};
    });

    const machines = this.machinery().map(item => {
      const x = projection.x(item.x) - pan, y = projection.y(item.y);
      return {left: x - projection.tile * .42, right: x + projection.tile * .42,
        top: y - projection.tile * 1.05, bottom: y + projection.tile * .2};
    });
    const landings = heads.filter(head => !this.world.robots[head.role].grounded).map(head => ({
      left: head.x - projection.tile * .48, right: head.x + projection.tile * .48,
      top: projection.y(0) - projection.tile * .3, bottom: projection.y(0) + projection.tile * .3,
    }));
    if (!docked) this.placeOverlayBubbles(heads, view, [...machines, ...landings]);
    this.paintSpeechScroll();
  }

  placeOverlayBubbles(heads, view, hazards) {
    // Reserve the sprite frames even when all three robots share a landing spot.
    const frames = heads.filter(h => !h.side).map(({x, frameTop, size}) => ({
      left: x - size / 2, right: x + size / 2,
      top: frameTop, bottom: frameTop + size,
    }));
    const boxes = [];
    const speaker = heads.find(head => head.role === this.activeSpeech?.role);
    const labels = heads.filter(head => head !== speaker && !head.side).sort((a, b) => a.x - b.x);
    for (const head of speaker ? [speaker, ...labels] : labels) {
      const {bubble} = head.actor;
      const width = bubble.offsetWidth, height = bubble.offsetHeight;
      const box = width <= view.width - 2 * BUBBLE_INSET && height <= view.height - 2 * BUBBLE_INSET &&
        bubbleBox(head, width, height, view, [...frames, ...hazards, ...boxes]);
      if (box) { boxes.push(box); this.drawBubble(head, box); }
      else if (head === speaker) {
        this.forceSpeechDock = true;
        this.paint(true);
        return;
      } else if (this.activeSpeech) {
        this.forceSpeechDock = true;
        this.paint(true);
        return;
      } else head.actor.bubble.hidden = true;
    }
  }

  drawBubble(head, box) {
    const {bubble, leader} = head.actor;
    bubble.style.left = box.left + 'px';
    bubble.style.top = box.top + 'px';
    if (head.side) return;
    const fromX = clamp(head.x, box.left + 4, box.right - 4);
    const fromY = head.y < box.top ? box.top : box.bottom;
    const dx = head.x - fromX, dy = head.y - fromY;
    leader.hidden = false;
    leader.style.left = fromX + 'px';
    leader.style.top = fromY + 'px';
    leader.style.width = Math.hypot(dx, dy) + 'px';
    leader.style.transform = 'rotate(' + Math.atan2(dy, dx) + 'rad)';
  }

  placeAttentionBadges() {
    const stage = this.stage.getBoundingClientRect(), viewport = this.scroll.getBoundingClientRect();
    const bounds = {left: Math.max(stage.left, viewport.left), right: Math.min(stage.right, viewport.right),
      top: Math.max(stage.top, viewport.top), bottom: Math.min(stage.bottom, viewport.bottom)};
    const visible = node => !node.hidden && node.getClientRects().length;
    const occupied = [...Object.values(this.actors).map(actor => actor.art),
      ...Object.values(this.actors).map(actor => actor.bubble)].filter(visible).map(node => node.getBoundingClientRect());
    const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const roles = [...ROLES].sort((a, b) => Number(b === this.activeSpeech?.role) - Number(a === this.activeSpeech?.role));
    for (const role of roles) {
      const actor = this.actors[role], badge = actor.attentionMark;
      if (badge.hidden || actor.mark.hidden) continue;
      // The existing named bubble already carries the arrow; an additional
      // floating symbol could be mistaken for a separate actor or object.
      if (!this.stageViewport.hasAttribute('data-speech-docked') && !actor.bubble.hidden) {
        badge.hidden = true;
        continue;
      }
      if (!badge.textContent.includes(role)) badge.textContent += ' ' + role;
      const frame = actor.art.getBoundingClientRect(), origin = actor.mark.getBoundingClientRect();
      const width = badge.offsetWidth, height = badge.offsetHeight, gap = 3;
      const targetX = (frame.left + frame.right) / 2;
      const xs = [frame.right + gap, frame.left - width - gap,
        clamp(targetX - width / 2, bounds.left, bounds.right - width), bounds.left, bounds.right - width,
        ...occupied.flatMap(box => [box.left - width - gap, box.right + gap])];
      const ys = [frame.top, frame.top - height - gap, frame.bottom - height, bounds.top,
        ...occupied.flatMap(box => [box.top - height - gap, box.bottom + gap])];
      let point, bestCost = Infinity;
      for (const left of xs) for (const top of ys) {
        const box = {left, top, right: left + width, bottom: top + height};
        if (box.left < bounds.left || box.right > bounds.right || box.top < bounds.top ||
            box.bottom > Math.min(bounds.bottom, frame.bottom) || occupied.some(other => overlaps(box, other))) continue;
        const cost = Math.abs(left + width / 2 - targetX) + Math.abs(top + height - frame.top);
        if (cost < bestCost) { point = [left, top]; bestCost = cost; }
      }
      if (!point) { badge.hidden = true; continue; }
      badge.style.left = (point[0] - origin.left) + 'px';
      badge.style.top = (point[1] - origin.top) + 'px';
      occupied.push({left: point[0], top: point[1], right: point[0] + width, bottom: point[1] + height});
    }
  }

  placeThoughtBadges() {
    const bounds = this.stageViewport.getBoundingClientRect();
    const visible = node => !node.hidden && node.getClientRects().length;
    const occupied = [...Object.values(this.actors).map(actor => actor.art),
      ...Object.values(this.actors).map(actor => actor.bubble),
      ...Object.values(this.actors).map(actor => actor.attentionMark)].filter(visible).map(node => node.getBoundingClientRect());
    const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    for (const role of ROLES) {
      const actor = this.actors[role], badge = actor.thought;
      badge.hidden = !this.thinking.has(role) || actor.mark.hidden;
      if (badge.hidden) continue;
      const frame = actor.art.getBoundingClientRect(), origin = actor.mark.getBoundingClientRect();
      const width = badge.offsetWidth, height = badge.offsetHeight, gap = 3;
      const candidates = [
        [frame.right + gap, frame.top - height - gap], [frame.left - width - gap, frame.top - height - gap],
        [frame.right + gap, frame.top + gap], [frame.left - width - gap, frame.top + gap],
        [frame.right + gap, frame.bottom - height], [frame.left - width - gap, frame.bottom - height],
        [frame.left, frame.top - height - gap], [frame.right - width, frame.top - height - gap],
      ];
      const point = candidates.find(([left, top]) => {
        const box = {left, top, right: left + width, bottom: top + height};
        return box.left >= bounds.left && box.right <= bounds.right && box.top >= bounds.top && box.bottom <= bounds.bottom &&
          !occupied.some(other => overlaps(box, other));
      });
      if (!point) { badge.hidden = true; continue; }
      badge.style.left = (point[0] - origin.left) + 'px';
      badge.style.top = (point[1] - origin.top) + 'px';
      occupied.push({left: point[0], top: point[1], right: point[0] + width, bottom: point[1] + height});
    }
  }

  paint(scenery = false) {
    if (this.batching) return;
    this.syncSpeechDock();
    const view = this.camera();
    if (!view) return;
    const animating = !this.reduced.matches && this.motion.active();
    scenery ||= animating || !this.usesManualPan();
    if (scenery) this.drawScenery(view);
    if (!this.world) return;
    const now = this.clock.now();
    this.lastPaint = now;
    this.paintAmbient(view, now);
    const heads = ROLES.map(role => this.sprite(role, this.world.robots[role], view, now));
    if (scenery) this.placeBubbles(heads, view);
    this.placeAttentionBadges();
    this.placeThoughtBadges();
    if (this.pendingDockTop != null) {
      const previous = this.pendingDockTop;
      this.pendingDockTop = null;
      const top = this.stageViewport.getBoundingClientRect().top;
      if (previous >= -1 && previous < window.innerHeight && top < -1) window.scrollBy(0, top - previous);
    }
    const machineActive = !this.speechReplayPaused && [...(this.machineActions?.values() || [])]
      .some(until => this.motion.now() < until);
    if (!this.frame && !document.hidden && (!this.reduced.matches || this.cues.size || machineActive)) {
      // This clock also runs during a frozen phase, replay, and a reconnect.
      const next = Math.min(animating ? 28 : 100, ...[...this.cues.values()].map(cue => cue.until - now));
      this.frame = setTimeout(() => {
        this.frame = 0;
        for (const [role, cue] of this.cues) if (this.clock.now() >= cue.until) this.cues.delete(role);
        this.paint(animating);
      }, Math.max(16, next));
    }
  }
}
