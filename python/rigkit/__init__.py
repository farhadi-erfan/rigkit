"""rigkit: draw a character as vector parts in code, export it for the
rigkit builder (the animated SVG; Rive only as an optional fallback export). See the README."""
from .character import Character, Part, Mask
from . import vec, biped, topdown

__all__ = ['Character', 'Part', 'Mask', 'vec', 'biped', 'topdown']
