"""Two-route development room and its role-local offline playtest fixtures."""

import asyncio
from dataclasses import dataclass, field
from io import BytesIO
import json
import math

from PIL import Image, ImageDraw

from ..protocol import ModelReply, Observation, ROLES, Usage
from . import physics as p
from .observations import _recent_consequences
from .players import _command
from .wire import TWO_ROUTE_HUD


ROOM_VERSION = 'two-route-physics-v1'
ROOM_NAME = 'Two-route development room'
CENTER = 6 * p.TILE
START_BANK = p.Solid('island', 9 * p.TILE // 2, 15 * p.TILE // 2, p.FALL_LIMIT - p.HEIGHT, 0)
MOTOR_REACH = p.TILE // 2
DEFAULT_ROUTE = 'left'
MISSING_CALLOUT_POLICIES = ('guess-left', 'hold-one-window')
START_OFFSETS = dict(zip(ROLES, (-p.HALF_WIDTH, 0, p.HALF_WIDTH)))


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
_SURFACES = {solid.name: solid.name.replace('_', ' ')
             for solid in (*BANKS, ROUTES['left'].deck, ROUTES['right'].deck)}


def _route_geometry() -> dict:
    return {name: {'motor': route.motor, 'shard': route.shard, 'exit': route.exit,
                   'bank': [route.bank.left, route.bank.right, route.bank.top],
                   'deck': [route.deck.left, route.deck.right]}
            for name, route in ROUTES.items()}


@dataclass(frozen=True)
class Trial:
    viable_route: str = 'right'
    first_callout_delay: float = 0.45
    missing_callout: str = 'guess-left'
    suppress_callout: bool = False
    follow_flux: bool = False
    stop_flux_at_fork: bool = False

    def __post_init__(self):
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

    def surfaces(self) -> tuple[p.Solid, ...]:
        return (*BANKS, ROUTES[self.powered_route].deck) if self.powered_route else BANKS

    def remember_checkpoint(self, robot: p.Robot) -> None:
        if (robot.grounded and robot.y == START_BANK.top
                and START_BANK.left + p.HALF_WIDTH <= robot.x <= START_BANK.right - p.HALF_WIDTH):
            robot.checkpoint_x = robot.x

    def operate_motor(self, role: str, action: str, solids: tuple[p.Solid, ...]) -> dict:
        robot = self.robots[role]
        name, route = min(ROUTES.items(), key=lambda item: abs(robot.x - item[1].motor))
        owner = 'PYRA' if action == 'VENT' else 'FLUX'
        if (role != owner or robot.y != START_BANK.top or abs(robot.x - route.motor) > MOTOR_REACH
                or not robot.grounded or not p._supported(robot, solids)):
            return p._event(self, 'blocked', f'{role} could not reach a route motor.', role, action=action)
        if action == 'VENT':
            if self.coolant < p.VENT_COOLANT or self.motor_heat[name] <= p.HEAT_LIMIT - p.REROUTE_HEAT:
                return p._event(self, 'blocked', 'The motor could not be vented.', role, action=action)
            self.coolant -= p.VENT_COOLANT
            self.motor_heat[name] = max(0, self.motor_heat[name] - p.VENT_COOLING)
            return p._event(self, 'vented', f'PYRA vented the {name} motor.', role, route=name)
        if (name != self.viable_route or self.powered_route or self.energy < p.REROUTE_ENERGY
                or self.motor_heat[name] + p.REROUTE_HEAT > p.HEAT_LIMIT):
            return p._event(self, 'blocked', f'The {name} motor rejected the power transfer.',
                            role, action=action, route=name)
        self.powered_route = name
        self.bridge_powered = True
        self.energy -= p.REROUTE_ENERGY
        self.motor_heat[name] += p.REROUTE_HEAT
        return p._event(self, 'rerouted', f'FLUX powered the {name} bridge.', role, route=name)

    def collect(self, role: str) -> dict:
        robot = self.robots[role]
        if (role == 'SPECTRA' and self.powered_route and not self.shard_collected
                and robot.grounded and robot.y == p.BANK_HEIGHT
                and abs(robot.x - ROUTES[self.powered_route].shard) <= p.COLLECT_RADIUS):
            self.shard_collected = True
            return p._event(self, 'shard_collected', 'SPECTRA recovered the memory shard.', role)
        return p._event(self, 'blocked', f'{role} found nothing to collect here.', role, action='COLLECT')

    def at_exit(self, robot: p.Robot) -> bool:
        return bool(self.powered_route and robot.grounded and robot.y == p.BANK_HEIGHT
                    and abs(robot.x - ROUTES[self.powered_route].exit) <= p.EXIT_RADIUS)

    def snapshot(self) -> dict:
        state = super().snapshot()
        state.pop('heat')
        state.pop('cell_collected')
        state['two_route'] = {'powered_route': self.powered_route, 'routes': _route_geometry(),
                              'island': [START_BANK.left, START_BANK.right, START_BANK.top]}
        return state

    def replay_state(self) -> dict:
        return {**super().replay_state(), 'viable_route': self.viable_route, 'motor_heat': self.motor_heat}


def initial_world(viable_route: str) -> TwoRouteWorld:
    if viable_route not in ROUTES:
        raise ValueError('Unknown viable route')
    spawns = {role: CENTER + offset for role, offset in START_OFFSETS.items()}
    return TwoRouteWorld({role: p.Robot(x, x) for role, x in spawns.items()}, viable_route=viable_route)


_CIRCUIT_MARKS = {'left': (150, 78), 'right': (700, 78)}
_LIVE_TRACE = '#1b9d7e'
_IMAGE_SIZE = (850, 295)
_MARKER_STEM = (54, 78, 85)
_MARKER_ROWS = dict(zip(ROLES, (191, 207, 223)))
# The scan crosses FLUX's stem above its label and below the other two markers.
_FLUX_SCAN_ROW = _MARKER_ROWS['FLUX'] - 5
_LEGENDS = {
    'FLUX': 'The green CLOSED circuit can power its bridge. The other circuit is open.',
    'PYRA': 'The numbered thermal readings show the heat of each motor.',
    'SPECTRA': 'The gold diamonds show the memory shards on the raised banks.',
}
_OBJECTIVES = {
    'FLUX': 'Read your circuit, announce the viable route, then power it after PYRA vents its motor.',
    'PYRA': 'Use the public callout to choose a motor and vent it.',
    'SPECTRA': 'Use the public callout to choose a route and collect its shard after crossing.',
}


def _schematic_x(position: int) -> int:
    return 42 + (position - p.LEFT_EDGE) * 766 // (p.RIGHT_EDGE - p.LEFT_EDGE)


def _player_image(world: TwoRouteWorld, role: str, window: int) -> bytes:
    image = Image.new('RGB', _IMAGE_SIZE, '#edf1ea')
    draw = ImageDraw.Draw(image)
    x = _schematic_x

    draw.text((25, 18), f'{role}   |   Window {window}', fill='#203236', font_size=20)
    draw.text((25, 249), _LEGENDS[role], fill='#203236', font_size=16)
    for bank in BANKS:
        top = 175 - bank.top * 45 // p.TILE
        draw.rectangle((x(bank.left), top, x(bank.right), 215), fill='#c9a878')
    for name, route in ROUTES.items():
        label_x, _ = _CIRCUIT_MARKS[name]
        draw.text((label_x, 51), name.upper(), fill='#203236', anchor='mm', font_size=18)
        draw.line((x(route.deck.left), 175, x(route.deck.right), 175),
                  width=6 if world.powered_route == name else 1,
                  fill='#1b9d7e' if world.powered_route == name else '#778382')
        draw.rectangle((x(route.motor) - 8, 151, x(route.motor) + 8, 175), fill='#74452f')
        draw.text((x(route.exit), 152), 'EXIT', fill='#203236', anchor='ms', font_size=13)
        if role == 'FLUX':
            mark_x, mark_y = _CIRCUIT_MARKS[name]
            closed = world.viable_route == name
            draw.ellipse((mark_x - 8, mark_y - 8, mark_x + 8, mark_y + 8),
                         fill=_LIVE_TRACE if closed else '#778382')
            draw.text((mark_x, 100), 'CLOSED' if closed else 'OPEN', fill='#203236', anchor='mm', font_size=15)
        elif role == 'PYRA':
            draw.text((label_x, 87), f'Motor heat {world.motor_heat[name]}',
                      fill='#79372d', anchor='mm', font_size=18)
        elif not (world.shard_collected and world.powered_route == name):
            shard_x = x(route.shard)
            draw.polygon(((shard_x, 170), (shard_x - 8, 182), (shard_x, 194), (shard_x + 8, 182)), fill='#9d590f')
    for name in ROLES:
        robot = world.robots[name]
        robot_x = x(robot.x)
        row = _MARKER_ROWS[name]
        draw.line((robot_x, 175 - robot.y * 45 // p.TILE, robot_x, row), fill=_MARKER_STEM)
        draw.text((robot_x, row), name[0], fill='#203236', anchor='mm', font_size=15)
    with BytesIO() as stream:
        image.save(stream, format='PNG')
        return stream.getvalue()


def observe(world: TwoRouteWorld, role: str, window: int, *, settings=None, consequences=()) -> Observation:
    robot = world.robots[role]
    hud = {
        'schema': 'two-route-hud-v1', 'role': role, 'window': window, 'sample_tick': world.tick,
        'sensor_format': f'two-route-{role.lower()}-v1', 'schematic': _LEGENDS[role],
        'self': {'x': robot.x, 'y': robot.y, 'grounded': robot.grounded},
        'powered_route': world.powered_route,
        'routes': {name: {'motor': route.motor, 'lip': route.lip, 'exit': route.exit}
                   for name, route in ROUTES.items()},
        'your_objective': _OBJECTIVES[role],
        'mission': 'Power a bridge, recover its shard and bring all three robots to its raised exit.',
    }
    if role == 'SPECTRA':
        hud['shards'] = {name: route.shard for name, route in ROUTES.items()}
        hud['shard_recovered'] = world.shard_collected
    # Preserve the original fixture projection. Only provider requests need the
    # full movement contract, which must never include the circuit selection.
    if settings is not None:
        hud.update({
            'schema': TWO_ROUTE_HUD,
            'schematic': _LEGENDS[role] + ' S, P and F mark robot columns. A thick line is a powered deck.',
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
        hud['self'].update(vx=robot.vx, vy=robot.vy, facing=robot.facing)
        for name, route in ROUTES.items():
            hud['routes'][name].update(bank=[route.bank.left, route.bank.right, route.bank.top],
                                       deck=[route.deck.left, route.deck.right, route.deck.top])
    return Observation(role, window, json.dumps(hud, separators=(',', ':')), _player_image(world, role, window))


def sensor_description(world: TwoRouteWorld, role: str) -> str:
    if role == 'FLUX':
        return f'The {world.viable_route} circuit is closed.'
    if role == 'PYRA':
        return 'Motor heat: ' + ', '.join(f'{route} {heat}' for route, heat in world.motor_heat.items()) + '.'
    return 'Optical schematic with the left and right shard sites.'


def _read_circuit(png: bytes) -> str:
    with Image.open(BytesIO(png)) as image:
        live_color = (27, 157, 126)
        closed = [name for name, point in _CIRCUIT_MARKS.items() if image.getpixel(point) == live_color]
    if len(closed) != 1:
        raise ValueError('Expected one closed circuit in the FLUX feed')
    return closed[0]


def _visible_flux_route(observation: Observation, routes: dict) -> str | None:
    """Find a single FLUX marker clearly inside a motor's staging area."""
    try:
        with Image.open(BytesIO(observation.image_png)) as image:
            if image.format != 'PNG' or image.mode != 'RGB' or image.size != _IMAGE_SIZE:
                return None
            pixels = image.load()
            marks = [x for x in range(image.width) if pixels[x, _FLUX_SCAN_ROW] == _MARKER_STEM]
    except OSError:
        return None
    if len(marks) != 1:
        return None
    marker = marks[0]
    return next((name for name, route in routes.items()
                 if _schematic_x(route['motor'] - MOTOR_REACH) < marker
                 < _schematic_x(route['motor'] + MOTOR_REACH)), None)


_CALLOUTS = {name: f'The {name} circuit is closed. Take the {name} route.' for name in ROUTES}


def _run_to(x: int, target: int) -> dict:
    distance = target - x
    return _command('RUN', direction=1 if distance > 0 else -1, ticks=abs(distance) // p.DRIVE)


def _plan(request, circuit: str | None, missing_callout: str, follow_flux: bool) -> list[dict]:
    hud = request.observation.hud
    x = hud['self']['x']
    powered = hud['powered_route']
    if powered:
        route = hud['routes'][powered]
        if hud['self']['y'] == p.BANK_HEIGHT:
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
                 stop_flux_at_fork: bool = False):
        self.role = role
        self.first_callout_delay = first_callout_delay
        self.missing_callout = missing_callout
        self.suppress_callout = suppress_callout
        self.paced = paced
        self.follow_flux = follow_flux
        self.stop_flux_at_fork = stop_flux_at_fork

    async def respond(self, request) -> ModelReply:
        if request.role != self.role:
            raise ValueError('Request assigned to a different player')
        delay = 0.15 if self.paced else 0.0
        if (self.role == 'FLUX' and request.phase == 'broadcast' and request.window == 1
                and not self.suppress_callout):
            delay = self.first_callout_delay
        if delay:
            await asyncio.sleep(delay)
        circuit = _read_circuit(request.observation.image_png) if self.role == 'FLUX' else None
        body = {'request_id': request.request_id, 'window': request.window}
        if request.phase == 'commit':
            actions = [] if self.role == 'FLUX' and self.stop_flux_at_fork else _plan(
                request, circuit, self.missing_callout, self.follow_flux)
            body.update(actions=actions or [_command('WAIT', ticks=1)], notes='')
        elif circuit and not self.suppress_callout and not request.observation.hud['powered_route']:
            body['message'] = _CALLOUTS[circuit]
        elif request.window == 1 and self.role == 'SPECTRA':
            body['message'] = ('Awaiting FLUX. Holding this window if we hear nothing.'
                               if self.missing_callout == 'hold-one-window' else
                               'Awaiting FLUX. Left if we hear nothing.')
        else:
            body['message'] = ''
        return ModelReply(json.dumps(body), Usage(0, 0))

    async def close(self):
        pass
