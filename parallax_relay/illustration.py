"""Render an illustrated player view from public geometry and role-local marks."""

from dataclasses import dataclass
from functools import lru_cache
import hashlib
from io import BytesIO
from pathlib import Path
from threading import Lock

from PIL import Image, ImageDraw, ImageOps

from .protocol import ROLES

SIZE = (850, 295)
UNIT = 256
FLOOR = 196
LANDMARK_ROW = 248
DECK_ROW = 263
SCENE_BOTTOM = 217
CIRCUIT_ROW = 275
POSITION_ROW = 225
FORMAT = 'illustrated-platform-v1'
SENSOR_FORMATS = {
    'SPECTRA': 'illustrated-optical-v1',
    'PYRA': 'illustrated-thermal-v1',
    'FLUX': 'illustrated-circuit-v1',
}
SENSOR_NAMES = dict(zip(ROLES, ('Optical', 'Thermal Bloom', 'Circuit Relief')))
ROLE_COLORS = {'SPECTRA': '#31547b', 'PYRA': '#86411c', 'FLUX': '#006557'}
FLUX_POSITION = (0, 101, 87)
CLOSED = '#137e68'
OPEN = '#677078'
EXIT = '#52458e'
DECK = '#375779'
SHARD = '#b049aa'
CELL = '#187e75'
CONSOLE = '#80511f'
HEAT = ('#e6bf6e', '#d08b48', '#bf6739', '#a44330', '#7e282c')
ART = Path(__file__).with_name('art')
# Crop and sprite anchor measurements from the spectator's scene.js.
CROPS = {
    'floor': (300, 199, 1573, 318), 'bridge': (299, 197, 1575, 358),
    'motor-console': (340, 117, 625, 954), 'memory-shard': (554, 142, 430, 718),
    'energy-cell': (289, 270, 527, 868), 'exit-open': (162, 176, 810, 1020),
    'exit-closed': (162, 176, 810, 1020),
}
PROPS = {
    'motor-console': (.53, .77), 'memory-shard': (.34, .54),
    'energy-cell': (.31, .52), 'exit-open': (.86, 1.07), 'exit-closed': (.86, 1.07),
}
JUMP_FRAMES = {'takeoff': 0, 'ascent': 1, 'descent': 2, 'landing': 3}


@dataclass(frozen=True)
class Viewport:
    left: int
    right: int

    @property
    def scale(self):
        return (SIZE[0] - 76) / (self.right - self.left)

    def x(self, position):
        return round(38 + (position - self.left) * self.scale)

    def y(self, elevation):
        return round(FLOOR - elevation * self.scale)


@dataclass(frozen=True)
class Actor:
    role: str
    x: int
    y: int = 0
    facing: int = 1
    pose: str = 'idle'


@dataclass(frozen=True)
class Mark:
    x: int
    y: int
    label: str
    color: str
    prop: str | None = None
    row: int = LANDMARK_ROW
    heat: int | None = None


def _atlas(role, action):
    return ART / 'animations' / 'sheets' / f'{role.lower()}-{action}.png'


_RUNTIME_ART_PATHS = (
    'room-background.png', *(f'{name}.png' for name in CROPS),
    *(_atlas(role, action).relative_to(ART).as_posix()
      for role in ROLES for action in ('idle', 'walk', 'jump')),
)
RUNTIME_ART_FILES = frozenset(_RUNTIME_ART_PATHS)


_ART_LOCK = Lock()


def _read_runtime_art(directory):
    base = directory.resolve()
    digest = hashlib.sha256()
    files = {}
    for name in _RUNTIME_ART_PATHS:
        path = (base / name).resolve(strict=True)
        if not path.is_relative_to(base) or not path.is_file():
            raise OSError(f'Invalid runtime artwork: {name}')
        payload = path.read_bytes()
        with Image.open(BytesIO(payload)) as image:
            if image.format != 'PNG':
                raise ValueError(f'Invalid runtime artwork: {name}')
            image.verify()
        files[name] = payload
        digest.update(name.encode())
        digest.update(hashlib.sha256(payload).digest())
    return digest.hexdigest(), files


@lru_cache(maxsize=1)
def _load_runtime_art():
    return _read_runtime_art(ART)


def validate_runtime_art(directory):
    """Read the required artwork at this location without using the render cache."""
    _read_runtime_art(directory)


def art_digest():
    """Initialize and identify the process's immutable runtime artwork."""
    with _ART_LOCK:
        return _load_runtime_art()[0]


