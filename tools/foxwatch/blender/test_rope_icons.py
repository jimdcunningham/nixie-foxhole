"""Check dig-site icon weight in Blender at two framing scales."""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from render_render_scenes import rope_icon_pixels


def render_span(thickness, width=256):
    # Two tall posts flank the horizontal span. Count fractional coverage
    # at its edge, just as in a transparent preview.
    height = 12
    source = [0.0] * (width * height * 4)
    for y in range(height):
        coverage = min(1.0, max(0.0, 4 + thickness - y)) if y >= 4 else 0.0
        for x in range(width):
            post = x < width // 8 or x >= 7 * width // 8
            source[4 * (y * width + x) + 3] = 1.0 if post else coverage
    icon = rope_icon_pixels(source, width, height)
    return source[3::4], icon[3::4]


for scale in (1, 2):
    width = 256 * scale
    native, close = render_span(3 * scale, width)
    assert native == close, "close-up spans should retain their native thickness"
    _, thin = render_span(2 * scale, width)
    _, medium = render_span(2.5 * scale, width)
    edge = 3 * width + width // 2
    assert 0 < medium[edge] < thin[edge] < 1, "soft edge should fade as rope thickness increases"
    assert thin[edge - width] == 0, "edge should extend at most one pixel"

print("Dig-site rope weight checks passed")
