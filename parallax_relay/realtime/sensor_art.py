"""Shared geometry and sprite masks for the illustrated sensor feeds."""

from dataclasses import dataclass
from functools import lru_cache
from io import BytesIO
from itertools import product

from PIL import Image, ImageDraw

from ..illustration import UNIT, runtime_art_bytes
from ..protocol import ROLES
from ..render import H, W, px
from . import physics


_TAG_SHIFTS = tuple(product((0, -22, 22), (0, -28, 28, -56, 56, -84, 84, -112, 112)))


def exit_lamp_bounds(bank_y: int, x=px(physics.EXIT_X // physics.TILE)) -> tuple[int, int, int, int]:
    return x - 10, bank_y - 53, x + 10, bank_y - 38


def draw_exit_lamp(image: Image.Image, bank_y: int, unlocked: bool, x=px(physics.EXIT_X // physics.TILE)) -> None:
    left, top, right, bottom = exit_lamp_bounds(bank_y, x)
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((left, top, right, bottom), radius=4, fill='#202730', outline='#626e7b')
    if unlocked:
        draw.rectangle((left + 4, top + 4, right - 4, bottom - 4), fill='#78b7a4')
    else:
        y = (top + bottom) // 2
        draw.line((left + 6, y, right - 6, y), fill='#626e7b', width=2)


@lru_cache(maxsize=2 * len(ROLES))
def robot_mask(role: str, size: tuple[int, int]) -> Image.Image:
    payload = runtime_art_bytes(f'animations/sheets/{role.lower()}-idle.png')
    with Image.open(BytesIO(payload)) as sheet:
        mask = sheet.crop((0, 0, 256, 256)).convert('RGBA').getchannel('A')
    mask = mask.crop(mask.getbbox())
    mask.thumbnail(size, Image.Resampling.LANCZOS)
    return mask


def place_tags(preferred, blocked, half_size):
    """Keep badges within the image and clear of earlier badges and equipment."""
    occupied = list(blocked)
    half_width, half_height = half_size
    for role, anchor, (x, y) in preferred:
        y = min(H - half_height - 2, max(half_height + 1, y))
        for dy, dx in _TAG_SHIFTS:
            mark_x, mark_y = x + dx, y + dy
            left, right = mark_x - half_width, mark_x + half_width
            top, bottom = mark_y - half_height, mark_y + half_height
            if left < 1 or right >= W - 1 or top < 1 or bottom >= H - 1:
                continue
            if any(left <= r + 2 and right >= l - 2 and top <= b and bottom >= t
                   for l, t, r, b in occupied):
                continue
            occupied.append((left, top, right, bottom))
            yield role, anchor, (mark_x, mark_y)
            break


@dataclass(frozen=True)
class Field:
    """Public pixel coordinates only. No access to the game state or another sensor."""
    surfaces: tuple[tuple[int, int, int], ...]
    feet: tuple[tuple[str, int, int], ...]
    exits: tuple[tuple[int, int, bool], ...]
    columns: tuple[int, ...]
    column_start: int = 0

    @classmethod
    def project(cls, viewport, floor, actors, surfaces, exits):
        def height(y):
            return floor - round(y * viewport.scale)

        first_column = -(-viewport.left // UNIT)
        return cls(tuple((viewport.x(a), viewport.x(b), height(y)) for a, b, y in surfaces),
                   tuple((a.role, viewport.x(a.x), height(a.y)) for a in actors),
                   tuple((viewport.x(x), height(y), lit) for x, y, lit in exits),
                   tuple(viewport.x(i) for i in range(first_column * UNIT, viewport.right, UNIT)),
                   first_column)

    def blocked(self):
        return [exit_lamp_bounds(y, x) for x, y, _ in self.exits] + [(0, 240, W, H)]

    def finish(self, image, *, thermal):
        for x, y, unlocked in self.exits:
            draw_exit_lamp(image, y, unlocked, x)
        draw = ImageDraw.Draw(image)
        line, text = ('#554a6d', '#c5c2dd') if thermal else ('#475e72', '#bdcfdd')
        draw.line((self.columns[0], 265, self.columns[-1], 265), fill=line)
        for column, x in enumerate(self.columns, self.column_start):
            draw.line((x, 263, x, 267), fill=text)
            if len(self.columns) <= 25 or column % 2 == 0:
                draw.text((x, 279), str(column), fill=text, font_size=13, anchor='mm')
        if thermal and len(self.exits) == 2:
            # PYRA can follow the visible FLUX contact if its callout was missed.
            x = next(x for role, x, _ in self.feet if role == 'FLUX')
            draw.polygon(((x - 5, 256), (x + 5, 256), (x, 265)), fill='#dcd1ff')
            draw.text((x, 248), 'F', anchor='mm', fill='#dcd1ff', font_size=12)
        buffer = BytesIO()
        image.save(buffer, format='PNG')
        return buffer.getvalue()
