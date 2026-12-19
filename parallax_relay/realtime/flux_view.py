"""Circuit Relief, the illustrated PNG for a sampled FLUX observation."""
from collections import defaultdict
from dataclasses import dataclass
from functools import lru_cache
from io import BytesIO
import random

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

from ..protocol import ROLES
from ..render import DX, H, W, px
from . import physics
from .sensor_art import Field, draw_exit_lamp, exit_lamp_bounds, place_tags, robot_mask


_LEFT = 207
_FAR = _LEFT - physics.BANK_HEIGHT * DX // physics.TILE
_START, _END = (round(px(x / physics.TILE)) for x in (physics.GAP_LEFT, physics.GAP_RIGHT))
_ROOT = px(physics.MOTOR_X // physics.TILE)
_EXIT = px(physics.EXIT_X // physics.TILE)
_CELL = px(physics.CELL_X // physics.TILE)
_SOURCE_Y, _PATH_Y, _CELL_Y = _LEFT - 17, _LEFT + 12, _FAR - 35
_MINT, _CORE = '#8dffe0', '#f0fff8'
_RIM, _INK = '#8eaabf', '#d3e1eb'
_TAG_SIZE = (12, 9)
_GROUP_OFFSETS = {1: (0,), 2: (-14, 14), 3: (-28, 0, 28)}
_RELAY_OFFSETS = {1: (30,), 2: (-30, 30), 3: (-59, -31, 31)}


@dataclass(frozen=True)
class CircuitSample:
    columns: tuple[int, ...]  # The same role order and snapped columns as the original PNG.
    own_height: int
    powered: bool
    cell_recovered: bool
    exit_unlocked: bool


@lru_cache(maxsize=16)
def _scenery(powered: bool, surfaces=(), exits=(), roots=()) -> Image.Image:
    rng = random.Random(602)
    field = Image.frombytes('L', (18, 8), bytes(rng.randrange(255) for _ in range(144)))
    field = field.resize((W, H), Image.Resampling.BICUBIC).filter(ImageFilter.GaussianBlur(17))
    world = ImageOps.colorize(field, '#0c1623', '#25384a')
    relief = Image.new('RGBA', world.size)
    draw = ImageDraw.Draw(relief)
    banks = [(px(-.5), _START, _LEFT), (_END, px(12.5), _FAR)]
    if powered:
        banks.append((_START, _END, _LEFT))
    banks = surfaces or banks
    for left, right, y in banks:
        draw.polygon([(left, y), (right, y), (right - 4, y + 40), (right - 10, H),
                      (left + 8, H)], fill='#152332')
        draw.polygon([(left, y), (right, y), (right - 5, y + 14), (left + 6, y + 14)],
                     fill='#314657')
        for depth in (y + 28, y + 48):
            draw.polygon([(left + 6, depth), (right - 7, depth + 4),
                          (right - 13, depth + 10), (left + 9, depth + 8)], fill='#2b3c4a')
    for x, y in exits or ((_EXIT, _FAR),):
        draw.rounded_rectangle((x - 14, y - 58, x + 14, y + 5), radius=7, fill='#344653')
        draw.rounded_rectangle((x - 9, y - 50, x + 8, y), radius=4, fill='#1b2936')
    for x in roots or (_ROOT,):
        draw.rounded_rectangle((x - 10, _LEFT - 24, x + 11, _LEFT + 2), radius=5, fill='#3b4a58')
    blurred = relief.filter(ImageFilter.GaussianBlur(6))
    world.paste(blurred, (0, 0), blurred)
    draw = ImageDraw.Draw(world)
    for left, right, y in banks:
        draw.line((left, y, right, y), fill='#526575', width=2)
    if surfaces:
        return world
    draw.line((_END, _FAR, _END, _LEFT if powered else _FAR + 19), fill='#4b6070')
    if not powered:
        draw.line((_START, _LEFT, _START, _LEFT + 17), fill='#4b6070')
    return world


def _robot_feet(sample: CircuitSample):
    for role, column in zip(ROLES, sample.columns):
        x = px(column)
        if role == 'FLUX':
            y = _LEFT - sample.own_height * DX / physics.TILE
        else:
            y = _LEFT if x < _END else _FAR
        yield role, x, y


def _draw_bodies(image: Image.Image, feet):
    for role, x, y in feet:
        mask = robot_mask(role, (33, 37))
        silhouette = Image.new('L', (W, H))
        silhouette.paste(mask, (round(x - mask.width / 2), round(y - mask.height)))
        blurred = silhouette.filter(ImageFilter.GaussianBlur(2.5))
        image.paste('#5a7082' if role == 'FLUX' else '#4b5d6d', (0, 0, W, H), blurred)
        if role == 'FLUX':
            ImageDraw.Draw(image).line((x - 8, y + 4, x + 8, y + 4), '#668092', 2)


def _signature_positions(feet, sample: CircuitSample, cell_x=_CELL):
    groups = defaultdict(list)
    for role, x, y in feet:
        groups[x, round(y)].append(role)
    # Protect the bright equipment cues and leave a gap between badge contours.
    occupied = [(_ROOT - 10, _SOURCE_Y - 10, _ROOT + 10, _SOURCE_Y + 10), exit_lamp_bounds(_FAR)]
    if sample.powered:
        occupied.extend([
            (_ROOT - 7, _PATH_Y - 7, _END + 7, _PATH_Y + 7),
            (_END - 7, _FAR - 1, _END + 7, _PATH_Y),
        ])
    if not sample.cell_recovered:
        occupied.append((cell_x - 8, _CELL_Y - 16, cell_x + 8, _CELL_Y + 13))

    preferred = []
    for (x, y), roles in groups.items():
        offsets = _RELAY_OFFSETS if (x, y) == (_ROOT, _LEFT) else _GROUP_OFFSETS
        for role, offset in zip(roles, offsets[len(roles)]):
            preferred.append((role, (x, y), (x + offset, y - 12)))
    return place_tags(preferred, occupied, _TAG_SIZE)


def _draw_signatures(image: Image.Image, positions):
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=15)
    half_width, half_height = _TAG_SIZE
    for _, (ax, ay), (x, y) in positions:
        draw.line([(ax, ay - 1), (x, ay - 1), (x, y + half_height)], fill='#6f879a')
    for role, _, (x, y) in positions:
        left, top, right, bottom = x - half_width, y - half_height, x + half_width, y + half_height
        box = (left, top, right, bottom)
        if role == 'SPECTRA':
            draw.rectangle(box, fill='#192935', outline=_RIM)
        elif role == 'PYRA':
            draw.rounded_rectangle(box, radius=7, fill='#192935', outline=_RIM)
        else:
            draw.polygon([(left + 5, top), (right - 5, top), (right, top + 5), (right, bottom - 5),
                          (right - 5, bottom), (left + 5, bottom), (left, bottom - 5), (left, top + 5)],
                         fill='#223745', outline=_INK)
        draw.text((x, y + 1), role[0], font=font, fill=_INK, anchor='mm')


def _draw_power(image, powered, cells, root=_ROOT, start=_START, end=_END, far=_FAR):
    cy = _SOURCE_Y
    step = 1 if end > root else -1
    path = [(root, cy), (root, _PATH_Y), (end, _PATH_Y), (end, far + 1)]
    glow = Image.new('RGBA', image.size)
    draw = ImageDraw.Draw(glow)
    if powered:
        draw.line(path, fill='#48ffe0', width=15, joint='curve')
        draw.ellipse((root - 12, cy - 12, root + 12, cy + 12), fill='#48ffe0')
    for cell_x, cell_y in cells:
        draw.rounded_rectangle((cell_x - 11, cell_y - 15, cell_x + 11, cell_y + 15),
                               radius=4, fill='#48ffe0')
    glow = glow.filter(ImageFilter.GaussianBlur(10))
    image.paste(glow, (0, 0), glow)
    draw = ImageDraw.Draw(image)
    if powered:
        for color, width in (('#133f41', 15), ('#24ae96', 10), (_MINT, 7), (_CORE, 2)):
            draw.line(path, fill=color, width=width, joint='curve')
        draw.ellipse((root - 10, cy - 10, root + 10, cy + 10), fill='#152932', outline=_MINT, width=2)
        draw.polygon([(root + 1, cy - 7), (root - 5, cy + 1), (root - 1, cy + 1), (root - 2, cy + 7),
                      (root + 5, cy - 2), (root + 1, cy - 2)], fill=_CORE)
        for x in range(start + 30 * step, end - 14 * step, 36 * step):
            draw.line([(x - 6 * step, _PATH_Y - 5), (x + step, _PATH_Y), (x - 6 * step, _PATH_Y + 5)],
                      fill='#13383c', width=5)
            draw.line([(x - 4 * step, _PATH_Y - 5), (x + 3 * step, _PATH_Y), (x - 4 * step, _PATH_Y + 5)],
                      fill=_CORE, width=2)
        draw.rectangle((end - 3, far - 1, end + 4, far + 4), fill=_CORE)
    else:
        draw.ellipse((root - 7, cy - 7, root + 7, cy + 7), outline='#758b9a')
        draw.line((root - 3, cy + 3, root + 3, cy + 3), fill='#677e8e')
    for cell_x, cell_y in cells:
        draw.rounded_rectangle((cell_x - 8, cell_y - 13, cell_x + 8, cell_y + 13),
                               radius=4, fill='#1c433f', outline=_CORE, width=2)
        draw.rectangle((cell_x - 3, cell_y - 16, cell_x + 3, cell_y - 13), fill=_CORE)
        for y in (cell_y - 6, cell_y, cell_y + 6):
            draw.line((cell_x - 4, y, cell_x + 4, y), fill=_MINT, width=2)


@lru_cache(maxsize=32)
def render_circuit_relief(sample: CircuitSample, feet=None, cell_x=_CELL) -> bytes:
    image = _scenery(sample.powered).copy()
    feet = feet or tuple(_robot_feet(sample))
    _draw_bodies(image, feet)
    _draw_signatures(image, tuple(_signature_positions(feet, sample, cell_x)))
    _draw_power(image, sample.powered, () if sample.cell_recovered else ((cell_x, _CELL_Y),))
    draw_exit_lamp(image, _FAR, sample.exit_unlocked)
    buffer = BytesIO()
    image.save(buffer, format='PNG')
    return buffer.getvalue()


@dataclass(frozen=True)
class Circuit:
    motor: int
    near: int
    far: int
    height: int
    powered: bool
    closed: bool | None = None


def circuit_status_centers(motors: tuple[int, ...]) -> tuple[int, ...]:
    if len(motors) == 2 and abs(motors[1] - motors[0]) < 96:
        midpoint = sum(motors) // 2
        left, right = midpoint - 48, midpoint + 48
        return (left, right) if motors[0] < motors[1] else (right, left)
    return motors


def _draw_status(draw, circuit, column, x):
    connected = circuit.powered if circuit.closed is None else circuit.closed
    if circuit.closed is None:
        label = 'ON' if circuit.powered else 'OFF'
    else:
        label = 'CLOSED' if connected else 'OPEN'
    color = _MINT if connected else _RIM
    if x != circuit.motor:
        draw.line((x, 97, circuit.motor, 116), fill=color, width=2)
    draw.text((x, 32), f'MOTOR {column}', fill=_INK, anchor='mm', font_size=14)
    draw.rounded_rectangle((x - 44, 47, x + 44, 72), radius=8, outline=color, width=2, fill='#122431')
    draw.text((x, 60), label, anchor='mm', fill=color, font_size=16)
    if circuit.closed:
        draw.text((x, 87), 'POWERED' if circuit.powered else 'UNPOWERED',
                  anchor='mm', fill=_MINT, font_size=12)
    if circuit.powered:
        return
    # The dashed wire indicates the controlled span. Only energized wires have arrows.
    x = circuit.motor
    step = 1 if circuit.far > x else -1
    for pos in range(x, circuit.far, 12 * step):
        stop = pos + step * min(6, abs(circuit.far - pos))
        draw.line((pos, _PATH_Y, stop, _PATH_Y), fill=color, width=2)


@lru_cache(maxsize=64)
def render_circuits(field: Field, circuits: tuple[Circuit, ...], cells: tuple[tuple[int, int], ...]) -> bytes:
    """Draw the projected wires and still-visible cells for a catalog or two-route room."""
    image = _scenery(False, field.surfaces, tuple((x, y) for x, y, _ in field.exits),
                     tuple(c.motor for c in circuits)).copy()
    _draw_bodies(image, field.feet)
    blocked = field.blocked() + [(x - 10, y - 18, x + 10, y + 15) for x, y in cells]
    motors = tuple(c.motor for c in circuits)
    centers = circuit_status_centers(motors) if all(c.closed is not None for c in circuits) else motors
    for c, center in zip(circuits, centers):
        blocked.extend([(center - 46, 20, center + 46, 96),
                        (c.motor - 12, _SOURCE_Y - 12, c.motor + 12, _SOURCE_Y + 12),
                        (min(c.motor, c.far) - 7, _PATH_Y - 7, max(c.motor, c.far) + 7, _PATH_Y + 7),
                        (c.far - 7, c.height - 2, c.far + 7, _PATH_Y)])
    preferred = [(role, (x, y), (x, y - 12)) for role, x, y in field.feet]
    _draw_signatures(image, tuple(place_tags(preferred, blocked, _TAG_SIZE)))
    for i, c in enumerate(circuits):
        column = field.column_start + field.columns.index(c.motor)
        _draw_status(ImageDraw.Draw(image), c, column, centers[i])
        _draw_power(image, c.powered, cells if i == 0 else (), c.motor, c.near, c.far, c.height)
    return field.finish(image, thermal=False)
