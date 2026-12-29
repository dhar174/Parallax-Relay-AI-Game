"""One-way projection from the development room to a single player's sensors."""

import json

from ..protocol import Observation, ROLES
from ..illustration import (
    Actor, CONSOLE, DECK, DECK_ROW, EXIT, Mark, SENSOR_FORMATS, SHARD, Viewport, render_player_view,
)
from ..render import DX, px
from ..rooms import get_room
from . import flux_view, physics, pyra_view
from .wire import ACTION_COST, MAX_COMMANDS, MAX_RUN_TICKS, RUN_TICKS_PER_POINT


HUD_VERSION = 'realtime-hud-v2'
_SCHEMATIC = get_room('split_span')
VIEWPORT = Viewport(physics.LEFT_EDGE, physics.RIGHT_EDGE)
_SENSOR_GUIDES = {
    'SPECTRA': 'The illustrated optical view marks your memory shard.',
    'PYRA': 'Read motor heat from the numbered thermal meter and halo.',
    'FLUX': 'The circuit panel marks the motor and the optional energy cell. A glowing line with arrows means the bridge is powered.',
}
_GOALS = {
    'SPECTRA': 'Recover the memory shard that your optical sensor marks.',
    'PYRA': 'Read the thermal ring and vent the motor when it needs cooling.',
    'FLUX': 'Power the bridge, then prioritize getting grounded at extraction. '
            'The energy cell on your circuit display is optional. Skip it if collecting it would delay team extraction.',
}
_MOTION = {
    'takeoff': 'You jumped.', 'landing': 'You landed.',
    'side_contact': 'Your drive met a vertical face.', 'underside_contact': 'Your ascent hit an underside.',
    'fell': 'You fell below the room.', 'respawn': 'You returned to your safe checkpoint.',
}
_INTERACTION = {
    ('PYRA', 'vented'): 'You vented the motor.', ('FLUX', 'rerouted'): 'You powered the deck.',
    ('SPECTRA', 'shard_collected'): 'You recovered the shard.',
    ('FLUX', 'cell_collected'): 'You recovered the energy cell.',
}
_SURFACES = {'left_bank': 'starting bank', 'far_bank': 'raised bank', 'deck': 'bridge deck',
             'left_wall': 'left wall', 'right_wall': 'right wall'}


def _recent_consequences(events, role, sample_tick, *, surfaces=_SURFACES):
    rows = []
    for event in reversed(events):
        if event.get('role') != role:
            continue
        tick, kind = event.get('tick'), event.get('kind')
        if type(tick) is not int or not 1 <= tick <= sample_tick or type(kind) is not str:
            continue
        text = _MOTION.get(kind) or _INTERACTION.get((role, kind))
        if kind == 'blocked':
            action = event.get('action')
            if action in ('VENT', 'REROUTE') and event.get('reason') == 'speed_or_support':
                text = f'Your {action} requires ground at walking speed or slower.'
            elif action in ('BRAKE', 'EMERGENCY_STOP'):
                text = f'Your {action} requires ground support.'
            elif action in ('JUMP', 'COLLECT', 'VENT', 'REROUTE'):
                text = f'Your {action} attempt was blocked.'
        if text is None:
            continue
        surface = event.get('surface')
        if kind in ('landing', 'side_contact', 'underside_contact') and isinstance(surface, str) and surface in surfaces:
            text += f' Contact with the {surfaces[surface]}.'
        rows.append({'tick': tick, 'kind': kind, 'text': text})
        if len(rows) == 6:
            break
    return list(reversed(rows))


