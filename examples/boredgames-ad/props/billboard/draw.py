"""The billboard prop.  python3 draw.py [--preview]"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import propslib  # noqa: E402
propslib.billboard(os.path.dirname(os.path.abspath(__file__))).run()