def runtime_art_bytes(name):
    """Serve an allowlisted file from the same snapshot the renderer decodes."""
    with _ART_LOCK:
        return _load_runtime_art()[1][name]


def feed_identity():
    return {'format': FORMAT, 'art_sha256': art_digest()}


@lru_cache(maxsize=32)
def _art(path):
    payload = runtime_art_bytes(path.relative_to(ART).as_posix())
    with Image.open(BytesIO(payload)) as source:
        return source.convert('RGBA')


@lru_cache(maxsize=1)
def _background():
    return _art(ART / 'room-background.png').resize((SIZE[0], POSITION_ROW), Image.Resampling.LANCZOS)


@lru_cache(maxsize=128)
def _piece(name, width, height):
    x, y, w, h = CROPS[name]
    return _art(ART / f'{name}.png').crop((x, y, x + w, y + h)).resize(
        (width, height), Image.Resampling.LANCZOS)


@lru_cache(maxsize=256)
def _frame(role, action, frame, facing, size):
    sheet = _art(_atlas(role, action))
    patch = sheet.crop((frame * 256, 0, (frame + 1) * 256, 256))
    if facing < 0:
        patch = ImageOps.mirror(patch)
    return patch.resize((size, size), Image.Resampling.LANCZOS)


def _surface(image, viewport, surface, *, bridge=False):
    left, right, top = surface
    x, y = viewport.x(left), viewport.y(top)
    end = viewport.x(right)
    tile = viewport.scale * UNIT
    if not bridge:
        draw = ImageDraw.Draw(image)
        draw.rectangle((x, y, end - 1, POSITION_ROW - 9), fill='#dfbd9b')
        draw.line((x, y, x, POSITION_ROW - 9), fill='#aa8768', width=2)
        draw.line((end - 1, y, end - 1, POSITION_ROW - 9), fill='#aa8768', width=2)
    height = max(1, round(tile * (.25 if bridge else .36)))
    span = end - x if bridge else max(1, round(2 * tile))
    for start in range(x, end, span):
        image.alpha_composite(_piece('bridge' if bridge else 'floor', min(span, end - start), height),
                              (start, y))