def _column(x: int) -> int:
    nearest = (x + physics.TILE // 2) // physics.TILE
    return max(0, min(_SCHEMATIC.width - 1, nearest))


def _schematic_columns(world: physics.World):
    return tuple(_column(world.robots[name].x) for name in ROLES)


def sample_flux_circuit(world: physics.World) -> flux_view.CircuitSample:
    """Freeze the same columns, circuit state and own height available to FLUX."""
    return flux_view.CircuitSample(_schematic_columns(world), world.robots['FLUX'].y,
                                   world.bridge_powered, world.cell_collected, world.exit_unlocked)


def sample_pyra_thermal(world: physics.World) -> pyra_view.ThermalSample:
    """Freeze the columns, motor heat, own height and bridge state visible to PYRA."""
    return pyra_view.ThermalSample(_schematic_columns(world), world.heat, world.robots['PYRA'].y,
                                   world.bridge_powered, world.exit_unlocked)


def surface(solid):
    return solid.left, solid.right, solid.top


def actors(world):
    return tuple(Actor(role, robot.x, robot.y, robot.facing, robot.pose)
                 for role in ROLES for robot in (world.robots[role],))


def _image(world: physics.World, role: str, window: int) -> bytes:
    if role in ('PYRA', 'FLUX'):
        # Retain the approved projection at integer tiles, including the
        # public sub-tile positions and heights supported by the new HUD.
        floor = pyra_view._LEFT if role == 'PYRA' else flux_view._LEFT
        feet = tuple((a.role, round(px(a.x / physics.TILE)), floor - round(a.y * DX / physics.TILE))
                     for a in actors(world))
        if role == 'PYRA':
            return pyra_view.render_thermal_bloom(sample_pyra_thermal(world), feet)
        return flux_view.render_circuit_relief(sample_flux_circuit(world), feet, px(physics.CELL_X // physics.TILE))
    exit_prop = 'exit-open' if world.exit_unlocked else 'exit-closed'
    marks = [
        Mark(physics.EXIT_X, physics.BANK_HEIGHT, 'Exit', EXIT, exit_prop),
        Mark(physics.MOTOR_X, 0, '', CONSOLE, 'motor-console'),
    ]
    if world.bridge_powered:
        marks.append(Mark((physics.GAP_LEFT + physics.GAP_RIGHT) // 2, physics.DECK.top,
                          'Bridge deck', DECK, row=DECK_ROW))
    if role == 'SPECTRA' and not world.shard_collected:
        marks.append(Mark(physics.SHARD_X, physics.BANK_HEIGHT + 45, 'Shard', SHARD, 'memory-shard'))
    return render_player_view(role, window, world.tick, VIEWPORT, banks=tuple(map(surface, physics.BANKS)),
                              decks=(surface(physics.DECK),) if world.bridge_powered else (),
                              actors=actors(world), marks=marks)


def observe(world: physics.World, role: str, window: int, settings, *, consequences=()) -> Observation:
    """Sample just this role. No complete snapshot or free-form events are needed."""
    if role not in ROLES or type(window) is not int or window < 1:
        raise ValueError('An active role and a positive decision window are required')
    robot = world.robots[role]
    if role == 'SPECTRA':
        feedback = {'shard_recovered': world.shard_collected}
    elif role == 'FLUX':
        feedback = {'cell_recovered': world.cell_collected}
    else:
        feedback = {'coolant_available': world.coolant >= physics.VENT_COOLANT}
    feedback['recent_consequences'] = _recent_consequences(consequences, role, world.tick)
    hud = {
        'schema': HUD_VERSION, 'role': role, 'window': window, 'sample_tick': world.tick,
        'sensor_format': SENSOR_FORMATS[role],
        'schematic': _SENSOR_GUIDES[role] + ' S, P and F locate the robots. '
                     'Platform heights and robot poses are drawn at the sampled tick. '
                     'Use the HUD for exact own height, motion and ground support.',
        'units_per_tile': physics.TILE,
        'coordinates': 'x is the foot center and y is sole height, positive upward. '
                       'Positions and distances use subunits. Velocities use subunits per tick.',
        'self': {'x': robot.x, 'y': robot.y, 'vx': robot.vx, 'vy': robot.vy,
                 'grounded': robot.grounded, 'facing': robot.facing},
        'terrain': {'columns': _SCHEMATIC.width, 'gap_left': physics.GAP_LEFT,
                    'gap_right': physics.GAP_RIGHT, 'left_height': physics.LEFT_BANK.top,
                    'deck_height': physics.DECK.top, 'far_height': physics.BANK_HEIGHT},
        'movement': {'ticks_per_second': physics.TICK_RATE, 'drive': physics.DRIVE,
                     'half_width': physics.HALF_WIDTH, 'height': physics.HEIGHT,
                     'jump_impulse': physics.JUMP_IMPULSE, 'gravity': physics.GRAVITY},
        'limits': {'window_ticks': settings.window_ticks, 'action_points': settings.action_points,
                   'max_commands': getattr(settings, 'max_commands', MAX_COMMANDS),
                   'max_run_ticks': MAX_RUN_TICKS, 'run_ticks_per_point': RUN_TICKS_PER_POINT,
                   'action_cost': ACTION_COST},
        'interactions': {'motor_range': physics.MOTOR_RANGE, 'collect_radius': physics.COLLECT_RADIUS,
                         'exit_radius': physics.EXIT_RADIUS, 'heat_limit': physics.HEAT_LIMIT,
                         'vent_cooling': physics.VENT_COOLING, 'vent_coolant': physics.VENT_COOLANT,
                         'reroute_heat': physics.REROUTE_HEAT, 'reroute_energy': physics.REROUTE_ENERGY},
        'resources': {'energy': world.energy, 'coolant': world.coolant},
        'your_objective': _GOALS[role], 'your_feedback': feedback,
        'mission': 'Power the bridge, recover the shard, and bring all three robots onto the '
                   'ground at the marked exit. Its lamp lights when the bridge and shard are ready.',
    }
    if world.momentum:
        hud['schema'] = 'realtime-hud-v3'
        hud['movement'].update(physics.movement_hud(world.robots[role]))
        hud.setdefault('limits', {}).update(window_ticks=settings.window_ticks, max_commands=settings.max_commands,
                                            action_points=settings.action_points, walk_ticks_per_point=30)
    return Observation(role, window, json.dumps(hud, sort_keys=True, separators=(',', ':')),
                       _image(world, role, window))
