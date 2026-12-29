// Frame names follow pack_art.movement_frames. The root is always the recorded foot center.
const POSES = ['start', 'coast', 'turn', 'brake', 'stop', 'blocked', 'push', 'gather',
  'launch', 'rise', 'apex', 'drop', 'land', 'recover'];
const STYLE = {
  SPECTRA: {stride: 160, settle: 160, compression: .06},
  PYRA: {stride: 192, settle: 245, compression: .12},
  FLUX: {stride: 144, settle: 200, compression: .08},
};

export class Motion {
  constructor(clock) {
    this.clock = clock;
    this.reset();
  }

  reset() {
    this.actors = new Map();
    this.planStarts = new Map();
    this.motors = new Map();
    this.pauseTime = null;
    this.paused = 0;
  }

  now() { return (this.pauseTime ?? this.clock.now()) - this.paused; }

  pause(hold) {
    if (hold) this.pauseTime ??= this.clock.now();
    else if (this.pauseTime !== null) {
      this.paused += this.clock.now() - this.pauseTime;
      this.pauseTime = null;
    }
  }

  setPlans(plans, startTick) {
    this.planStarts.clear();
    if (!Number.isSafeInteger(startTick)) return;
    for (const role of Object.keys(STYLE)) {
      const plan = plans?.[role];
      if (!Array.isArray(plan)) continue;
      const starts = [];
      let tick = startTick;
      for (const action of plan.slice(0, 8)) {
        if (typeof action?.kind !== 'string') break;
        const duration = action.ticks ?? 1;
        if (!Number.isSafeInteger(duration) || duration < 1 || duration > 120) break;
        starts.push(tick);
        tick += duration;
      }
      this.planStarts.set(role, starts);
    }
  }

  sample(role, robot, tick, historical) {
    const previous = this.actors.get(role);
    const distance = previous ? Math.abs(previous.robot.x - robot.x) : 0;
    const speed = Math.abs(robot.vx || 0);
    const last = previous?.robot;
    const continuous = previous && tick >= previous.tick && distance <= (tick - previous.tick) * 16;
    let travel = continuous ? previous.travel : 0;
    if (continuous && robot.grounded && last.grounded) travel += distance;
    let cue = continuous && !historical ? previous.cue : null;
    if (!historical && continuous && tick > previous.tick) {
      const changed = robot.motion !== last.motion;
      const resting = !speed && robot.motion === 'WAIT';
      // A separate command can have the same kind before velocity or facing changes.
      const nextCommand = cue?.name === 'land' &&
        this.planStarts.get(role)?.some(start => previous.tick < start && start <= tick);
      if ((changed && !resting) || robot.grounded !== last.grounded || nextCommand) cue = null;
      let name;
      if (robot.grounded && last.grounded) {
        if (changed && robot.motion === 'EMERGENCY_STOP' && last.vx) name = 'stop';
        else if (['BRAKE', 'AUTO_BRAKE'].includes(robot.motion) && last.vx) name = 'brake';
        else if (robot.facing !== last.facing && speed) name = 'turn';
        else if (last.vx && !speed && ['RUN', 'WALK'].includes(robot.motion)) name = 'turn';
        else if (!last.vx && speed) name = 'start';
      }
      if (name) cue = {name, start: this.now(), duration: name === 'stop' ? 205 : 95};
    }
    this.actors.set(role, {robot, travel, tick, cue});
  }

  contact(event, world) {
    const actor = this.actors.get(event.role);
    if (!actor) return;
    const kind = event.event_kind, start = this.now();
    if (['vented', 'relay_vented', 'rerouted', 'relay_powered'].includes(kind)) {
      const id = kind.startsWith('relay_') ? 'relay' : world.two_route ? event.route : 'span';
      const motor = this.motors.get(id) || {};
      motor[kind.endsWith('vented') ? 'vent' : 'power'] = start;
      this.motors.set(id, motor);
    }
    if (kind === 'respawn' || kind === 'fell') {
      actor.travel = 0;
      actor.cue = null;
    } else if (kind === 'landing' && actor.robot.grounded) {
      const force = Math.min(1, (event.impact ?? 12) / 28);
      actor.cue = {name: 'land', start, force, duration: STYLE[event.role].settle * (.7 + force)};
    } else if (kind === 'takeoff' && !actor.robot.grounded) {
      actor.cue = {name: 'launch', start, duration: 76};
    } else if (kind === 'blocked' || kind === 'underside_contact' ||
               (kind === 'side_contact' && actor.robot.grounded)) {
      actor.cue = {name: kind === 'side_contact' ? 'push' : 'blocked', start, duration: 170};
    }
  }

