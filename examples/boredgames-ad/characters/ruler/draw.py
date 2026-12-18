"""The ruler, an everyday-object member of the cast, on the Beans' rig.
python3 draw.py [--preview] [--parts]"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from objects import build  # noqa: E402
build('ruler', os.path.dirname(os.path.abspath(__file__))).run()
