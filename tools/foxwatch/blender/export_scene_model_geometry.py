"""Prepare spatial mesh instances without changing shared source geometry."""
import bmesh
import bpy
from mathutils import Matrix
from render_scene_common import bake_mesh_object_from_evaluated_state, normalize_clip_bounds_document


def trim_disconnected_mesh_islands(collection, bounds_document):
    """Remove islands wholly beyond a face of the authored trim box."""
    bounds = normalize_clip_bounds_document(bounds_document)
    if bounds is None:
        return
    low, high = bounds["local_min"], bounds["local_max"]
    to_box = bounds["matrix_world"].inverted()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in list(collection.all_objects):
        if obj.type != "MESH" or obj.hide_render:
            continue
        evaluated = obj.evaluated_get(depsgraph)
        local_to_box = to_box @ evaluated.matrix_world
        vertices = [local_to_box @ vertex.co for vertex in evaluated.data.vertices]
        outside = {index for index, point in enumerate(vertices)
                   if any(point[axis] < low[axis] or point[axis] > high[axis] for axis in range(3))}
        if not outside:
            continue

        mesh = bmesh.new()
        try:
            mesh.from_mesh(evaluated.data)
            mesh.verts.ensure_lookup_table()
            remove = []
            visited = set()
            for index in sorted(outside):
                seed = mesh.verts[index]
                if seed in visited:
                    continue
                island = [seed]
                visited.add(seed)
                for vertex in island:
                    for edge in vertex.link_edges:
                        neighbor = edge.other_vert(vertex)
                        if neighbor not in visited:
                            visited.add(neighbor)
                            island.append(neighbor)
                coords = [vertices[vertex.index] for vertex in island]
                if any(all(point[axis] < low[axis] for point in coords)
                       or all(point[axis] > high[axis] for point in coords) for axis in range(3)):
                    remove.extend(island)
            if remove and len(remove) == len(mesh.verts):
                obj.hide_render = True
            elif remove:
                bake_mesh_object_from_evaluated_state(obj, depsgraph)
                bmesh.ops.delete(mesh, geom=remove, context="VERTS")
                mesh.to_mesh(obj.data)
                obj.data.update()
        finally:
            mesh.free()
    bpy.context.view_layer.update()


def bake_static_mesh_instances(meshes, center, depsgraph):
    # Snapshot every placement and posed mesh before changing the hierarchy.
    # FoxWatch intentionally shares cached mesh data between repeated objects.
    # In-place transforms would bake every instance into that same datablock.
    snapshots = []
    baked_mesh_count = 0
    for obj in meshes:
        world = obj.matrix_world.copy()
        skeletal = any(modifier.type == "ARMATURE" for modifier in obj.modifiers)
        if skeletal:
            data = bpy.data.meshes.new_from_object(
                obj.evaluated_get(depsgraph), preserve_all_data_layers=True,
                depsgraph=depsgraph)
            baked_mesh_count += 1
        else:
            data = obj.data.copy()
        snapshots.append((obj, world, data, skeletal))

    for obj, world, data, skeletal in snapshots:
        obj.data = data
        if skeletal:
            obj.modifiers.clear()
        obj.parent = None
        obj.data.transform(Matrix.Translation(-center) @ world)
        obj.matrix_world = Matrix.Identity(4)
        obj.select_set(True)
    return baked_mesh_count