  frame(role, reduced) {
    const actor = this.actors.get(role);
    if (!actor) return null;
    const {robot, travel, cue} = actor, style = STYLE[role];
    const speed = Math.abs(robot.vx || 0);
    const t = cue ? (this.now() - cue.start) / cue.duration : 1;
    let pose, scale = 1;
    if (cue && t < 1 && !reduced) {
      pose = cue.name;
      if (pose === 'launch' && t < .26) pose = 'gather';
      if (pose === 'land') {
        if (t > .48 || cue.force < .3) pose = 'recover';
        scale -= style.compression * cue.force * (1 - t) ** 2;
      }
    } else if (!robot.grounded) {
      pose = Math.abs(robot.vy) <= 2 ? 'apex' : robot.vy > 0 ? 'rise' : 'drop';
    } else if (speed && ['BRAKE', 'AUTO_BRAKE'].includes(robot.motion)) pose = 'brake';
    else if (speed && robot.motion === 'WAIT') pose = 'coast';
    else if (speed) {
      const running = speed > 8;
      const cycle = style.stride * (running ? 1 : .65);
      const frame = (running ? 8 : 0) + (reduced ? 0 : Math.floor(8 * travel / cycle) % 8);
      return {pose: running ? 'run' : 'walk', frame, scale};
    } else return null;
    return {pose, frame: 16 + POSES.indexOf(pose), scale};
  }

  machineryActive() {
    const now = this.now();
    for (const motor of this.motors.values()) {
      if (now - motor.vent < 600 || now - motor.power < 850) return true;
    }
    return false;
  }

  active() {
    if (this.pauseTime !== null) return false;
    if (this.machineryActive()) return true;
    const now = this.now();
    for (const {cue} of this.actors.values()) if (cue && now - cue.start < cue.duration) return true;
    return false;
  }

  draw(ctx, view, id, position, elevation, powered, deck, reduced) {
    const {x, y, tile} = view, motor = this.motors.get(id);
    const progress = (time, ms) => reduced || time === undefined ? 1 : Math.min(1, (this.now() - time) / ms);
    const power = progress(motor?.power, 800), cooling = progress(motor?.vent, 540);
    ctx.save();
    ctx.translate(x(position), y(elevation));
    ctx.scale(tile, tile);
    ctx.translate(0, -.43);
    ctx.lineCap = 'round';
    ctx.fillStyle = '#183941';
    ctx.strokeStyle = '#ead5a2';
    ctx.lineWidth = .025;
    ctx.beginPath(); ctx.arc(0, 0, .164, 0, 2*Math.PI); ctx.fill(); ctx.stroke();
    ctx.save();
    ctx.rotate(4 * Math.PI * (1 - (1-power)**3));
    ctx.fillStyle = powered ? '#84f5cd' : '#ebac57';
    for (let i = 0; i < 8; i++) {
      ctx.rotate(Math.PI/4);
      ctx.fillRect(-.016, .083, .032, .054);
    }
    ctx.restore();
    ctx.strokeStyle = powered ? '#99ffdc' : '#ffe2a9';
    ctx.beginPath();
    if (powered) { ctx.moveTo(-.064, 0); ctx.lineTo(-.012, .045); ctx.lineTo(.069, -.05); }
    else { ctx.moveTo(-.054, 0); ctx.lineTo(.054, 0); }
    ctx.stroke();
    if (cooling < 1) {
      ctx.globalAlpha = 1 - cooling;
      ctx.strokeStyle = '#c8f8ff';
      for (const side of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(.14*side, -.1);
        ctx.quadraticCurveTo(.4*side, -.1 - cooling*.25, .32*side, -.3 - cooling*.48);
        ctx.stroke();
      }
    }
    ctx.restore();
    if (!deck || !powered) return;
    const [left, right] = deck.map(x), width = right - left;
    ctx.save();
    ctx.translate(left, y(0));
    // The full deck is solid already. Only the bracing below it moves.
    ctx.strokeStyle = '#35535a';
    ctx.lineWidth = Math.max(1, tile * .043);
    const depth = tile * (.27 + .24 * (1 - (1-power)**3));
    for (let i = 0; i < 6; i++) {
      const a = i * width/6, b = (i+1) * width/6;
      ctx.beginPath(); ctx.moveTo(a, tile*.19);
      ctx.lineTo((a+b)/2, depth); ctx.lineTo(b, tile*.19); ctx.stroke();
      const order = x(position) < left ? i : 5-i;
      ctx.fillStyle = power * 6 >= order ? '#74f9cf' : '#458e85';
      ctx.fillRect(a+width/40, tile*.08, width*.115, tile*.048);
    }
    ctx.restore();
  }
}
