"""Validated real-time limits and the explicit, offline-readable live proposal."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Literal, Mapping

from pydantic import BaseModel, ConfigDict, Field, SerializerFunctionWrapHandler, ValidationError, model_serializer, model_validator

from ..config import ConfigError, Rates
from ..protocol import ROLES
from ..providers import HTTPAgent


class Settings(BaseModel):
    model_config = ConfigDict(extra='forbid', frozen=True, strict=True, allow_inf_nan=False)

    max_windows: int = Field(default=4, ge=1, le=1000)
    window_ticks: int = Field(default=120, ge=1, le=3600)
    tick_rate: Literal[60] = 60
    action_points: int = Field(default=8, ge=1, le=100)
    max_commands: int = Field(default=4, ge=1, le=8)
    momentum: bool = False

    phase_timeout_seconds: float = Field(default=20.0, gt=0, le=600)
    wall_seconds: float = Field(default=240.0, gt=0, le=3600)
    cleanup_seconds: float = Field(default=5.0, gt=0, le=5)
    clock_mode: Literal['freeze', 'continue'] = 'freeze'
    communication_rounds: Literal[0, 1, 2] = 2
    max_calls: int = Field(default=36, ge=1, le=10000)
    max_attempts: int = Field(default=1, ge=1, le=3)
    max_output_tokens: int = Field(default=4096, ge=256, le=16384)
    image_token_reserve: int = Field(default=8192, ge=1, le=1000000)
    max_estimated_cost_usd: float | None = Field(default=1.0, gt=0)
    max_consecutive_failures: int = Field(default=3, ge=1, le=20)
    history_turns: int = Field(default=4, ge=0, le=12)
    retry_delay_seconds: float = Field(default=0.5, ge=0, le=30)

    @model_serializer(mode='wrap')
    def serialize_settings(self, handler: SerializerFunctionWrapHandler) -> dict:
        values = handler(self)
        if not self.momentum:
            values.pop('momentum', None)
        return values

    @model_validator(mode='after')
    def movement_limits(self):
        if self.momentum:
            if self.max_commands != 8 or self.action_points > 12 or self.window_ticks > 120:
                raise ValueError('Momentum games use at most 8 commands, 12 points and 120 ticks')
        elif self.max_commands > 4:
            raise ValueError('Classic movement allows at most four commands')
        return self

    @property
    def timeout_seconds(self) -> float:
        return self.phase_timeout_seconds

    @classmethod
    def offline(cls, mode: Literal['reactive', 'manual', 'baseline', 'test'] = 'reactive') -> 'Settings':
        if mode not in {'reactive', 'manual', 'baseline', 'test'}:
            raise ValueError('Unknown offline mode')
        if mode == 'reactive':
            return cls(phase_timeout_seconds=10.0, communication_rounds=1, max_estimated_cost_usd=None)
        return cls(phase_timeout_seconds=120.0 if mode == 'manual' else 5.0,
                   wall_seconds=3600.0 if mode == 'manual' else 240.0,
                   max_estimated_cost_usd=None)


_V2_SETTINGS = Settings(max_windows=7, communication_rounds=1, max_calls=42)
# Each name fixes the limits, FLUX model, and requested thinking level.
TWO_ROUTE_PROFILE = 'dev-two-route-hydrogen-v1'
RELAY_PROFILE = 'dev-relay-walk-hydrogen-v1'
TWO_ROUTE_PROFILES = (TWO_ROUTE_PROFILE, RELAY_PROFILE)
RELAY_WINDOWS = 14
_LIVE_PROFILES = {
    TWO_ROUTE_PROFILE: (Settings(max_windows=5, communication_rounds=1, max_calls=30), 'gemini-4-hydrogen', 'low'),
    RELAY_PROFILE: (Settings(max_windows=RELAY_WINDOWS, communication_rounds=1, max_calls=RELAY_WINDOWS * 6,
                             wall_seconds=300.0, max_estimated_cost_usd=2.0), 'gemini-4-hydrogen', 'low'),
    'dev-bridge-live-v1': (Settings(), 'gemini-3.5-flash-lite', None),
    'dev-bridge-live-v2': (_V2_SETTINGS, 'gemini-3.5-flash-lite', None),
    'dev-bridge-hydrogen-v2': (_V2_SETTINGS, 'gemini-4-hydrogen', 'low'),
    'dev-bridge-hydrogen-medium-v2': (_V2_SETTINGS, 'gemini-4-hydrogen', 'medium'),
}
LIVE_PROFILE_NAMES = tuple(_LIVE_PROFILES)
COMPARISON_ARMS = {
    'fixed-full': (False, False),
    'adaptive-full': (True, False),
    'adaptive-compact': (True, True),
}


def comparison_options(profile, arm):
    if profile != TWO_ROUTE_PROFILE or arm not in COMPARISON_ARMS:
        raise ValueError('Comparison arms require the named Two Route live profile')
    return COMPARISON_ARMS[arm]


class Player(BaseModel):
    model_config = ConfigDict(extra='forbid', frozen=True, strict=True)
    provider: Literal['openai', 'gemini']
    model: str = Field(pattern=r'^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$')
    api_key_env: Literal['OPENAI_API_KEY', 'GEMINI_API_KEY']
    pricing: Rates
    model_url: str
    pricing_url: str
    thinking_level: Literal['low', 'medium'] | None = None

    @model_validator(mode='after')
    def check_key_name(self):
        if self.api_key_env != {'openai': 'OPENAI_API_KEY', 'gemini': 'GEMINI_API_KEY'}[self.provider]:
            raise ValueError('Provider credential variable mismatch')
        return self


class Profile(BaseModel):
    model_config = ConfigDict(extra='forbid', frozen=True, strict=True)
    name: str
    prices_verified_date: str
    settings: Settings
    players: dict[str, Player]

    @model_validator(mode='after')
    def check_roles_and_caps(self):
        if set(self.players) != set(ROLES):
            raise ValueError('Exactly three active roles are required')
        preset = _LIVE_PROFILES.get(self.name)
        if preset is None or self.settings != preset[0]:
            raise ValueError('Live proposal limits do not match the named profile')
        _, flux_model, flux_thinking = preset
        expected = {'SPECTRA': ('openai', 'gpt-6-luna', None), 'PYRA': ('openai', 'gpt-6-luna', None),
                    'FLUX': ('gemini', flux_model, flux_thinking)}
        if any((player.provider, player.model, player.thinking_level) != expected[role]
               for role, player in self.players.items()):
            raise ValueError('Live proposal roster does not match the approved profile')
        return self

    def validate_route(self, route: str | None) -> None:
        if self.name in TWO_ROUTE_PROFILES:
            if route not in ('left', 'right'):
                raise ValueError('The two-route profile requires a circuit selection')
        elif route is not None:
            raise ValueError('The bridge profile takes no circuit selection')

    @property
    def rates(self) -> dict[str, Rates]:
        return {role: player.pricing for role, player in self.players.items()}


_PROFILE_DIR = Path(__file__).resolve().parents[2] / 'configs'


def load_profile(name: str) -> Profile:
    if name not in _LIVE_PROFILES:
        raise ConfigError('Unknown real-time profile')
    path = _PROFILE_DIR / f"realtime_{name.replace('-', '_')}.json"
    try:
        profile = Profile.model_validate_json(path.read_text(encoding='utf-8'))
        if profile.name != name:
            raise ValueError('Profile name does not match the requested profile')
        return profile
    except (OSError, UnicodeError, ValidationError, ValueError):
        raise ConfigError('Invalid or unavailable real-time profile') from None


def describe_profile(profile: Profile) -> dict:
    """Describe the proposal without reading credentials or making requests."""
    return {'name': profile.name, 'prices_verified_date': profile.prices_verified_date,
            'prices_require_revalidation': True,
            'settings': profile.settings.model_dump(),
            'players': {role: {'provider': p.provider, 'model': p.model,
                               'pricing': p.pricing.model_dump(), 'model_url': p.model_url, 'pricing_url': p.pricing_url,
                               **({'thinking_level': p.thinking_level} if p.thinking_level is not None else {})}
                        for role, p in profile.players.items()},
            'estimated_cost_is_not_billing_cap': True,
            'live_command': f'python -m parallax_relay.realtime --live --profile {profile.name}'}


def make_live_agents(profile: Profile, environ: Mapping[str, str] | None = None) -> dict[str, HTTPAgent]:
    """Construct independent clients only when an explicitly live caller invokes this."""
    env = os.environ if environ is None else environ
    keys = {}
    for player in profile.players.values():
        key = env.get(player.api_key_env, '').strip()
        if not key or '\n' in key or '\r' in key:
            raise ConfigError('Missing or invalid live provider credential')
        keys[player.api_key_env] = key
    return {role: HTTPAgent(p.provider, p.model, keys[p.api_key_env],
                            timeout_seconds=profile.settings.phase_timeout_seconds, thinking_level=p.thinking_level)
            for role, p in profile.players.items()}