def _draw_actor(image, viewport, actor, tick):
    size = max(1, round(viewport.scale * 192 * 256 / 216))
    action = 'jump' if actor.pose in JUMP_FRAMES else 'walk' if actor.pose == 'walk' else 'idle'
    frame = JUMP_FRAMES.get(actor.pose, tick * 8 // 60 % 6 if action == 'walk' else tick // 30 % 4)
    x, y = viewport.x(actor.x), viewport.y(actor.y)
    image.alpha_composite(_frame(actor.role, action, frame, actor.facing, size),
                          (x - size // 2, y - round(size * 239 / 256)))
    return x, y - size


def _place_role_labels(draw, groups, *, scene):
    """Keep text readable while leaders retain each group's true location."""
    font_size, stroke = (13, 2) if scene else (11, 1)
    step = 18 if scene else 22
    low, high = (37, SCENE_BOTTOM) if scene else (SCENE_BOTTOM - 3, POSITION_ROW + 4)
    placed = []
    for (x, y), initials in sorted(groups.items()):
        label = ' '.join(initials)
        for delta in (0, -step, step, -2 * step, 2 * step, -3 * step, 3 * step):
            position = (x, y + delta) if scene else (x + delta, y)
            box = draw.textbbox(position, label, anchor='ms', font_size=font_size, stroke_width=stroke)
            left, top, right, bottom = box
            if not (2 <= left and right <= SIZE[0] - 2 and low <= top and bottom <= high):
                continue
            if any(left < other[2] + 2 and right > other[0] - 2
                   and top < other[3] + 2 and bottom > other[1] - 2
                   for _, _, _, other in placed):
                continue
            placed.append(((x, y), position, label, box))
            break

    for origin, position, _, _ in placed:
        if origin != position:
            draw.line((*origin, *position), fill='#635d4e', width=1)
    for _, position, label, _ in placed:
        draw.text(position, label, fill='#263939', anchor='ms', font_size=font_size,
                  stroke_width=stroke, stroke_fill='#fbf3df')


def _actor_labels(image, viewport, actors, tick, viewer):
    groups = {}
    below = []
    for actor in sorted(actors, key=lambda item: item.role == viewer):
        if viewport.y(actor.y) >= SCENE_BOTTOM:
            below.append(actor.role)
        else:
            x, y = _draw_actor(image, viewport, actor, tick)
            groups.setdefault((x, max(y, 53)), []).append(actor.role[0])
    _place_role_labels(ImageDraw.Draw(image), groups, scene=True)
    return tuple(role for role in ROLES if role in below)


def render_player_view(role, window, tick, viewport, *, banks, decks, actors, marks, traces=(), turn_based=False):
    return _render(role, window, tick, viewport, tuple(banks), tuple(decks), tuple(actors), tuple(marks),
                   tuple(traces), turn_based)


@lru_cache(maxsize=96)
def _render(role, window, tick, viewport, banks, decks, actors, marks, traces, turn_based):
    """Compose only data already projected for this role, with no world-state access."""
    if role not in SENSOR_FORMATS or tuple(actor.role for actor in actors) != ROLES or not banks:
        raise ValueError('A player scene needs public terrain and all three robot poses')
    image = Image.new('RGBA', SIZE, '#ede6d2')
    image.alpha_composite(_background())
    for bank in banks:
        _surface(image, viewport, bank)
    for deck in decks:
        _surface(image, viewport, deck, bridge=True)

    tile = UNIT * viewport.scale
    for mark in marks:
        if mark.prop:
            width, height = (max(1, round(v * tile)) for v in PROPS[mark.prop])
            image.alpha_composite(_piece(mark.prop, width, height),
                                  (viewport.x(mark.x) - width // 2, viewport.y(mark.y) - height))
        if mark.heat is not None:
            x, y = viewport.x(mark.x), viewport.y(mark.y)
            radius = max(8, round(tile * (.24 + mark.heat * .055)))
            ImageDraw.Draw(image).ellipse((x - radius, y - radius - tile * .35,
                                           x + radius, y + radius - tile * .35),
                                          outline=mark.color, width=3)
    for start, end, color in traces:
        a, b = viewport.x(start), viewport.x(end)
        y = viewport.y(0) + 13
        draw = ImageDraw.Draw(image)
        draw.line((a, y - 9, a, y, b, y), fill='#fff1c7', width=6)
        draw.line((a, y - 9, a, y, b, y), fill=color, width=3)
        draw.ellipse((b - 3, y - 3, b + 3, y + 3), fill=color)

    below = _actor_labels(image, viewport, actors, tick, role)

    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, SIZE[0] - 1, 36), fill='#fbf4e5')
    draw.text((18, 18), f'{role}   /   {SENSOR_NAMES[role]}',
              fill=ROLE_COLORS[role], anchor='lm', font_size=18)
    caption = f'Turn {tick}' if turn_based else f'Window {window}  ·  Tick {tick}'
    draw.text((SIZE[0] - 18, 18), caption,
              fill='#263939', anchor='rm', font_size=15)
    if below:
        draw.text((SIZE[0] // 2, 18), 'Below view: ' + ', '.join(below), fill='#923b2c',
                  anchor='mm', font_size=13)

    draw.rectangle((0, SCENE_BOTTOM, SIZE[0] - 1, SIZE[1] - 1), fill='#f8f1df')
    draw.line((38, POSITION_ROW + 3, SIZE[0] - 38, POSITION_ROW + 3), fill='#c2b89e')
    positions = {}
    for actor in actors:
        anchor = viewport.x(actor.x), POSITION_ROW + 1
        positions.setdefault(anchor, []).append(actor.role[0])
    _place_role_labels(draw, positions, scene=False)
    # Keep the exact FLUX foot coordinate visible on the ruler for the follow fixture.
    flux = actors[ROLES.index('FLUX')]
    if 'FLUX' not in below:
        draw.point((viewport.x(flux.x), POSITION_ROW + 3), fill=ROLE_COLORS['FLUX'])
    for col in range(-(-viewport.left // UNIT), viewport.right // UNIT + 1):
        x = viewport.x(col * UNIT)
        draw.text((x, SIZE[1] - 7), str(col), fill='#493c28', anchor='mm', font_size=10)
    for mark in marks:
        x = viewport.x(mark.x)
        if mark.label:
            draw.text((x, mark.row - 3), mark.label, fill=mark.color, anchor='ms', font_size=12)
            draw.line((x - 4, mark.row, x + 4, mark.row), fill=mark.color, width=2)

    with BytesIO() as output:
        image.convert('RGB').save(output, 'PNG', compress_level=3)
        return output.getvalue()
