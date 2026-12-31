"""blender -b --python-exit-code 1 -P test_trench_connector_preview.py -- SCENE_ROOT ASSET_ROOT"""
from copy import deepcopy
from pathlib import Path
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).parent))
from render_render_scenes import import_render_scene, load_json, render_documents

scenes, assets = sys.argv[sys.argv.index("--") + 1:]
modes = ["topdown", "flat", "preview"]
checked = 0
for entry in load_json(str(Path(scenes) / "index.render-scenes.v1.json"))["scenes"]:
    if entry.get("categoryId") != "bunker":
        continue
    path = entry["outputPath"]
    source = load_json(str(Path(scenes) / path))
    original = deepcopy(source)
    passes = list(render_documents(source, scenes, modes))
    assert source == original, path
    if path != "trenchconnectort3/scene.json":
        assert passes == [(original, modes)], path
        checked += 1
        continue
    assert passes[0] == (original, ["topdown", "flat"])
    assert passes[1][1] == ["preview"]
    preview = passes[1][0]
    assert list(render_documents(source, scenes, ["preview"])) == [passes[1]]
    assert list(render_documents(source, scenes, ["flat"])) == [(original, ["flat"])]

group = import_render_scene(preview, [assets], clip_bounds_mode="shader")
bpy.context.view_layer.update()
objects = group.all_objects
floor = objects["FloorQuadrilateralCover"]
slab = next(child for child in floor.children_recursive if child.type == "MESH")
corners = [slab.matrix_world @ Vector(point) for point in slab.bound_box]
for side in ("Left", "Right"):
    wall = objects["TrenchConnectorCommonT3:DirtSpline" + side]
    start = wall.matrix_world.translation
    end = objects[wall.name + "Target"].matrix_world.translation
    center = next(child for child in wall.children if child.name.startswith("TrenchT3ShortSpline01"))
    assert (center.matrix_world.translation - (start + end) / 2).length < 1e-4
    assert all(abs(child.matrix_world.translation.z - start.z) < 1e-4 for child in wall.children)
    assert min(p.x for p in corners) <= min(start.x, end.x)
    assert max(p.x for p in corners) >= max(start.x, end.x)
print(f"Verified concrete preview assembly and {checked} unchanged bunker-category scenes")
