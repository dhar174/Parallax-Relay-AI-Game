"""Offline feedback controllers for the real-time room's three player seats."""

import asyncio
from dataclasses import dataclass
from io import BytesIO
import json
import math

from PIL import Image, ImageColor

from ..protocol import ModelReply, ROLES, Usage
from ..illustration import DECK, DECK_ROW, EXIT, LANDMARK_ROW, SHARD, SIZE
from ..render import px
from . import flux_view, pyra_view
from .observations import VIEWPORT


_EXIT_LAMP_EDGE = (98, 110, 123)
_THERMAL_HEAT = {ImageColor.getrgb(color): heat for heat, color in enumerate(pyra_view._CORE)}
_THERMAL_DECK = (100, 90, 118)
_CIRCUIT_IDLE = (103, 126, 142)
_CIRCUIT_ACTIVE = ImageColor.getrgb(flux_view._CORE)
_THERMAL_READY = 'The motor is cool enough to reroute.'
_VENT_READY = 'I will cool it enough to reroute on the first tick.'
_FEED_READY = 'I can reroute on the first tick.'


@dataclass(frozen=True)
class _Readings:
    deck: bool
    exit_column: int | None
    motor_column: int | None = None
    heat: int | None = None
    pickup_column: int | None = None


def _read_sensor(observation, hud) -> _Readings:
    """Read only the printed glyphs in this role's PNG."""
    role = observation.role
    terrain = hud['terrain']
    columns = range(terrain['columns'])
    with Image.open(BytesIO(observation.image_png)) as im:
        if im.size != SIZE or im.mode != 'RGB':
            raise ValueError('Unsupported sensor image')
        if role == 'PYRA':
            return _read_thermal(im, columns)
        if role == 'FLUX':
            return _read_circuit(im, columns)
        readings = {im.getpixel((VIEWPORT.x(c * hud['units_per_tile']), LANDMARK_ROW)): c for c in columns}
        gap_center = (terrain['gap_left'] + terrain['gap_right']) // 2
        deck = im.getpixel((VIEWPORT.x(gap_center), DECK_ROW)) == ImageColor.getrgb(DECK)
    exit_column = readings.get(ImageColor.getrgb(EXIT))
    return _Readings(deck, exit_column, pickup_column=readings.get(ImageColor.getrgb(SHARD)))


def _read_illustrated_exit(im, columns, far_bank_y):
    return next((c for c in columns if im.getpixel((px(c), far_bank_y - 53)) == _EXIT_LAMP_EDGE), None)


def _read_thermal(im, columns):
    # Foot tags can cover parts of the deck. Check for the solid deck line in the gap.
    gap = range(pyra_view._GAP_IN + 1, pyra_view._GAP_OUT)
    deck = any(im.getpixel((x, pyra_view._LEFT + 1)) == _THERMAL_DECK for x in gap)
    motor = heat = None
    for c in columns:
        color = im.getpixel((px(c), pyra_view._HOT_Y))
        if color in _THERMAL_HEAT:
            motor, heat = c, _THERMAL_HEAT[color]
            break
    return _Readings(deck, _read_illustrated_exit(im, columns, pyra_view._FAR), motor, heat)


def _read_circuit(im, columns):
    console_colors = [_CIRCUIT_IDLE, _CIRCUIT_ACTIVE]
    motor = next((c for c in columns if im.getpixel((px(c), flux_view._SOURCE_Y + 3)) in console_colors), None)
    deck = motor is not None and im.getpixel((px(motor), flux_view._SOURCE_Y + 3)) == _CIRCUIT_ACTIVE
    cell = next((c for c in columns if im.getpixel((px(c), flux_view._CELL_Y - 16)) == _CIRCUIT_ACTIVE), None)
    return _Readings(deck, _read_illustrated_exit(im, columns, flux_view._FAR), motor, pickup_column=cell)


def _reachable_motor(hud, reading):
    robot = hud['self']
    return (reading.motor_column is not None and robot['grounded'] and
            robot['y'] == hud['terrain']['deck_height'] and
            abs(robot['x'] - reading.motor_column * hud['units_per_tile']) <= hud['interactions']['motor_range'])


def _thermal_status(hud, reading):
    rules = hud['interactions']
    if reading.heat is None:
        return 'unknown'
    if reading.heat + rules['reroute_heat'] <= rules['heat_limit']:
        return 'cool'
    if (_reachable_motor(hud, reading) and hud['resources']['coolant'] >= rules['vent_coolant']
            and hud['limits']['action_points'] >= hud['limits']['action_cost']):
        if max(0, reading.heat - rules['vent_cooling']) + rules['reroute_heat'] <= rules['heat_limit']:
            return 'vent'
        return 'more_cooling'
    return 'unavailable'


