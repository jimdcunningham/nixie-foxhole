"""Project BPAircraftRunway's Roadlines decals onto the intact runway sections."""
import json
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

from render_scene_common import resolve_asset_path
from render_scene_transforms import node_transform


with Path(__file__).with_name("runway_markings.json").open(encoding="utf-8") as handle:
    MARKINGS = json.load(handle)


def clip_polygon(polygon, axis, limit, direction):
    result = []
    for start, end in zip(polygon, polygon[1:] + polygon[:1]):
        a = (start[axis] - limit) * direction
        b = (end[axis] - limit) * direction
        if a >= 0:
            result.append(start)
        if (a >= 0) != (b >= 0):
            result.append(start.lerp(end, a / (a - b)))
    return result


def make_marking_material(search_roots):
    texture_path = resolve_asset_path(MARKINGS["texture"], search_roots)
    if texture_path is None:
        raise FileNotFoundError(MARKINGS["texture"])
    source = bpy.data.images.load(texture_path, check_existing=True)
    source.colorspace_settings.name = "Non-Color"
    width, height = source.size
    pixels = np.empty((width * height, 4), dtype=np.float32)
    source.pixels.foreach_get(pixels.ravel())
    pixels[:, 3] = pixels[:, MARKINGS["maskChannel"]] * MARKINGS["opacity"]
    # PNG/glTF base colour is encoded in sRGB, while the Blueprint tint is linear.
    pixels[:, :3] = [1.055 * value ** (1 / 2.4) - 0.055 for value in MARKINGS["color"]]
    image = bpy.data.images.new("AirfieldRunway01 decal", width=width, height=height, alpha=True)
    image.pixels.foreach_set(pixels.ravel())
    image.update()
    image.pack()
    material = bpy.data.materials.new("AirfieldRunway01 Roadlines")
    material.use_nodes = True
    material.use_backface_culling = True
    material.surface_render_method = "BLENDED"
    nodes, links = material.node_tree.nodes, material.node_tree.links
    texture = nodes.new("ShaderNodeTexImage")
    texture.image = image
    shader = nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.9
    links.new(texture.outputs["Color"], shader.inputs["Base Color"])
    links.new(texture.outputs["Alpha"], shader.inputs["Alpha"])
    return material


def add_runway_markings(node_id, receiver, imported_objects, collection, search_roots):
    asset_id, _, component = node_id.partition(":")
    surface_material = MARKINGS["surfaceMaterials"].get(asset_id)
    if surface_material is None or component not in MARKINGS["receivers"]:
        return
    bpy.context.view_layer.update()
    triangles = []
    for obj in imported_objects:
        if obj.type != "MESH" or obj.hide_render:
            continue
        mesh = obj.data
        normal_matrix = obj.matrix_world.to_3x3().inverted().transposed()
        mesh.calc_loop_triangles()
        triangles.extend([obj.matrix_world @ mesh.vertices[index].co for index in tri.vertices]
                         for tri in mesh.loop_triangles
                         if (normal_matrix @ tri.normal).normalized().z > 0.5
                         and mesh.materials[mesh.polygons[tri.polygon_index].material_index].name.startswith(surface_material))
    material = bpy.data.materials.get("AirfieldRunway01 Roadlines") or make_marking_material(search_roots)
    half = MARKINGS["halfExtentsMetres"]
    for name, location, rotation in zip(MARKINGS["receivers"][component],
                                        MARKINGS["localOffsetsCentimetres"], MARKINGS["localRotationsDegrees"]):
        projector = receiver.matrix_world @ node_transform({
            "unrealLocationCentimeters": location, "unrealRotationDegrees": rotation,
        })
        inverse = projector.inverted()
        vertices, faces, coordinates = [], [], []
        for triangle in triangles:
            polygon = [inverse @ point for point in triangle]
            for axis, extent in enumerate(half):
                polygon = clip_polygon(polygon, axis, -extent, 1)
                polygon = clip_polygon(polygon, axis, extent, -1)
                if len(polygon) < 3:
                    break
            if len(polygon) < 3:
                continue
            first = len(vertices)
            faces.extend((first, first + index, first + index + 1) for index in range(1, len(polygon) - 1)
                         if (polygon[index] - polygon[0]).cross(polygon[index + 1] - polygon[0]).length_squared > 1e-12)
            for point in polygon:
                vertices.append(projector @ point + Vector((0, 0, 0.006)))
                # Unreal projects along X, with Z across the image and Y along the stripe.
                coordinates.append((0.5 + point.z / (2 * half[2]), 0.5 - point.y / (2 * half[1])))
        if not faces:
            raise ValueError(f"{name} did not intersect the runway section {component}")
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(vertices, [], faces)
        uv_layer = mesh.uv_layers.new()
        for loop in mesh.loops:
            uv_layer.data[loop.index].uv = coordinates[loop.vertex_index]
        mesh.materials.append(material)
        collection.objects.link(bpy.data.objects.new(name, mesh))
