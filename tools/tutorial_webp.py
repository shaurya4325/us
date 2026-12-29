"""Crops the shots from shoot-tutorial.mjs to the tutorial cards: python tools/tutorial_webp.py <tmpDir>"""
import sys, os
from PIL import Image
BOX = {'explore': (230, 30, 640, 360), 'gather': (220, 30, 630, 360), 'build': (250, 0, 710, 370), 'together': (270, 45, 640, 343), 'map': (52, 24, 372, 360), 'pouch': (32, 12, 492, 382), 'bar': (32, 12, 492, 382), 'hold': (404, 30, 844, 384)}
os.makedirs('public/tutorial', exist_ok=True)
for n, b in BOX.items(): Image.open(f'{sys.argv[1]}/{n}.png').convert('RGB').crop(b).save(f'public/tutorial/{n}.webp', quality=84)