def _feed_ready(hud, reading):
    return (_reachable_motor(hud, reading)
            and hud['resources']['energy'] >= hud['interactions']['reroute_energy']
            and hud['limits']['action_points'] >= hud['limits']['action_cost'])


def _heard(request, role, phrases):
    return any(m.role == role and m.turn == request.window and not m.fallback and
               any(phrase in m.text for phrase in phrases) for m in request.messages)


def _command(kind, direction=None, ticks=None, jump_at=None):
    return {'kind': kind, 'direction': direction, 'ticks': ticks, 'jump_at': jump_at}


def _ceil(numerator, denominator):
    return -(-numerator // denominator)


def _approach(actions, hud):
    """Schedule a controlled stop from the sampled motion, using only public rates."""
    motion = hud['movement']
    if not motion.get('braking'):
        return actions
    ticks_left = hud['limits']['window_ticks']
    # Reserve interaction and jump costs before adding acceleration ticks.
    drive_points = hud['limits']['action_points'] - 2 * sum(
        action['kind'] not in ('RUN', 'WAIT', 'BRAKE') or action['jump_at'] is not None
        for action in actions)
    result = []
    for action in actions:
        if action['kind'] != 'RUN':
            if ticks_left:
                result.append(action)
                ticks_left -= action['ticks'] or 1
            continue
        # Compensate for the acceleration ramp, less the final brake travel.
        top, accel, brake = motion['run'], motion['acceleration'], motion['braking']
        ramp = sum(range(top - accel, 0, -accel))
        stopping = sum(range(top - brake, 0, -brake))
        extra = round((ramp - stopping) / top)
        duration = min(action['ticks'] + extra, 90, ticks_left, drive_points * 15)
        drive_points -= _ceil(duration, 15)
        if duration < 1:
            break
        result.append(dict(action, ticks=duration))
        ticks_left -= duration
        if ticks_left:
            length = min(ticks_left, _ceil(top, brake))
            result.append(_command('BRAKE', ticks=length))
            ticks_left -= length
    return result


def _run(hud, target, available_points, available_ticks):
    """Aim the apex at the raised face using the observed foot position and terrain."""
    if target is None:
        return None
    robot, limits, motion, terrain = (hud[k] for k in ('self', 'limits', 'movement', 'terrain'))
    distance = target - robot['x']
    direction = 1 if distance > 0 else -1
    drive = motion['drive']
    per_point = limits['run_ticks_per_point']
    ticks = min(_ceil(abs(distance), drive), limits['max_run_ticks'], available_ticks,
                available_points * per_point)
    jump_at = None
    if (direction == 1 and robot['grounded'] and robot['y'] < terrain['far_height']
            and target >= terrain['gap_right']):
        apex_ticks = max(1, motion['jump_impulse'] // motion['gravity'] - 1)
        launch_x = terrain['gap_right'] - motion['half_width'] - apex_ticks * drive
        offset = max(0, _ceil(launch_x - robot['x'], drive))
        if offset < ticks:
            with_jump = min(ticks, (available_points - limits['action_cost']) * per_point)
            if offset < with_jump:
                ticks, jump_at = with_jump, offset
            else:
                ticks = offset  # Keep the takeoff point for a later window.
    return _command('RUN', direction, ticks, jump_at) if ticks > 0 else None


def _motor_plan(request, hud, reading):
    role, limits = request.role, hud['limits']
    thermal = _thermal_status(hud, reading) if role == 'PYRA' else None
    cool = thermal in ('cool', 'vent') if role == 'PYRA' else _heard(request, 'PYRA', (_THERMAL_READY, _VENT_READY))
    feed = _feed_ready(hud, reading) if role == 'FLUX' else _heard(request, 'FLUX', (_FEED_READY,))
    actions = []
    if role == 'PYRA' and thermal in ('vent', 'more_cooling'):
        actions.append(_command('VENT'))
    elif role == 'FLUX' and cool and feed:
        actions.append(_command('REROUTE'))

    terrain = hud['terrain']
    if role in ('PYRA', 'FLUX') and reading.motor_column is not None and not _reachable_motor(hud, reading):
        target = reading.motor_column * hud['units_per_tile']
    elif cool and feed:
        # Close half the distance to the far face, leaving space between
        # teammates. Confirm deck support on a fresh sample before jumping.
        halfway = (hud['self']['x'] + terrain['gap_right']) // 2
        half_width = hud['movement']['half_width']
        target = min(terrain['gap_right'] - half_width, max(terrain['gap_left'] + half_width, halfway))
    else:
        target = terrain['gap_left'] - hud['movement']['half_width']
    if len(actions) < limits['max_commands']:
        run = _run(hud, target, limits['action_points'] - len(actions) * limits['action_cost'],
                   limits['window_ticks'] - len(actions))
        if run:
            actions.append(run)
    return actions


def _crossing_plan(hud, reading):
    limits, robot = hud['limits'], hud['self']
    points, ticks = limits['action_points'], limits['window_ticks']
    cost = limits['action_cost']
    tile = hud['units_per_tile']
    exit_x = None if reading.exit_column is None else reading.exit_column * tile
    target = exit_x
    actions = []
    if reading.pickup_column is not None:
        target = reading.pickup_column * tile
        radius = hud['interactions']['collect_radius']
        if (robot['grounded'] and robot['y'] == hud['terrain']['far_height']
                and abs(target - robot['x']) <= radius and points >= cost):
            actions.append(_command('COLLECT'))
            points, ticks = points - cost, ticks - 1
            target = exit_x
        elif limits['max_commands'] >= 2:
            # Reserve a collection only if the remaining drive can reach it.
            run = _run(hud, target, points - cost, ticks - 1)
            if run:
                end = robot['x'] + run['direction'] * run['ticks'] * hud['movement']['drive']
                settled = robot['grounded']
                if run['jump_at'] is not None:
                    elapsed = run['ticks'] - run['jump_at']
                    impulse, gravity = hud['movement']['jump_impulse'], hud['movement']['gravity']
                    altitude = robot['y'] + elapsed * impulse - gravity * elapsed * (elapsed + 1) // 2
                    settled = elapsed * gravity > impulse and altitude <= hud['terrain']['far_height']
                if settled and abs(target - end) <= radius:
                    return [run, _command('COLLECT')]
    if (target == exit_x and target is not None and abs(robot['x'] - target) <= hud['interactions']['exit_radius']
            and robot['grounded'] and robot['y'] == hud['terrain']['far_height']):
        return actions
    if len(actions) < limits['max_commands']:
        run = _run(hud, target, points, ticks)
        if run:
            actions.append(run)
    return actions


def _speak(request, hud, reading, actions):
    role = request.role
    if not reading.deck and role == 'PYRA':
        thermal = _thermal_status(hud, reading)
        lead = (f'My thermal ring reads {reading.heat} at column {reading.motor_column}. '
                if reading.heat is not None else '')
        return lead + {'cool': _THERMAL_READY, 'vent': _VENT_READY,
                       'more_cooling': 'I will vent, but the motor needs another cycle.',
                       'unknown': 'I cannot read the thermal ring.',
                       'unavailable': 'I cannot cool it from here.'}[thermal]
    if not reading.deck and role == 'FLUX':
        if _feed_ready(hud, reading):
            return f'I see the feed at column {reading.motor_column}. {_FEED_READY}'
        return 'I need a supported position in range of the powered feed and enough energy.'
    if request.phase == 'negotiate':
        leap = next((a for a in actions if a['jump_at'] is not None), None)
        if leap:
            return f'I will jump {leap["jump_at"]} ticks into my run to clear the raised bank.'
    if reading.pickup_column is not None:
        item = 'shard' if role == 'SPECTRA' else 'cell'
        return f'My sensor marks the {item} at column {reading.pickup_column}. I will recover it.'
    if reading.exit_column is not None:
        return f'My exit frame is at column {reading.exit_column}. I will meet you there.'
    return 'I am checking my position and ground support.'


class ReactiveAgent:
    """An explicit offline controller with only its current authorized player request."""

    def __init__(self, role: str, delay_seconds: float = 0.0):
        if role not in ROLES or not math.isfinite(delay_seconds) or delay_seconds < 0:
            raise ValueError('An active role and a finite nonnegative response delay are required')
        self.role = role
        self.delay_seconds = delay_seconds

    async def respond(self, request) -> ModelReply:
        if request.role != self.role:
            raise ValueError('Request assigned to a different player')
        if self.delay_seconds:
            await asyncio.sleep(self.delay_seconds)
        hud = request.observation.hud
        reading = _read_sensor(request.observation, hud)
        actions = _crossing_plan(hud, reading) if reading.deck else _motor_plan(request, hud, reading)
        actions = _approach(actions, hud)
        body = {'request_id': request.request_id, 'window': request.window}
        if request.phase == 'commit':
            body.update(actions=actions or [_command('WAIT', ticks=1)], notes='')
        elif request.phase in ('broadcast', 'negotiate'):
            body['message'] = _speak(request, hud, reading, actions)
            if getattr(request, 'experiment', False):
                body['vote'] = 'continue' if reading.exit_column is not None and reading.deck else 'neutral'
        else:
            raise ValueError('Unknown real-time phase')
        return ModelReply(json.dumps(body, separators=(',', ':')), Usage(0, 0))

    async def close(self):
        pass
