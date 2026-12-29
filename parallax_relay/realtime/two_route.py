"""Two-route development room and its role-local offline playtest fixtures."""

import asyncio
from dataclasses import dataclass, field, replace
from io import BytesIO
import json
import math

from PIL import Image, ImageColor

from ..illustration import (
    CONSOLE, EXIT, FLUX_POSITION, Mark, POSITION_ROW, SENSOR_FORMATS, SHARD, SIZE, Viewport, render_player_view,
)
from ..protocol import ModelReply, Observation, ROLES, Usage
from ..providers import ProviderError
from . import flux_view, pyra_view
from . import physics as p
from .sensor_art import Field
from .discussion import VOTES
from .observations import VIEWPORT, _recent_consequences, actors, surface
from .players import _command
from .wire import TWO_ROUTE_HUD


ROOM_VERSION = 'two-route-physics-v1'
ROOM_NAME = 'Two-route development room'
LEGACY_RELAY_ROOM_VERSION = 'two-route-relay-walk-v1'
RELAY_ROOM_VERSION = 'two-route-relay-walk-v2'
RELAY_ROOM_VERSIONS = (LEGACY_RELAY_ROOM_VERSION, RELAY_ROOM_VERSION)
RELAY_ROOM_NAME = 'Two Route relay walk'
RELAY_EXTENSION = 28 * p.TILE
RELAY_EXIT_GAP = 4 * p.TILE
RELAY_READ_RANGE = 22 * p.TILE
CENTER = 6 * p.TILE
START_BANK = p.Solid('island', 9 * p.TILE // 2, 15 * p.TILE // 2, p.FALL_LIMIT - p.HEIGHT, 0)
MOTOR_REACH = p.TILE // 2
DEFAULT_ROUTE = 'left'
MISSING_CALLOUT_POLICIES = ('guess-left', 'hold-one-window')
START_OFFSETS = dict(zip(ROLES, (-p.HALF_WIDTH, 0, p.HALF_WIDTH)))
REGROUP_CUE_WINDOW = 7
MISSED_BROADCAST_WINDOW = 8
NEUTRAL_VOTE_WINDOW = 9


@dataclass(frozen=True)
class Route:
    direction: int
    motor: int
    shard: int
    exit: int
    bank: p.Solid
    deck: p.Solid

    @property
    def lip(self) -> int:
        face = self.bank.right if self.direction < 0 else self.bank.left
        return face - self.direction * p.HALF_WIDTH


ROUTES = {
    'left': Route(-1, 5 * p.TILE, p.TILE, 0,
                  p.Solid('left_bank', p.LEFT_EDGE, 2 * p.TILE, p.FALL_LIMIT - p.HEIGHT, p.BANK_HEIGHT),
                  p.Solid('left_deck', 2 * p.TILE, START_BANK.left, p.DECK.bottom, 0)),
    'right': Route(1, 7 * p.TILE, 11 * p.TILE, p.EXIT_X,
                   p.Solid('right_bank', 10 * p.TILE, p.RIGHT_EDGE, p.FALL_LIMIT - p.HEIGHT, p.BANK_HEIGHT),
                   p.Solid('right_deck', START_BANK.right, 10 * p.TILE, p.DECK.bottom, 0)),
}
BANKS = (ROUTES['left'].bank, START_BANK, ROUTES['right'].bank)
def _relay_geometry(extension):
    routes = {
        name: replace(route, exit=route.exit + route.direction * extension,
                      bank=(replace(route.bank, left=route.bank.left - extension) if route.direction < 0
                            else replace(route.bank, right=route.bank.right + extension)))
        for name, route in ROUTES.items()
    }
    return (routes, (routes['left'].bank, START_BANK, routes['right'].bank),
            Viewport(p.LEFT_EDGE - extension, p.RIGHT_EDGE + extension))


RELAY_ROUTES, RELAY_BANKS, RELAY_VIEWPORT = _relay_geometry(RELAY_EXTENSION)
_SURFACES = {solid.name: solid.name.replace('_', ' ')
             for solid in (*BANKS, ROUTES['left'].deck, ROUTES['right'].deck)}


def _route_geometry(routes) -> dict:
    return {name: {'motor': route.motor, 'shard': route.shard, 'exit': route.exit,
                   'bank': [route.bank.left, route.bank.right, route.bank.top],
                   'deck': [route.deck.left, route.deck.right]}
            for name, route in routes.items()}


@dataclass(frozen=True)
class Trial:
    viable_route: str = 'right'
    first_callout_delay: float = 0.45
    missing_callout: str = 'guess-left'
    suppress_callout: bool = False
    follow_flux: bool = False
    stop_flux_at_fork: bool = False
    travel_vote: str | None = None
    travel_checkpoints: bool = False
    relay_walk: bool = False

    @property
    def extended_walk(self) -> bool:
        return self.travel_checkpoints or self.travel_vote is not None

    def __post_init__(self):
        if self.relay_walk and self.extended_walk:
            raise ValueError('The relay room takes no synthetic travel cues')
        if self.travel_checkpoints and self.travel_vote is not None:
            raise ValueError('Select checkpoints or a constant travel vote')
        if self.travel_vote is not None and self.travel_vote not in VOTES:
            raise ValueError('Invalid travel fixture vote')
        if self.viable_route not in ROUTES:
            raise ValueError('Unknown viable route')
        if not math.isfinite(self.first_callout_delay) or not 0 <= self.first_callout_delay <= 600:
            raise ValueError('Expected a first callout delay between 0 and 600 seconds')
        if self.missing_callout not in MISSING_CALLOUT_POLICIES:
            raise ValueError('Unknown missing-callout policy')


@dataclass
class TwoRouteWorld(p.World):
    viable_route: str = 'right'
    powered_route: str | None = None
    motor_heat: dict[str, int] = field(default_factory=lambda: dict.fromkeys(ROUTES, p.HEAT_LIMIT))

    routes = ROUTES
    banks = BANKS
    viewport = VIEWPORT
    room_name = ROOM_NAME
    room_version = ROOM_VERSION

    def surfaces(self) -> tuple[p.Solid, ...]:
        return (*self.banks, self.routes[self.powered_route].deck) if self.powered_route else self.banks

    def travel_target(self) -> int | None:
        return self.routes[self.powered_route].exit if self.exit_unlocked else None

    def remember_checkpoint(self, robot: p.Robot) -> None:
        if (robot.grounded and robot.y == START_BANK.top
                and START_BANK.left + p.HALF_WIDTH <= robot.x <= START_BANK.right - p.HALF_WIDTH):
            robot.checkpoint_x = robot.x

    def operate_motor(self, role: str, action: str, solids: tuple[p.Solid, ...]) -> dict:
        robot = self.robots[role]
        name, route = min(self.routes.items(), key=lambda item: abs(robot.x - item[1].motor))
        owner = 'PYRA' if action == 'VENT' else 'FLUX'
        if (role != owner or robot.y != START_BANK.top or abs(robot.x - route.motor) > MOTOR_REACH
                or not robot.grounded or not p._supported(robot, solids)):
            return p._event(self, 'blocked', f'{role} could not reach a route motor.', role, action=action)
        if action == 'VENT':
            if self.coolant < p.VENT_COOLANT or self.motor_heat[name] <= p.HEAT_LIMIT - p.REROUTE_HEAT:
                reason = 'The motor could not be vented.'
                if self.momentum:
                    reason = 'No coolant left.' if self.coolant < p.VENT_COOLANT else 'The motor is cool enough.'
                return p._event(self, 'blocked', reason, role, action=action)
            self.coolant -= p.VENT_COOLANT
            self.motor_heat[name] = max(0, self.motor_heat[name] - p.VENT_COOLING)
            return p._event(self, 'vented', f'PYRA vented the {name} motor.', role, route=name)
        if (name != self.viable_route or self.powered_route or self.energy < p.REROUTE_ENERGY
                or self.motor_heat[name] + p.REROUTE_HEAT > p.HEAT_LIMIT):
            reason = f'The {name} motor rejected the power transfer.'
            if self.momentum:
                reason = ('A bridge is already powered.' if self.powered_route else
                          'Insufficient energy for the motor.' if self.energy < p.REROUTE_ENERGY else
                          'Vent the hot motor first.' if self.motor_heat[name] + p.REROUTE_HEAT > p.HEAT_LIMIT
                          else reason)
            return p._event(self, 'blocked', reason, role, action=action, route=name)
        self.powered_route = name
        self.bridge_powered = True
        self.energy -= p.REROUTE_ENERGY
        self.motor_heat[name] += p.REROUTE_HEAT
        return p._event(self, 'rerouted', f'FLUX powered the {name} bridge.', role, route=name)

    def collect(self, role: str) -> dict:
        robot = self.robots[role]
        if (role == 'SPECTRA' and self.powered_route and not self.shard_collected
                and robot.grounded and robot.y == p.BANK_HEIGHT
                and abs(robot.x - self.routes[self.powered_route].shard) <= p.COLLECT_RADIUS):
            self.shard_collected = True
            return p._event(self, 'shard_collected', 'SPECTRA recovered the memory shard.', role)
        return p._event(self, 'blocked', f'{role} found nothing to collect here.', role, action='COLLECT')

    def at_exit(self, robot: p.Robot) -> bool:
        return bool(self.powered_route and robot.grounded and robot.y == p.BANK_HEIGHT
                    and abs(robot.x - self.routes[self.powered_route].exit) <= p.EXIT_RADIUS)

    def snapshot(self) -> dict:
        state = super().snapshot()
        state.pop('heat')
        state.pop('cell_collected')
        state['two_route'] = {'powered_route': self.powered_route, 'routes': _route_geometry(self.routes),
                              'island': [START_BANK.left, START_BANK.right, START_BANK.top]}
        return state

    def replay_state(self) -> dict:
        return {**super().replay_state(), 'viable_route': self.viable_route, 'motor_heat': self.motor_heat}


@dataclass
class RelayWalkWorld(TwoRouteWorld):
    relay_heat: int = p.HEAT_LIMIT
    relay_opened: bool = False

    routes = RELAY_ROUTES
    banks = RELAY_BANKS
    viewport = RELAY_VIEWPORT
    room_name = RELAY_ROOM_NAME
    room_version = RELAY_ROOM_VERSION
    relay_read_range = RELAY_READ_RANGE

    def horizontal_bounds(self) -> tuple[int, int]:
        return self.viewport.left, self.viewport.right

    @property
    def exit_unlocked(self) -> bool:
        return super().exit_unlocked and self.relay_opened

    @property
    def relay_x(self) -> int | None:
        if self.powered_route is None:
            return None
        route = self.routes[self.powered_route]
        return route.exit - route.direction * RELAY_EXIT_GAP

    def relay_reading(self, role):
        robot = self.robots[role]
        if (role == 'PYRA' and self.shard_collected and not self.relay_opened and self.relay_x is not None
                and robot.grounded and robot.y == p.BANK_HEIGHT
                and abs(robot.x - self.relay_x) <= self.relay_read_range):
            return self.relay_heat
        return None

    def travel_target(self) -> int | None:
        if self.exit_unlocked:
            return self.routes[self.powered_route].exit
        if not self.shard_collected or self.relay_x is None:
            return None
        direction = self.routes[self.powered_route].direction
        # A routine plan is capped at the relay. Once a robot reaches it or
        # passes it during full discussion, force a checkpoint broadcast.
        if all(direction * (self.relay_x - robot.x) > p.HALF_WIDTH for robot in self.robots.values()):
            return self.relay_x
        return None

    def operate_motor(self, role: str, action: str, solids: tuple[p.Solid, ...]) -> dict:
        robot = self.robots[role]
        relay_x = self.relay_x
        if relay_x is None or robot.y != p.BANK_HEIGHT or abs(robot.x - relay_x) > MOTOR_REACH:
            return super().operate_motor(role, action, solids)
        owner = 'PYRA' if action == 'VENT' else 'FLUX'
        if (role != owner or self.relay_opened or not self.shard_collected or
                not all(r.grounded and r.y == p.BANK_HEIGHT and abs(r.x - relay_x) <= p.TILE
                        and p._supported(r, solids) for r in self.robots.values())):
            return p._event(self, 'blocked', 'The team must assemble at the relay before servicing it.',
                            role, action=action)
        if action == 'VENT':
            if self.coolant >= p.VENT_COOLANT and self.relay_heat > p.HEAT_LIMIT - p.REROUTE_HEAT:
                self.coolant -= p.VENT_COOLANT
                self.relay_heat = max(0, self.relay_heat - p.VENT_COOLING)
                return p._event(self, 'relay_vented', 'PYRA vented the exit relay.', role)
        elif self.energy >= p.REROUTE_ENERGY and self.relay_heat + p.REROUTE_HEAT <= p.HEAT_LIMIT:
            self.energy -= p.REROUTE_ENERGY
            self.relay_heat += p.REROUTE_HEAT
            self.relay_opened = True
            return p._event(self, 'relay_powered', 'FLUX powered the exit relay.', role)
        reason = 'The exit relay rejected the operation.'
        if self.momentum:
            if action == 'VENT':
                reason = 'No coolant left.' if self.coolant < p.VENT_COOLANT else 'The relay is cool enough.'
            else:
                reason = 'Insufficient energy.' if self.energy < p.REROUTE_ENERGY else 'Vent the hot relay first.'
        return p._event(self, 'blocked', reason, role, action=action)

    def snapshot(self) -> dict:
        state = super().snapshot()
        state['two_route']['relay'] = self.relay_status()
        return state

    def relay_status(self) -> dict:
        return {'x': self.relay_x, 'opened': self.relay_opened, 'shard_recovered': self.shard_collected}

    def replay_state(self) -> dict:
        return {**super().replay_state(), 'relay_heat': self.relay_heat}


class LegacyRelayWalkWorld(RelayWalkWorld):
    """Restore version 1 geometry when replaying recorded runs."""

    routes, banks, viewport = _relay_geometry(12 * p.TILE)
    room_version = LEGACY_RELAY_ROOM_VERSION
    relay_read_range = 3 * p.TILE


def initial_world(viable_route: str, *, room_version=ROOM_VERSION) -> TwoRouteWorld:
    if viable_route not in ROUTES:
        raise ValueError('Unknown viable route')
    spawns = {role: CENTER + offset for role, offset in START_OFFSETS.items()}
    robots = {role: p.Robot(x, x) for role, x in spawns.items()}
    if room_version in RELAY_ROOM_VERSIONS:
        world_class = RelayWalkWorld if room_version == RELAY_ROOM_VERSION else LegacyRelayWalkWorld
        heat = p.HEAT_LIMIT if viable_route == 'right' else p.HEAT_LIMIT - p.REROUTE_HEAT
        return world_class(robots, viable_route=viable_route, relay_heat=heat)
    if room_version != ROOM_VERSION:
        raise ValueError('Unknown Two Route room version')
    return TwoRouteWorld(robots, viable_route=viable_route)


_LEGENDS = {
    'FLUX': 'CLOSED shows which circuit can be powered. Only powered wires glow with arrows. '
            'A circuit trace does not support movement.',
    'PYRA': 'The numbered thermal readings show the heat of each motor.',
    'SPECTRA': 'Purple crystals labeled Shard mark the remaining memory shards.',
}
_OBJECTIVES = {
    'FLUX': 'Read your circuit, announce the viable route, then power it after PYRA vents its motor.',
    'PYRA': 'Use the public callout to choose a motor and vent it.',
    'SPECTRA': 'Use the public callout to choose a route and collect its shard after crossing.',
}


def _player_image(world: TwoRouteWorld, role: str, window: int) -> bytes:
    decks = (surface(world.routes[world.powered_route].deck),) if world.powered_route else ()
    banks = tuple(map(surface, world.banks))
    if role in ('PYRA', 'FLUX'):
        exits = [(r.exit, r.bank.top, name == world.powered_route and world.exit_unlocked)
                 for name, r in world.routes.items()]
        floor = pyra_view._LEFT if role == 'PYRA' else flux_view._LEFT
        field = Field.project(world.viewport, floor, actors(world), banks + decks, exits)
        if role == 'PYRA':
            motors = tuple((world.viewport.x(r.motor), world.motor_heat[name]) for name, r in world.routes.items())
            if isinstance(world, RelayWalkWorld) and (heat := world.relay_reading(role)) is not None:
                motors = ((world.viewport.x(world.relay_x), heat),)
            return pyra_view.render_motors(field, motors)
        circuits = []
        for name, route in world.routes.items():
            near, far = route.deck.left, route.deck.right
            if route.direction < 0:
                near, far = far, near
            circuits.append(flux_view.Circuit(
                world.viewport.x(route.motor), world.viewport.x(near), world.viewport.x(far),
                floor - round(route.bank.top * world.viewport.scale),
                name == world.powered_route, name == world.viable_route))
        return flux_view.render_circuits(field, tuple(circuits), ())
    marks = []
    for name, route in world.routes.items():
        powered = world.powered_route == name
        unlocked = powered and world.exit_unlocked
        marks.append(Mark(route.exit, route.bank.top, f'{name.title()} exit', EXIT,
                          'exit-open' if unlocked else 'exit-closed'))
        marks.append(Mark(route.motor, 0, '', CONSOLE, 'motor-console'))
        if role == 'SPECTRA' and not (powered and world.shard_collected):
            marks.append(Mark(route.shard, route.bank.top + 45, 'Shard', SHARD, 'memory-shard'))
    if isinstance(world, RelayWalkWorld) and world.relay_x is not None:
        marks.append(Mark(world.relay_x, p.BANK_HEIGHT, 'Relay', CONSOLE, 'motor-console'))
    return render_player_view(role, window, world.tick, world.viewport, banks=banks,
                              decks=decks, actors=actors(world), marks=marks)


def observe(world: TwoRouteWorld, role: str, window: int, *, settings=None, consequences=(),
            travel_checkpoints=False) -> Observation:
    robot = world.robots[role]
    hud = {
        'schema': 'two-route-hud-v1', 'role': role, 'window': window, 'sample_tick': world.tick,
        'sensor_format': SENSOR_FORMATS[role], 'schematic': _LEGENDS[role] + ' S, P and F mark robot positions. '
                     'Only the drawn bridge deck on powered_route supports crossing a gap.',
        'self': {'x': robot.x, 'y': robot.y, 'grounded': robot.grounded},
        'powered_route': world.powered_route,
        'routes': {name: {'motor': route.motor, 'lip': route.lip, 'exit': route.exit}
                   for name, route in world.routes.items()},
        'your_objective': _OBJECTIVES[role],
        'mission': 'Power a bridge, recover its shard and bring all three robots to its raised exit.',
    }
    if role == 'SPECTRA':
        hud['shards'] = {name: route.shard for name, route in world.routes.items()}
        hud['shard_recovered'] = world.shard_collected
    # Preserve the original fixture projection. Only provider requests need the
    # full movement contract, which must never include the circuit selection.
    if settings is not None:
        hud.update({
            'schema': TWO_ROUTE_HUD,
            'units_per_tile': p.TILE,
            'coordinates': 'Foot center x increases right, sole height y increases up. Distances in subunits, '
                           'drive and velocities in subunits per tick. Terrain arrays are [left, right, top].',
            'windows_remaining_including_this': settings.max_windows - window + 1,
            'island': [START_BANK.left, START_BANK.right, START_BANK.top],
            'movement': {'ticks_per_second': p.TICK_RATE, 'drive': p.DRIVE, 'half_width': p.HALF_WIDTH,
                         'height': p.HEIGHT, 'jump_impulse': p.JUMP_IMPULSE, 'gravity': p.GRAVITY},
            'interactions': {'motor_range': MOTOR_REACH, 'exit_radius': p.EXIT_RADIUS,
                             'collect_radius': p.COLLECT_RADIUS, 'heat_limit': p.HEAT_LIMIT,
                             'vent_cooling': p.VENT_COOLING, 'vent_coolant': p.VENT_COOLANT,
                             'reroute_heat': p.REROUTE_HEAT, 'reroute_energy': p.REROUTE_ENERGY},
            'resources': {'energy': world.energy, 'coolant': world.coolant},
            'exit_unlocked': world.exit_unlocked,
            'your_feedback': {'recent_consequences': _recent_consequences(
                consequences, role, world.tick, surfaces=_SURFACES)},
        })
        if travel_checkpoints and role == 'PYRA' and window == REGROUP_CUE_WINDOW and world.exit_unlocked:
            hud['your_feedback']['thermal_self_check'] = 'review'
        hud['self'].update(vx=robot.vx, vy=robot.vy, facing=robot.facing)
        for name, route in world.routes.items():
            hud['routes'][name].update(bank=[route.bank.left, route.bank.right, route.bank.top],
                                       deck=[route.deck.left, route.deck.right, route.deck.top])
        if isinstance(world, RelayWalkWorld):
            hud['service_relay'] = world.relay_status()
            hud['mission'] = 'Power a bridge, collect the shard, service the exit relay together and extract.'
            if (heat := world.relay_reading(role)) is not None:
                hud['your_relay_heat'] = heat
    if world.momentum:
        hud['schema'] = 'two-route-hud-v3'
        hud['movement'].update(p.movement_hud(world.robots[role]))
        hud.setdefault('limits', {}).update(window_ticks=settings.window_ticks, max_commands=settings.max_commands,
                                            action_points=settings.action_points, walk_ticks_per_point=30)
    return Observation(role, window, json.dumps(hud, separators=(',', ':')), _player_image(world, role, window))


def sensor_description(world: TwoRouteWorld, role: str) -> str:
    if role == 'FLUX':
        return f'The {world.viable_route} circuit is closed.'
    if role == 'PYRA':
        if isinstance(world, RelayWalkWorld) and (heat := world.relay_reading(role)) is not None:
            return f'Exit relay heat: {heat}.'
        return 'Motor heat: ' + ', '.join(f'{route} {heat}' for route, heat in world.motor_heat.items()) + '.'
    sides = [name for name in ROUTES if not (world.powered_route == name and world.shard_collected)]
    return 'Optical scene. Remaining shard sites: ' + ' and '.join(sides) + '.'


def _read_circuit(observation: Observation, routes: dict) -> str:
    with Image.open(BytesIO(observation.image_png)) as image:
        viewport = RELAY_VIEWPORT if 'service_relay' in observation.hud else VIEWPORT
        centers = flux_view.circuit_status_centers(tuple(viewport.x(route['motor']) for route in routes.values()))
        closed = [name for name, x in zip(routes, centers)
                  if image.getpixel((x, 47)) == ImageColor.getrgb(flux_view._MINT)]
    if len(closed) != 1:
        raise ValueError('Expected one closed circuit on the FLUX feed')
    return closed[0]


def _visible_flux_route(observation: Observation, routes: dict) -> str | None:
    """Read the visible FLUX position on the public location scale."""
    try:
        with Image.open(BytesIO(observation.image_png)) as image:
            if image.format != 'PNG' or image.mode != 'RGB' or image.size != SIZE:
                return None
            row, color = ((265, ImageColor.getrgb('#dcd1ff')) if observation.role == 'PYRA'
                          else (POSITION_ROW + 3, FLUX_POSITION))
            marks = [x for x in range(image.width) if image.getpixel((x, row)) == color]
    except OSError:
        return None
    if len(marks) != 1:
        return None
    viewport = RELAY_VIEWPORT if 'service_relay' in observation.hud else VIEWPORT
    marker = marks[0]
    return next((name for name, route in routes.items()
                 if viewport.x(route['motor'] - MOTOR_REACH) < marker
                 < viewport.x(route['motor'] + MOTOR_REACH)), None)


_CALLOUTS = {name: f'The {name} circuit is closed. Take the {name} route.' for name in ROUTES}


def _run_to(x: int, target: int) -> dict:
    distance = target - x
    return _command('RUN', direction=1 if distance > 0 else -1, ticks=abs(distance) // p.DRIVE)


def _relay_plan(request, relay, route):
    hud = request.observation.hud
    x = hud['self']['x']
    target = route['exit'] if relay['opened'] else relay['x']
    if not relay['shard_recovered']:
        target = hud['shards'][hud['powered_route']] if request.role == 'SPECTRA' else relay['x']
        if request.role == 'SPECTRA' and abs(x - target) <= p.COLLECT_RADIUS:
            return [_command('COLLECT')]
        if request.role != 'SPECTRA':
            return []
    limit = p.EXIT_RADIUS if relay['opened'] else p.DRIVE - 1
    if abs(x - target) > limit:
        action = _run_to(x, target)
        action['ticks'] = min(64, action['ticks'])
        return [action]
    if not relay['opened']:
        heat = hud.get('your_relay_heat')
        if request.role == 'PYRA' and heat is not None and heat > p.HEAT_LIMIT - p.REROUTE_HEAT:
            return [_command('VENT')]
        if request.role == 'FLUX' and any(
                m.role == 'PYRA' and m.text in (_HOT_RELAY, _READY_RELAY) for m in request.messages):
            return [_command('REROUTE')]
    return []


_HOT_RELAY = 'The exit relay is hot. I will vent it before FLUX powers it.'
_READY_RELAY = 'The exit relay is cool enough. FLUX can power it.'


def _plan(request, circuit: str | None, missing_callout: str, follow_flux: bool) -> list[dict]:
    hud = request.observation.hud
    x = hud['self']['x']
    powered = hud['powered_route']
    if powered:
        route = hud['routes'][powered]
        if hud['self']['y'] == p.BANK_HEIGHT:
            if (relay := hud.get('service_relay')) is not None:
                return _relay_plan(request, relay, route)
            if abs(x - route['exit']) <= p.EXIT_RADIUS:
                return []
            return [_run_to(x, route['exit'])]
        if x != route['lip']:
            return [_run_to(x, route['lip'])]
        direction = 1 if route['exit'] > x else -1
        # One jump clears the raised face. Let SPECTRA land beside the shard
        # before collecting it, then walk the last tile to extraction.
        if request.role == 'SPECTRA':
            return [_command('RUN', direction=direction, ticks=30, jump_at=0),
                    _command('WAIT', ticks=8), _command('COLLECT'),
                    _command('RUN', direction=direction, ticks=16)]
        return [_command('RUN', direction=direction, ticks=42, jump_at=0)]

    announced = next((name for message in request.messages for name, callout in _CALLOUTS.items()
                      if message.role == 'FLUX' and message.text == callout), None)
    selected = circuit or announced
    if selected is None and follow_flux and request.window >= 2:
        selected = _visible_flux_route(request.observation, hud['routes'])
        if selected is None:
            return []
    if selected is None and request.window == 1 and missing_callout == 'hold-one-window':
        return []
    route = hud['routes'][selected or DEFAULT_ROUTE]
    target = route['motor'] + START_OFFSETS[request.role]
    if x != target:
        return [_run_to(x, target)]
    if request.role in ('PYRA', 'FLUX'):
        return [_command('VENT' if request.role == 'PYRA' else 'REROUTE')]
    return []


class TrialAgent:
    """Choose from role-local inputs and admitted chat."""

    def __init__(self, role: str, *, first_callout_delay: float, missing_callout: str,
                 suppress_callout: bool, paced: bool, follow_flux: bool = False,
                 stop_flux_at_fork: bool = False, travel_vote=None, travel_checkpoints=False):
        self.role = role
        self.first_callout_delay = first_callout_delay
        self.missing_callout = missing_callout
        self.suppress_callout = suppress_callout
        self.paced = paced
        self.follow_flux = follow_flux
        self.stop_flux_at_fork = stop_flux_at_fork
        self.travel_vote = travel_vote
        self.travel_checkpoints = travel_checkpoints

    async def respond(self, request) -> ModelReply:
        if request.role != self.role:
            raise ValueError('Request assigned to a different player')
        if (self.travel_checkpoints and request.phase == 'broadcast' and self.role == 'FLUX'
                and request.window == MISSED_BROADCAST_WINDOW):
            # Exercise the normal timeout path without sending or waiting on a request.
            raise ProviderError('timeout', retryable=True)
        delay = 0.15 if self.paced else 0.0
        if (self.role == 'FLUX' and request.phase == 'broadcast' and request.window == 1
                and not self.suppress_callout):
            delay = self.first_callout_delay
        if delay:
            await asyncio.sleep(delay)
        circuit = _read_circuit(request.observation, request.observation.hud['routes']) if self.role == 'FLUX' else None
        body = {'request_id': request.request_id, 'window': request.window}
        if request.phase == 'commit':
            actions = [] if self.role == 'FLUX' and self.stop_flux_at_fork else _plan(
                request, circuit, self.missing_callout, self.follow_flux)
            hud = request.observation.hud
            if getattr(request, 'momentum', False) and actions and actions[0]['jump_at'] is not None:
                # A launch at the lip first meets the face. Air steering resumes
                # after clearing it. At tick 35, braking lands at the shard.
                shard = self.role == 'SPECTRA'
                actions = [dict(actions[0], ticks=35 if shard else 51), _command('BRAKE', ticks=4)]
                if shard:
                    actions.append(_command('COLLECT'))
                    if not (self.travel_vote or self.travel_checkpoints or hud.get('service_relay')):
                        actions.extend([_command('RUN', actions[0]['direction'], 18), _command('BRAKE', ticks=4)])
            elif getattr(request, 'momentum', False):
                from .players import _approach
                if ((self.travel_vote or self.travel_checkpoints) and self.role == 'SPECTRA'
                        and hud['exit_unlocked'] and actions):
                    actions[0]['ticks'] = min(2, actions[0]['ticks'])
                actions = _approach(actions, hud)
            elif (self.travel_vote or self.travel_checkpoints) and self.role == 'SPECTRA' and actions:
                # The development fixture lands beside the shard, then takes
                # short walks to expose repeated safe scheduling opportunities.
                if actions[0]['jump_at'] is not None:
                    actions = [dict(actions[0], ticks=26), _command('WAIT', ticks=12), _command('COLLECT')]
                elif request.observation.hud['exit_unlocked']:
                    actions[0]['ticks'] = min(2, actions[0]['ticks'])
            body.update(actions=actions or [_command('WAIT', ticks=1)], notes='')
        elif self.role == 'PYRA' and 'your_relay_heat' in request.observation.hud:
            heat = request.observation.hud['your_relay_heat']
            body['message'] = _HOT_RELAY if heat > p.HEAT_LIMIT - p.REROUTE_HEAT else _READY_RELAY
        elif circuit and not self.suppress_callout and not request.observation.hud['powered_route']:
            body['message'] = _CALLOUTS[circuit]
        elif request.window == 1 and self.role == 'SPECTRA':
            body['message'] = ('Awaiting FLUX. Holding this window if we hear nothing.'
                               if self.missing_callout == 'hold-one-window' else
                               'Awaiting FLUX. Left if we hear nothing.')
        else:
            body['message'] = ''
        if getattr(request, 'experiment', False) and request.phase == 'broadcast':
            body['vote'] = 'neutral'
            if request.observation.hud['exit_unlocked']:
                body['vote'] = self.travel_vote if self.role == 'PYRA' and self.travel_vote else 'continue'
                if self.travel_checkpoints and self.role == 'PYRA':
                    feedback = request.observation.hud['your_feedback']
                    if feedback.get('thermal_self_check') == 'review':
                        body['vote'] = 'regroup'
                    elif request.window == NEUTRAL_VOTE_WINDOW:
                        body['vote'] = 'neutral'
            if (relay := request.observation.hud.get('service_relay')) is not None:
                if relay['shard_recovered']:
                    heat = request.observation.hud.get('your_relay_heat')
                    needs_vent = heat is not None and heat > p.HEAT_LIMIT - p.REROUTE_HEAT
                    body['vote'] = 'regroup' if needs_vent else 'continue'
        return ModelReply(json.dumps(body), Usage(0, 0))

    async def close(self):
        pass
