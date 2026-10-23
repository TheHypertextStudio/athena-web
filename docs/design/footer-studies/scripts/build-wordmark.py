"""Export the existing Onest wordmark as six animated vector contours."""

from pathlib import Path
import json
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

root = Path(__file__).resolve().parents[1]
font = TTFont(root / "assets/onest.woff2")
font = instantiateVariableFont(font, {"wght": 650}, inplace=False)
font.flavor = None
from io import BytesIO

stream = BytesIO()
font.save(stream)
face = hb.Face(stream.getvalue())
shape_font = hb.Font(face)
buffer = hb.Buffer()
buffer.add_str("docket")
buffer.guess_segment_properties()
hb.shape(shape_font, buffer, {"kern": True})
glyphs = font.getGlyphSet()
order = font.getGlyphOrder()
x = 0
paths = []
bounds = []
for info, pos in zip(buffer.glyph_infos, buffer.glyph_positions):
    pen = SVGPathPen(glyphs)
    transformed = TransformPen(
        pen, (1, 0, 0, -1, x + pos.x_offset, 1500 - pos.y_offset)
    )
    glyphs[order[info.codepoint]].draw(transformed)
    paths.append(pen.getCommands())
    bound_pen = BoundsPen(glyphs)
    glyphs[order[info.codepoint]].draw(
        TransformPen(bound_pen, (1, 0, 0, -1, x + pos.x_offset, 1500 - pos.y_offset))
    )
    bounds.append(bound_pen.bounds)
    x += pos.x_advance - 60
left = min(b[0] for b in bounds) - 8
top = min(b[1] for b in bounds) - 8
right = max(b[2] for b in bounds) + 8
bottom = max(b[3] for b in bounds) + 8
result = {"viewBox": f"{left} {top} {right - left} {bottom - top}", "paths": paths}
(root / "assets/docket-contours.json").write_text(
    json.dumps(result, separators=(",", ":")) + "\n"
)
print("Six Onest 650 contours exported.")
