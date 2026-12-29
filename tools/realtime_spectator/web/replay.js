// Prefer recorded public wall times. Older journals use phase elapsed times
// and the simulation tick rate; absent timing is never invented.
const MAX_RECORDING_BYTES = 64 * 1024 * 1024;
const TICK_MS = 1000 / 60;
const MAX_REPLAY_SECONDS = 7 * 24 * 60 * 60;
const MAX_GEOMETRY = 256 * 200;
const ROLES = new Set(['SPECTRA', 'PYRA', 'FLUX']);
const PHASES = new Set(['broadcast', 'negotiate', 'commit']);
const PUBLIC_KINDS = new Set(['match', 'state', 'observation', 'phase_open', 'ready',
  'dialogue', 'phase_closed', 'window_started', 'checkpoint', 'consequence', 'result',
  'discussion', 'manual_request', 'votes']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const boundedNumber = value => Number.isFinite(value) && Math.abs(value) <= 1e9;
const smallString = value => typeof value === 'string' && value.length <= 100000;
const optional = (value, validate) => value === undefined || value === null || validate(value);

function validateWorld(world) {
  if (!object(world) || !object(world.robots) || !Number.isSafeInteger(world.tick) || world.tick < 0) return false;
  for (const role of ROLES) {
    const robot = world.robots[role];
    if (!object(robot) || !boundedNumber(robot.x) || !boundedNumber(robot.y) ||
        !boundedNumber(robot.facing) || !smallString(robot.pose) ||
        !optional(robot.vx, boundedNumber) || !optional(robot.vy, boundedNumber) ||
        !optional(robot.grounded, value => typeof value === 'boolean')) return false;
  }
  for (const key of ['bridge_powered', 'shard_collected', 'cell_collected', 'exit_unlocked', 'completed']) {
    if (!optional(world[key], value => typeof value === 'boolean')) return false;
  }
  for (const key of ['heat', 'energy', 'coolant']) if (!optional(world[key], boundedNumber)) return false;
  if (world.two_route !== undefined && world.two_route !== null) {
    const route = world.two_route;
    const coordinate = value => boundedNumber(value) && Math.abs(value) <= MAX_GEOMETRY;
    const tuple = (value, length) => Array.isArray(value) && value.length === length && value.every(coordinate);
    if (!object(route) || !tuple(route.island, 3) || !object(route.routes) ||
        route.island[0] >= route.island[1] || route.island[1] - route.island[0] > MAX_GEOMETRY ||
        Object.keys(route.routes).some(key => key !== 'left' && key !== 'right') ||
        !optional(route.powered_route, value => value === 'left' || value === 'right')) return false;
    for (const name of ['left', 'right']) {
      const side = route.routes[name];
      if (!object(side) || !tuple(side.bank, 3) || !tuple(side.deck, 2) ||
          !['motor', 'shard', 'exit'].every(key => coordinate(side[key])) ||
          side.bank[0] >= side.bank[1] || side.bank[1] - side.bank[0] > MAX_GEOMETRY ||
          side.deck[0] >= side.deck[1] || side.deck[1] - side.deck[0] > MAX_GEOMETRY) return false;
    }
    if (route.routes.left.bank[0] >= route.routes.right.bank[1] ||
        route.routes.right.bank[1] - route.routes.left.bank[0] > 256 * 200) return false;
    if (route.relay !== undefined && route.relay !== null && (!object(route.relay) ||
        !optional(route.relay.x, coordinate) || typeof route.relay.opened !== 'boolean')) return false;
  }
  return true;
}

const commandKinds = ['RUN', 'JUMP', 'WAIT', 'VENT', 'REROUTE', 'COLLECT'];
const momentumKinds = [...commandKinds, 'WALK', 'BRAKE', 'EMERGENCY_STOP'];

function validatePlan(plan, mode, limits) {
  const unused = value => value === undefined || value === null;
  const integerIn = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;
  const action = item => {
    if (!object(item) || !smallString(item.kind)) return false;
    const baseline = mode === 'baseline' || (!mode && (item.kind === 'MOVE' || item.kind === 'UNLOCK' || !unused(item.steps)));
    if (baseline && !limits) {
      if (!['MOVE', 'WAIT', 'VENT', 'REROUTE', 'COLLECT', 'UNLOCK'].includes(item.kind) ||
          !unused(item.ticks) || !unused(item.jump_at)) return false;
      if (item.kind === 'MOVE') return (item.direction === -1 || item.direction === 1) && integerIn(item.steps, 1, 2);
      return (unused(item.direction) || item.direction === 0) && (unused(item.steps) || item.steps === 0);
    }
    if (limits && (Object.keys(item).length !== 4 ||
        !['kind', 'direction', 'ticks', 'jump_at'].every(key => Object.hasOwn(item, key)))) return false;
    if (!(limits ? momentumKinds : commandKinds).includes(item.kind) || !unused(item.steps)) return false;
    if (item.kind === 'RUN' || item.kind === 'WALK') return (item.direction === -1 || item.direction === 1) && integerIn(item.ticks, 1, 90) &&
      (unused(item.jump_at) || integerIn(item.jump_at, 0, item.ticks - 1));
    if (item.kind === 'WAIT' || item.kind === 'BRAKE') return unused(item.direction) && unused(item.jump_at) && integerIn(item.ticks, 1, 120);
    return unused(item.direction) && unused(item.ticks) && unused(item.jump_at);
  };
  if (limits) {
    if (!Array.isArray(plan) || plan.length > limits.max_commands || !plan.every(action)) return false;
    let ticks = 0, points = 0;
    for (const item of plan) {
      ticks += item.ticks ?? 1;
      if (item.kind === 'RUN' || item.kind === 'WALK') {
        points += Math.ceil(item.ticks / (item.kind === 'WALK' ? 30 : 15)) + (item.jump_at == null ? 0 : 2);
      } else if (item.kind !== 'WAIT' && item.kind !== 'BRAKE') points += 2;
    }
    return ticks <= limits.window_ticks && points <= limits.action_points;
  }
  return Array.isArray(plan) ? plan.length <= 100 && plan.every(action) : action(plan);
}

function validateSource(value) {
  return smallString(value) || object(value) &&
    ['source', 'model', 'provider', 'thinking_level'].every(key => optional(value[key], smallString));
}

function validateEvent(event, mode, limits) {
  if (event.movement !== undefined) {
    const rules = {version: 'momentum-v1', walk: 8, run: 16, acceleration: 2, coast: 1, braking: 4, air_control: 1};
    if (event.kind !== 'match' || !['reactive', 'manual', 'test', 'two-route'].includes(event.mode) || !object(event.movement) ||
        Object.keys(event.movement).length !== Object.keys(rules).length ||
        !Object.entries(rules).every(([key, value]) => event.movement[key] === value) ||
        event.max_commands !== 8 || !Number.isInteger(event.action_points) || event.action_points < 1 ||
        event.action_points > 12 || !Number.isInteger(event.window_ticks) ||
        event.window_ticks < 1 || event.window_ticks > 120) return false;
  }
  if (!event.movement && event.max_commands !== undefined &&
      (event.kind !== 'match' || !Number.isInteger(event.max_commands) || event.max_commands < 1 || event.max_commands > 4)) return false;
  if (event.impact !== undefined && (!limits || event.kind !== 'consequence' || event.event_kind !== 'landing' ||
      !ROLES.has(event.role) || !Number.isInteger(event.impact) || event.impact < 0 || event.impact > 256)) return false;
  if (event.automatic_braking !== undefined && (!limits || event.kind !== 'window_started' ||
      !Array.isArray(event.automatic_braking) || event.automatic_braking.length > 3 ||
      new Set(event.automatic_braking).size !== event.automatic_braking.length ||
      !event.automatic_braking.every(role => ROLES.has(role) && event.plans?.[role]?.length === 0))) return false;
  const validMotion = sample => {
    if (!limits) return sample.motion === undefined;
    const integer = (key, bound) => sample[key] === undefined ||
      (Number.isSafeInteger(sample[key]) && Math.abs(sample[key]) <= bound);
    return (sample.motion === undefined || momentumKinds.includes(sample.motion) || sample.motion === 'AUTO_BRAKE') &&
      integer('x', MAX_GEOMETRY) && integer('y', MAX_GEOMETRY) && integer('vx', limits.movement.run) &&
      integer('vy', 256) && (sample.facing === undefined || sample.facing === -1 || sample.facing === 1);
  };
  if (!validMotion(event) || (limits && (!optional(event.route, route => ['left', 'right'].includes(route)) ||
      !optional(event.surface, smallString)))) return false;
  if (!PUBLIC_KINDS.has(event.kind)) return false;
  for (const key of ['wall_seconds', 'elapsed_seconds']) {
    if (event[key] !== undefined && (!boundedNumber(event[key]) || event[key] < 0 || event[key] > MAX_REPLAY_SECONDS)) return false;
  }
  if (event.world !== undefined && (!validateWorld(event.world) ||
      [...ROLES].some(role => !validMotion(event.world.robots[role])))) return false;
  if (['state', 'checkpoint'].includes(event.kind) && !validateWorld(event.world)) return false;
  if (['phase_open', 'phase_closed', 'ready', 'dialogue'].includes(event.kind) && !PHASES.has(event.phase)) return false;
  if (['observation', 'ready', 'dialogue', 'manual_request'].includes(event.kind) && !ROLES.has(event.role)) return false;
  if (event.kind === 'ready' && (!smallString(event.disposition) || !event.disposition)) return false;
  if (event.kind === 'dialogue' && !smallString(event.text)) return false;
  if (event.kind === 'votes' && (!object(event.votes) || Object.entries(event.votes).some(([role, vote]) =>
    !ROLES.has(role) || !['continue', 'neutral', 'regroup'].includes(vote)))) return false;
  if (event.kind === 'consequence' && (!optional(event.role, value => ROLES.has(value)) ||
      !optional(event.text, smallString) || !optional(event.event_kind, smallString))) return false;
  if (event.kind === 'consequence' && (!['x', 'y', 'vx', 'vy', 'facing'].every(key => optional(event[key], boundedNumber)) ||
      !optional(event.pose, smallString) || !optional(event.grounded, value => typeof value === 'boolean'))) return false;
  for (const key of ['sample_tick', 'start_tick', 'action_ticks', 'window_ticks', 'max_windows', 'action_points', 'tick_rate']) {
    if (!optional(event[key], value => Number.isSafeInteger(value) && value >= 0 && value <= 1e9)) return false;
  }
  if (!optional(event.completed, value => typeof value === 'boolean') ||
      !optional(event.skipped, value => typeof value === 'boolean')) return false;
  if (!optional(event.source, validateSource)) return false;
  if (!optional(event.sources, value => object(value) && Object.entries(value).every(([role, source]) =>
      ROLES.has(role) && validateSource(source)))) return false;
  if (!optional(event.players, value => object(value) && Object.entries(value).every(([role, player]) =>
      ROLES.has(role) && object(player) && optional(player.source, validateSource)))) return false;
  if (event.kind === 'window_started') {
    for (const [field, validate] of [['plans', value => validatePlan(value, mode, limits)], ['dispositions', smallString]]) {
      if (event[field] === undefined) continue; // Early public journals omitted released plans.
      if (!object(event[field]) || Object.entries(event[field]).some(([role, value]) => !ROLES.has(role) || !validate(value))) return false;
    }
  }
  for (const key of ['room', 'room_version', 'mode', 'policy', 'reason', 'status', 'stop_reason', 'finish', 'request_id']) {
    if (!optional(event[key], smallString)) return false;
  }
  return true;
}

export function readRecording(text) {
  if (typeof text !== 'string' || text.length > MAX_RECORDING_BYTES) throw Error('Recording is too large.');
  const lines = text.split(/\r?\n/u).map((line, index) => ({line, number: index + 1})).filter(item => item.line.trim());
  if (!lines.length) throw Error('The public event recording is empty.');
  let run = '', previous = 0, mode = '', limits = null;
  const events = lines.map(({line, number}) => {
    let event;
    try { event = JSON.parse(line); } catch { throw Error('The recording contains invalid JSON at line ' + number + '.'); }
    if (!event || typeof event !== 'object' || Array.isArray(event) ||
        typeof event.kind !== 'string' || !event.kind || typeof event.run_id !== 'string' || !event.run_id || event.run_id.length > 512 ||
        !Number.isSafeInteger(event.seq) || event.seq <= previous ||
        !Number.isSafeInteger(event.tick) || event.tick < 0 ||
        !Number.isSafeInteger(event.window) || event.window < 0 || (run && event.run_id !== run)) {
      throw Error('Choose one ordered public events.jsonl recording (line ' + number + ').');
    }
    if (event.kind === 'match' && (limits || event.movement && previous)) throw Error('Unexpected movement contract.');
    if (!validateEvent(event, mode, limits)) throw Error('Invalid or unsupported public event at line ' + number + ' (sequence ' + event.seq + ').');
    if (event.kind === 'match' && typeof event.mode === 'string') mode = event.mode;
    if (event.kind === 'match' && event.movement) limits = event;
    previous = event.seq;
    run = event.run_id;
    return event;
  });
  if (!events.some(event => event.kind === 'match')) throw Error('The recording has no match event.');
  return events;
}

export function replayTimeline(events) {
  // Baseline journal ticks count whole turns, not 60 Hz physics steps.
  const tickMs = events.find(event => event.kind === 'match')?.mode === 'baseline' ? 0 : TICK_MS;
  const closed = new Map();
  for (const event of events) {
    if (event.kind === 'phase_closed' && Number.isFinite(event.elapsed_seconds) && event.elapsed_seconds >= 0) {
      closed.set(event.window + '/' + event.phase, event.elapsed_seconds * 1000);
    }
  }
  const nextWall = Array(events.length).fill(null);
  let next = null;
  for (let index = events.length - 1; index >= 0; index--) {
    nextWall[index] = next;
    if (Number.isFinite(events[index].wall_seconds) && events[index].wall_seconds >= 0) {
      next = events[index].wall_seconds * 1000;
    }
  }
  let time = 0, lastTick = events[0]?.tick || 0, opened = null;
  let timingRecorded = false, inconsistent = false;
  const times = events.map((event, index) => {
    const wall = Number.isFinite(event.wall_seconds) && event.wall_seconds >= 0 ? event.wall_seconds * 1000 : null;
    if (wall !== null) {
      timingRecorded = true;
      if (wall + 50 < time) inconsistent = true;
      time = Math.max(time, wall);
    } else if (tickMs && event.tick > lastTick) {
      timingRecorded = true;
      const estimated = time + (event.tick - lastTick) * tickMs;
      // A later wall anchor bounds tick estimates; recorded barriers below
      // remain authoritative even if the two sources disagree.
      time = nextWall[index] !== null && nextWall[index] >= time
        ? Math.min(estimated, nextWall[index]) : estimated;
    }
    lastTick = Math.max(lastTick, event.tick);
    const key = event.window + '/' + event.phase;
    if (event.kind === 'phase_open') opened = {key, time, wall};
    if (opened?.key === key) {
      let elapsed = null;
      if ((event.kind === 'ready' || event.kind === 'phase_closed') &&
          Number.isFinite(event.elapsed_seconds) && event.elapsed_seconds >= 0) elapsed = event.elapsed_seconds * 1000;
      if (event.kind === 'dialogue') elapsed = closed.get(key) ?? null;
      if (elapsed !== null) {
        timingRecorded = true;
        // Direct wall anchors win, but a phase duration differing by more than
        // 250 ms or 5% (whichever is larger) is materially inconsistent.
        if (wall !== null && opened.wall !== null &&
            Math.abs((wall - opened.wall) - elapsed) > Math.max(250, elapsed * .05)) inconsistent = true;
        // A present wall timestamp is the direct event time. Phase durations
        // fill missing timestamps and hold dialogue through its barrier.
        if (wall === null) time = Math.max(time, opened.time + elapsed);
      }
      if (event.kind === 'phase_closed') opened = null;
    }
    if (time > MAX_REPLAY_SECONDS * 1000) throw Error('Recording duration exceeds seven days.');
    return time;
  });
  const warnings = [];
  if (!timingRecorded) warnings.push('Recording has no recoverable timing; events play in journal order.');
  if (inconsistent) warnings.push('Recording timing is inconsistent; event order is preserved.');
  return {times, warnings};
}

export function replayTimes(events) { return replayTimeline(events).times; }

export {MAX_RECORDING_BYTES};

// Inspect the journal once, independently of seeks, page batching and the speech queue.
export function missingTransitions(events) {
  const air = new Map(), gaps = [];
  for (const event of events) {
    if (event.kind === 'consequence' && ['fell', 'respawn', 'landing'].includes(event.event_kind)) {
      air.delete(event.role);
    }
    if (!event.world?.robots) continue;
    for (const role of ROLES) {
      const robot = event.world.robots[role], before = air.get(role);
      if (robot.grounded === false) air.set(role, event.tick);
      else if (robot.grounded === true && before !== undefined) {
        if (event.tick > before && robot.pose !== 'landing') {
          gaps.push({role, from: before, to: event.tick});
        }
        air.delete(role);
      }
    }
  }
  // A final state is generally emitted just before the consequences for its tick.
  const confirmed = new Set(events.filter(e => e.kind === 'consequence' &&
    ['landing', 'respawn', 'fell'].includes(e.event_kind)).map(e => e.role + '/' + e.tick));
  return gaps.filter(g => !confirmed.has(g.role + '/' + g.to)).slice(0, 40);
}
