#!/usr/bin/env python3
# A stand-in image generator for `rigkit source generate` and the editor's
# Source page: it shows the contract a real one follows, and lets you try the
# workflow without an AI service. It draws numbered cards (with the reference
# image, if any) instead of artwork.
#
# It's also built in: --provider placeholder, or generate: 'placeholder'. The
# real providers are built in too (openai, gemini: see the README). Use this
# file as a starting point for a command of your own:
#
#   // rigkit.config.js
#   generate: 'python3 path/to/my-generator.py',
#
# The contract: rigkit runs the command through the shell with
#   RIGKIT_PROMPT     the prompt
#   RIGKIT_COUNT      how many alternatives to make
#   RIGKIT_OUT        the folder to write them to (PNG, JPEG or WebP)
#   RIGKIT_REFERENCE  a reference image's path, or empty
# and fails the run if the command exits non-zero or writes no images. To use
# a real model, write a script like this one that calls it (keep its API key in
# your environment, not in the project) and point `generate` at it.
import os
import textwrap

from PIL import Image, ImageDraw

prompt = os.environ.get('RIGKIT_PROMPT', '')
count = int(os.environ.get('RIGKIT_COUNT', '4'))
out = os.environ['RIGKIT_OUT']
ref = os.environ.get('RIGKIT_REFERENCE') or None
hues = ['#F2C14E', '#7FB7BE', '#D3A5C9', '#9BC995', '#F28F6B', '#A3A6E8']

for i in range(count):
    im = Image.new('RGB', (700, 1000), hues[i % len(hues)])
    d = ImageDraw.Draw(im)
    if ref:
        r = Image.open(ref).convert('RGB')
        r.thumbnail((560, 560))
        im.paste(r, ((700 - r.width) // 2, 300))
    d.text((40, 40), f'placeholder {i + 1} of {count}', fill='#222')
    d.multiline_text((40, 80), '\n'.join(textwrap.wrap(prompt, 60)[:8]), fill='#222')
    im.save(os.path.join(out, f'{i + 1}.png'))
