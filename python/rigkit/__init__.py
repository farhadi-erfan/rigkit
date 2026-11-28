"""rigkit: draw a character as vector parts in code, export it for the
rigkit builder (Rive file + animated SVG). See the README."""
from .character import Character, Part, Mask
from . import vec, biped, topdown

__all__ = ['Character', 'Part', 'Mask', 'vec', 'biped', 'topdown']
