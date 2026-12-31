import argparse
import contextlib
import hashlib
import json
import math
import os
import re
import statistics
import sys
import tempfile
import time
from copy import deepcopy
from itertools import product
from typing import Optional

import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.append(SCRIPT_DIR)

from script_bootstrap import append_script_search_paths


append_script_search_paths(globals().get("__file__"), bpy.data.filepath, os.getcwd())

from render_cache import RenderCache  # noqa: E402
from export_scene_rail_bogies import NAMES as RAIL_BOGIE_NAMES, split_rail_bogies  # noqa: E402
from road_native_surface import publish_road_surface  # noqa: E402
from render_readability import (uses_readability_profile, has_contact_shadow, configure_readability,
    restore_materials, host_floor_bounds, render_contact_shadow, shadow_output_path)  # noqa: E402
from render_scene_common import find_material_sidecar, resolve_asset_path, resolve_exported_texture_path  # noqa: E402
from import_render_scene import import_render_scene  # noqa: E402
from render_scene_common import (  # noqa: E402
    PIXELS_PER_METER,
    apply_render_mode,
    collection_world_bounds,
    create_bounds_debug_box,
    ensure_directory,
    load_json,
    normalize_search_roots,
    normalize_material_name,
    project_world_point_to_render,
    render_output_key,
    resolve_preview_direction,
    resolve_scene_variant_document,
    resolve_scene_variant_id,
    remove_collection,
    remove_collections_with_prefix,
    remove_default_startup_scene_objects,
    scene_variant_ids,
)


TRENCH_READABILITY_STRUCTURE_IDS = {"trencht1", "trencht2", "trencht3"}
TRENCH_READABILITY_PROFILES = {
    "components/floor": {
        "color_scale": (0.93, 0.915, 0.9),
        "shadow_radius": 28.0,
        "shadow_strength": 0.34,
        "shadow_power": 1.15,
        "center_lift": 0.12,
        "center_power": 1.1,
    },
    "mods/stairs": {
        "color_scale": (0.978, 0.968, 0.958),
        "shadow_radius": 16.0,
        "shadow_strength": 0.16,
        "shadow_power": 1.15,
        "center_lift": 0.05,
        "center_power": 1.05,
    },
    "mods/oneway": {
        "color_scale": (0.978, 0.968, 0.958),
        "shadow_radius": 16.0,
        "shadow_strength": 0.16,
        "shadow_power": 1.15,
        "center_lift": 0.05,
        "center_power": 1.05,
    },
}
FLAT_EDGE_ALPHA_THRESHOLD = 0.5
FLAT_REGION_LINE_THICKNESS = 1
FLAT_FINAL_LINE_THICKNESS = 3
FLAT_FILL_SATURATION = 1.34
FLAT_FILL_VIBRANCE = 0.32
FLAT_FILL_CONTRAST = 1.18
FLAT_FILL_GAMMA = 0.90
PENCIL_FALLBACK_MIN_VISIBLE_SOURCE_RATIO = 0.08
BLENDER_RECYCLE_RSS_BYTES = 6 * 1024 * 1024 * 1024
BLENDER_RECYCLE_PRIVATE_BYTES = 8 * 1024 * 1024 * 1024
SLOW_RENDER_ROLE_SECONDS = 10.0
FORTT3_MITERED_WALL_COMPONENT_KEYS = {
    "components/backwall",
    "components/frontwall",
    "components/leftwall",
    "components/rightwall",
}
FORTT3_MITER_HIGH_SHORT_EDGE_BY_COMPONENT = {
    # Mesh-local UV orientation is not consistent across the four exported wall
    # components. These values are the component-local equivalents of the
    # verified FrontWall cut, rather than an unreliable world-axis inference.
    "frontwall": False,
    "backwall": True,
    # Blender's image pixel rows run bottom-up, so the horizontal wall renders
    # use the opposite short-edge selector from their top-down file appearance.
    "leftwall": False,
    "rightwall": True,
}

def collection_root_anchor_point(collection):
    root_objects = [obj for obj in collection.objects if obj.parent is None]
    if not root_objects:
        return Vector((0.0, 0.0, 0.0))

    if len(root_objects) == 1:
        return root_objects[0].matrix_world.translation.copy()

    combined = Vector((0.0, 0.0, 0.0))
    for obj in root_objects:
        combined += obj.matrix_world.translation
    return combined / float(len(root_objects))


def rail_render_part(document):
    if document["structure"]["id"] not in {"trainlrartillery", "trainhospital"}:
        return None
    key = document["render"]["outputKey"]
    part = key.removeprefix("components/")
    return part if key != part and part in ("rail-body", *RAIL_BOGIE_NAMES) else None


def isolate_rail_render_part(structure_id, collection, part, ground):
    meshes = [obj for obj in collection.all_objects if obj.type == "MESH" and not obj.hide_render]
    output, parts = split_rail_bogies(structure_id, meshes, collection, ground)
    groups = {obj: parent or name for name, obj, _, parent in parts}
    visible = [obj for obj in output if groups.get(obj, "rail-body") == part]
    if not visible:
        raise RuntimeError(f"{structure_id}: no meshes for {part}")
    for obj in output:
        obj.hide_render = obj not in visible
    bpy.context.view_layer.update()


def render_sidecar_paths(output_path: str, structure_id: str, output_key: str, render_data_root=None):
    paths = []
    if render_data_root:
        normalized_key = output_key.replace("/", os.sep).replace("\\", os.sep)
        paths.append(os.path.join(render_data_root, structure_id, f"{normalized_key}.render.json"))
    else:
        paths.append(f"{output_path}.render.json")
    if re.search(r"\.texture(?:\.[0-9a-f]{6})?\.webp$", output_path.lower()) or re.search(
        r"\.texture\.flat(?:\.[0-9a-f]{6})?\.webp$", output_path.lower()
    ):
        paths.append(output_path[:-len(".webp")] + ".json")
    return paths


def write_render_sidecar(output_path: str, structure_id: str, output_key: str, render_state: dict, pixels_per_meter: float, anchor: dict):
    resolution_x, resolution_y = render_state["resolution"]
    anchor_pixel_x = float(anchor.get("pixelX", float(resolution_x) * 0.5))
    anchor_pixel_y = float(anchor.get("pixelY", float(resolution_y) * 0.5))
    image_center_x = float(resolution_x) * 0.5
    image_center_y = float(resolution_y) * 0.5
    # Board-placement offsets describe how far the fitted render center must
    # move to land the authored anchor on the board origin, in board pixels.
    offset_x_pixels = image_center_x - anchor_pixel_x
    offset_y_pixels = image_center_y - anchor_pixel_y
    sidecar_document = {
        "schemaVersion": "1.0.0",
        "structureId": structure_id,
        "outputKey": output_key,
        "mode": render_state["mode"],
        "sceneVariant": render_state.get("sceneVariant"),
        "previewVariant": render_state.get("previewVariant"),
        "width": float(resolution_x),
        "height": float(resolution_y),
        "pixelsPerMeter": float(pixels_per_meter),
        "anchorPixelX": anchor_pixel_x,
        "anchorPixelY": anchor_pixel_y,
        "imageCenterPixelX": image_center_x,
        "imageCenterPixelY": image_center_y,
        "offsetXPixels": offset_x_pixels,
        "offsetYPixels": offset_y_pixels,
        "offsetX": offset_x_pixels,
        "offsetY": offset_y_pixels,
    }
    if render_state.get("contactShadow"):
        sidecar_document["contactShadow"] = render_state["contactShadow"]
    for sidecar_path in render_sidecar_paths(output_path, structure_id, output_key, render_state.get("renderDataRoot")):
        ensure_directory(os.path.dirname(sidecar_path))
        with open(sidecar_path, "w", encoding="utf-8") as handle:
            json.dump(sidecar_document, handle, indent=2)
            handle.write("\n")


def parse_args():
    raw_args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", required=True, help="Absolute path to render bundle index manifest")
    parser.add_argument("--output-dir", required=True, help="Absolute output directory for rendered WebP files")
    parser.add_argument("--public-root", default=None)
    parser.add_argument("--foxwatch-output-root", default=None)
    parser.add_argument("--render-data-root", default=None)
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--only", action="append", default=[])
    parser.add_argument("--scene-entry", action="append", default=[])
    parser.add_argument("--scene-variant", action="append", default=[])
    parser.add_argument("--mode", action="append", choices=["topdown", "preview", "icon", "flat"], default=[])
    parser.add_argument("--pixels-per-meter", type=float, default=PIXELS_PER_METER)
    parser.add_argument("--preview-size", type=int, default=256)
    parser.add_argument("--icon-size", type=int, default=256)
    parser.add_argument("--debug-bounds", action="store_true")
    parser.add_argument("--purge-existing", action="store_true")
    parser.add_argument("--verbose", action="store_true")
    parser.add_argument("--result-journal", default=None, help="Write a machine-readable result journal")
    parser.add_argument("--metrics-journal", default=None, help="Write lightweight batch metrics and recycling state")
    parser.add_argument("--recycle-request", default=None, help="Recycle between dependency groups when this file exists")
    parser.add_argument("--render-cache-dir", default=None, help="Reuse content-verified render groups from this cache")
    parser.add_argument("--force-render", action="store_true", help="Render even when visual inputs and outputs match")
    return parser.parse_args(raw_args)


def file_sha256(file_path: str) -> str:
    digest = hashlib.sha256()
    with open(file_path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def image_dimensions(image_path: str) -> tuple[int, int]:
    image = bpy.data.images.load(image_path, check_existing=False)
    try:
        return int(image.size[0]), int(image.size[1])
    finally:
        bpy.data.images.remove(image)


def process_memory_bytes() -> dict[str, int]:
    if os.name != "nt":
        try:
            import resource
            return {"rss": int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss) * 1024, "private": 0}
        except Exception:
            return {"rss": 0, "private": 0}
    try:
        import ctypes
        from ctypes import wintypes

        class PROCESS_MEMORY_COUNTERS_EX(ctypes.Structure):
            _fields_ = [
                ("cb", wintypes.DWORD),
                ("PageFaultCount", wintypes.DWORD),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
                ("PrivateUsage", ctypes.c_size_t),
            ]

        counters = PROCESS_MEMORY_COUNTERS_EX()
        counters.cb = ctypes.sizeof(counters)
        get_current_process = ctypes.windll.kernel32.GetCurrentProcess
        get_current_process.restype = wintypes.HANDLE
        handle = get_current_process()
        get_process_memory_info = ctypes.windll.psapi.GetProcessMemoryInfo
        get_process_memory_info.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
        get_process_memory_info.restype = wintypes.BOOL
        if not get_process_memory_info(handle, ctypes.byref(counters), counters.cb):
            return {"rss": 0, "private": 0}
        return {"rss": int(counters.WorkingSetSize), "private": int(counters.PrivateUsage)}
    except Exception:
        return {"rss": 0, "private": 0}


def write_result_journal(file_path: Optional[str], outputs: list[dict], rendered_count: int) -> None:
    if not file_path:
        return
    resolved_path = os.path.abspath(file_path)
    ensure_directory(os.path.dirname(resolved_path))
    document = {
        "schemaVersion": 1,
        "status": "complete",
        "renderedStructures": rendered_count,
        "memory": process_memory_bytes(),
        "outputs": outputs,
    }
    temporary_path = f"{resolved_path}.{os.getpid()}.tmp"
    with open(temporary_path, "w", encoding="utf-8") as handle:
        json.dump(document, handle, indent=2)
        handle.write("\n")
    os.replace(temporary_path, resolved_path)


def write_metrics_journal(
    file_path: Optional[str],
    status: str,
    completed_scene_entries: list[str],
    remaining_scene_entries: list[str],
    rendered_count: int,
    elapsed_seconds: float,
    peak_memory: dict[str, int],
    slow_roles: list[dict],
    dependency_group_timings: list[dict],
) -> None:
    if not file_path:
        return
    resolved_path = os.path.abspath(file_path)
    ensure_directory(os.path.dirname(resolved_path))
    document = {
        "schemaVersion": 1,
        "status": status,
        "completedSceneEntries": completed_scene_entries,
        "remainingSceneEntries": remaining_scene_entries,
        "renderedStructures": rendered_count,
        "elapsedMs": round(elapsed_seconds * 1000.0),
        "peakMemory": peak_memory,
        "slowRoles": slow_roles,
        "dependencyGroupTimings": dependency_group_timings,
    }
    temporary_path = f"{resolved_path}.{os.getpid()}.tmp"
    with open(temporary_path, "w", encoding="utf-8") as handle:
        json.dump(document, handle, indent=2)
        handle.write("\n")
    os.replace(temporary_path, resolved_path)


def alpha_margins_from_image_path(image_path: str, alpha_threshold: float = 0.04):
    if not os.path.exists(image_path):
        return None

    image = bpy.data.images.load(image_path, check_existing=False)
    try:
        width, height = image.size
        if width <= 0 or height <= 0:
            return None

        pixels = list(image.pixels)
        min_x = width
        min_y = height
        max_x = -1
        max_y = -1

        for y in range(height):
            row_offset = y * width * 4
            for x in range(width):
                alpha = pixels[row_offset + (x * 4) + 3]
                if alpha <= alpha_threshold:
                    continue
                if x < min_x:
                    min_x = x
                if y < min_y:
                    min_y = y
                if x > max_x:
                    max_x = x
                if y > max_y:
                    max_y = y

        if max_x < min_x or max_y < min_y:
            return None

        return {
            "left": float(min_x),
            "right": float(width - 1 - max_x),
            "top": float(min_y),
            "bottom": float(height - 1 - max_y),
        }
    finally:
        bpy.data.images.remove(image)


def trench_readability_profile(structure_id: str, output_key: str, mode: str):
    if mode != "topdown":
        return None

    if str(structure_id or "").strip().lower() not in TRENCH_READABILITY_STRUCTURE_IDS:
        return None

    return TRENCH_READABILITY_PROFILES.get(str(output_key or "").replace("\\", "/").strip().lower())


def alpha_edge_distances(width: int, height: int, pixels: list[float], alpha_threshold: float = 0.01):
    distances = [float("inf")] * (width * height)

    for y in range(height):
        for x in range(width):
            pixel_index = ((y * width) + x) * 4
            if pixels[pixel_index + 3] <= alpha_threshold:
                distances[(y * width) + x] = 0.0

    neighbor_offsets = [
        (-1, 0, 1.0),
        (0, -1, 1.0),
        (-1, -1, 1.41421356237),
        (1, -1, 1.41421356237),
    ]
    for y in range(height):
        for x in range(width):
            index = (y * width) + x
            best = distances[index]
            for offset_x, offset_y, step_cost in neighbor_offsets:
                sample_x = x + offset_x
                sample_y = y + offset_y
                if sample_x < 0 or sample_x >= width or sample_y < 0 or sample_y >= height:
                    continue
                best = min(best, distances[(sample_y * width) + sample_x] + step_cost)
            distances[index] = best

    neighbor_offsets = [
        (1, 0, 1.0),
        (0, 1, 1.0),
        (1, 1, 1.41421356237),
        (-1, 1, 1.41421356237),
    ]
    for y in range(height - 1, -1, -1):
        for x in range(width - 1, -1, -1):
            index = (y * width) + x
            best = distances[index]
            for offset_x, offset_y, step_cost in neighbor_offsets:
                sample_x = x + offset_x
                sample_y = y + offset_y
                if sample_x < 0 or sample_x >= width or sample_y < 0 or sample_y >= height:
                    continue
                best = min(best, distances[(sample_y * width) + sample_x] + step_cost)
            distances[index] = best

    return distances


def apply_readability_grade(output_path: str, profile, lossless_webp: bool = False):
    if profile is None or not os.path.exists(output_path):
        return

    image = bpy.data.images.load(output_path, check_existing=False)
    try:
        width, height = image.size
        if width <= 0 or height <= 0:
            return

        pixels = list(image.pixels)
        red_scale, green_scale, blue_scale = profile["color_scale"]
        shadow_radius = max(float(profile.get("shadow_radius", 0.0)), 0.0)
        shadow_strength = max(float(profile.get("shadow_strength", 0.0)), 0.0)
        shadow_power = max(float(profile.get("shadow_power", 1.0)), 0.01)
        center_lift = max(float(profile.get("center_lift", 0.0)), 0.0)
        center_power = max(float(profile.get("center_power", 1.0)), 0.01)
        distances = alpha_edge_distances(width, height, pixels)
        max_distance = max((distance for index, distance in enumerate(distances) if pixels[(index * 4) + 3] > 0.0), default=0.0)
        for index in range(0, len(pixels), 4):
            alpha = pixels[index + 3]
            if alpha <= 0.0:
                continue

            edge_distance = distances[index // 4]
            shadow_factor = 1.0
            if shadow_radius > 0.0 and edge_distance < shadow_radius:
                proximity = 1.0 - max(0.0, min(1.0, edge_distance / shadow_radius))
                shadow_factor = 1.0 - (shadow_strength * (proximity ** shadow_power))

            center_factor = 1.0
            if center_lift > 0.0 and max_distance > 0.0:
                center_proximity = max(0.0, min(1.0, edge_distance / max_distance))
                center_factor = 1.0 + (center_lift * (center_proximity ** center_power))

            pixels[index] = max(0.0, min(1.0, pixels[index] * red_scale * shadow_factor * center_factor))
            pixels[index + 1] = max(0.0, min(1.0, pixels[index + 1] * green_scale * shadow_factor * center_factor))
            pixels[index + 2] = max(0.0, min(1.0, pixels[index + 2] * blue_scale * shadow_factor * center_factor))

        image.pixels.foreach_set(pixels)
        if lossless_webp:
            previous_view_state = set_neutral_view_transform(bpy.context.scene)
            image_settings = bpy.context.scene.render.image_settings
            previous_file_format = getattr(image_settings, "file_format", None)
            previous_color_mode = getattr(image_settings, "color_mode", None)
            previous_quality = getattr(image_settings, "quality", None)
            previous_webp_lossless = getattr(image_settings, "webp_lossless", None)
            set_webp_lossless(image_settings)
            try:
                image.save_render(output_path, scene=bpy.context.scene)
            finally:
                restore_view_transform(bpy.context.scene, previous_view_state)
                if previous_file_format is not None:
                    image_settings.file_format = previous_file_format
                if previous_color_mode is not None:
                    image_settings.color_mode = previous_color_mode
                if previous_quality is not None:
                    image_settings.quality = previous_quality
                if previous_webp_lossless is not None and hasattr(image_settings, "webp_lossless"):
                    image_settings.webp_lossless = previous_webp_lossless
        else:
            image.filepath_raw = output_path
            image.file_format = "WEBP"
            image.save()
    finally:
        bpy.data.images.remove(image)


def apply_repeat_axis_edge_wrap(output_path: str, repeat_axis: str, mode: str, repeat_region=None):
    normalized_axis = str(repeat_axis or "").strip().lower()
    if mode != "topdown" or normalized_axis not in {"x", "y"} or not os.path.exists(output_path):
        return

    image = bpy.data.images.load(output_path, check_existing=False)
    try:
        width, height = image.size
        if width < 2 or height < 2:
            return

        pixels = list(image.pixels[:])
        pair_count = height if normalized_axis == "x" else width
        extent = width if normalized_axis == "x" else height
        first_index, last_index = 0, extent - 1
        if repeat_region is not None:
            if (len(repeat_region) != 2 or not 0 <= repeat_region[0] < repeat_region[1] <= 1):
                raise ValueError("repeatRegion must bound one nonempty normalized texture region")
            first_index = round(extent * repeat_region[0])
            last_index = round(extent * repeat_region[1]) - 1
        if last_index <= first_index:
            return
        for pair_index in range(pair_count):
            if normalized_axis == "x":
                first_offset = ((pair_index * width) + first_index) * 4
                last_offset = ((pair_index * width) + last_index) * 4
            else:
                first_offset = ((first_index * width) + pair_index) * 4
                last_offset = ((last_index * width) + pair_index) * 4

            # Rasterization treats the far edge as half-open, so its last column
            # can retain antialiased alpha even when the native mesh fills the
            # repeat exactly. Use whichever boundary sample has better coverage
            # and mirror it onto both sides. Matching RGBA makes linear filtering
            # continuous when the texture wraps from 1 back to 0.
            source_offset = (
                first_offset
                if pixels[first_offset + 3] >= pixels[last_offset + 3]
                else last_offset
            )
            boundary_pixel = pixels[source_offset:source_offset + 4]
            pixels[first_offset:first_offset + 4] = boundary_pixel
            pixels[last_offset:last_offset + 4] = boundary_pixel

        image.pixels[:] = pixels
        image.update()
        previous_view_state = set_neutral_view_transform(bpy.context.scene)
        image_settings = bpy.context.scene.render.image_settings
        previous_file_format = getattr(image_settings, "file_format", None)
        previous_color_mode = getattr(image_settings, "color_mode", None)
        previous_quality = getattr(image_settings, "quality", None)
        previous_webp_lossless = getattr(image_settings, "webp_lossless", None)
        set_image_output_format(image_settings, output_path, lossless_webp=False)
        try:
            image.save_render(output_path, scene=bpy.context.scene)
        finally:
            restore_view_transform(bpy.context.scene, previous_view_state)
            if previous_file_format is not None:
                image_settings.file_format = previous_file_format
            if previous_color_mode is not None:
                image_settings.color_mode = previous_color_mode
            if previous_quality is not None:
                image_settings.quality = previous_quality
            if previous_webp_lossless is not None and hasattr(image_settings, "webp_lossless"):
                image_settings.webp_lossless = previous_webp_lossless
    finally:
        bpy.data.images.remove(image)


def parse_calibration_background_color(value):
    normalized = str(value or "").strip().lstrip("#")
    if len(normalized) not in {6, 8}:
        return None

    try:
        components = [int(normalized[index:index + 2], 16) / 255.0 for index in range(0, len(normalized), 2)]
    except ValueError:
        return None

    if len(components) == 3:
        components.append(1.0)
    return components


def apply_calibration_background(output_path: str, color_value, mode: str):
    color = parse_calibration_background_color(color_value)
    if mode != "topdown" or color is None or not os.path.exists(output_path):
        return

    image = bpy.data.images.load(output_path, check_existing=False)
    try:
        pixels = list(image.pixels[:])
        for index in range(0, len(pixels), 4):
            alpha = max(0.0, min(1.0, pixels[index + 3]))
            inverse_alpha = 1.0 - alpha
            pixels[index] = (pixels[index] * alpha) + (color[0] * inverse_alpha)
            pixels[index + 1] = (pixels[index + 1] * alpha) + (color[1] * inverse_alpha)
            pixels[index + 2] = (pixels[index + 2] * alpha) + (color[2] * inverse_alpha)
            pixels[index + 3] = 1.0

        image.pixels[:] = pixels
        image.update()
        previous_view_state = set_neutral_view_transform(bpy.context.scene)
        image_settings = bpy.context.scene.render.image_settings
        previous_file_format = getattr(image_settings, "file_format", None)
        previous_color_mode = getattr(image_settings, "color_mode", None)
        previous_quality = getattr(image_settings, "quality", None)
        previous_webp_lossless = getattr(image_settings, "webp_lossless", None)
        set_image_output_format(image_settings, output_path, lossless_webp=False)
        try:
            image.save_render(output_path, scene=bpy.context.scene)
        finally:
            restore_view_transform(bpy.context.scene, previous_view_state)
            if previous_file_format is not None:
                image_settings.file_format = previous_file_format
            if previous_color_mode is not None:
                image_settings.color_mode = previous_color_mode
            if previous_quality is not None:
                image_settings.quality = previous_quality
            if previous_webp_lossless is not None and hasattr(image_settings, "webp_lossless"):
                image_settings.webp_lossless = previous_webp_lossless
    finally:
        bpy.data.images.remove(image)


def read_render_texture_sidecar(texture_path: str):
    sidecar_path = os.path.splitext(texture_path)[0] + ".json"
    if not os.path.exists(sidecar_path):
        return None

    try:
        with open(sidecar_path, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return None


def render_layer_bounds(sidecar: dict):
    width = float(sidecar.get("width") or 0)
    height = float(sidecar.get("height") or 0)
    offset_x = float(sidecar.get("offsetX") or 0)
    offset_y = float(sidecar.get("offsetY") or 0)
    if width <= 0 or height <= 0:
        return None
    return {
        "minX": offset_x - (width * 0.5),
        "maxX": offset_x + (width * 0.5),
        "minY": offset_y - (height * 0.5),
        "maxY": offset_y + (height * 0.5),
        "width": width,
        "height": height,
        "vertical": height >= width,
    }


def resolve_fortt3_wall_miter_depth(output_path: str):
    own_sidecar = read_render_texture_sidecar(output_path)
    own_bounds = render_layer_bounds(own_sidecar or {})
    if own_bounds is None:
        return None, 0

    component_id = os.path.basename(os.path.dirname(output_path)).lower()
    components_directory = os.path.dirname(os.path.dirname(output_path))
    overlap_depth = 0.0
    for neighbor_id in os.listdir(components_directory):
        normalized_neighbor_id = neighbor_id.lower()
        if normalized_neighbor_id == component_id or not normalized_neighbor_id.endswith("wall"):
            continue
        sidecar_path = os.path.join(components_directory, neighbor_id, f"{neighbor_id}.texture.webp")
        neighbor_sidecar = read_render_texture_sidecar(sidecar_path)
        neighbor_bounds = render_layer_bounds(neighbor_sidecar or {})
        if neighbor_bounds is None or own_bounds["vertical"] == neighbor_bounds["vertical"]:
            continue

        min_x = max(own_bounds["minX"], neighbor_bounds["minX"])
        max_x = min(own_bounds["maxX"], neighbor_bounds["maxX"])
        min_y = max(own_bounds["minY"], neighbor_bounds["minY"])
        max_y = min(own_bounds["maxY"], neighbor_bounds["maxY"])
        if max_x <= min_x or max_y <= min_y:
            continue

        overlap_depth = max(overlap_depth, min(max_x - min_x, max_y - min_y))

    # Leave a one-pixel overlap at the seam so filtering cannot expose a hairline
    # gap between neighboring component textures.
    return own_bounds, max(0, math.ceil(overlap_depth) - 1)


def apply_component_wall_miter_mask(output_path: str, structure_id: str, output_key: str, mode: str):
    """Trim fortt3 component-wall ends so adjacent walls meet on a 45-degree seam.

    This only changes alpha inside an already-rendered component texture. It keeps
    the render canvas and anchor sidecar intact, so board placement remains based
    on the component's real source transform.
    """
    normalized_output_key = str(output_key or "").replace("\\", "/").strip().lower()
    if (
        str(structure_id or "").strip().lower() != "fortt3"
        or normalized_output_key not in FORTT3_MITERED_WALL_COMPONENT_KEYS
        or mode != "topdown"
        or not os.path.exists(output_path)
    ):
        return

    image = bpy.data.images.load(output_path, check_existing=False)
    try:
        width, height = image.size
        if width < 2 or height < 2:
            return

        own_bounds, miter_depth = resolve_fortt3_wall_miter_depth(output_path)
        if own_bounds is None or miter_depth <= 0:
            return

        pixels = list(image.pixels[:])
        is_vertical_wall = own_bounds["vertical"]
        short_span = width if is_vertical_wall else height
        long_span = height if is_vertical_wall else width
        miter_depth = min(miter_depth, short_span, long_span)
        component_id = os.path.basename(os.path.dirname(output_path)).lower()
        cut_from_high_short_edge = FORTT3_MITER_HIGH_SHORT_EDGE_BY_COMPONENT.get(
            component_id,
            False,
        )
        for y in range(height):
            for x in range(width):
                short_index = x if is_vertical_wall else y
                long_index = y if is_vertical_wall else x
                short_distance = (
                    (short_span - 1 - short_index)
                    if cut_from_high_short_edge
                    else short_index
                )
                trim_start = long_index < (miter_depth - short_distance)
                trim_end = long_index >= (long_span - miter_depth + short_distance)
                if not trim_start and not trim_end:
                    continue
                pixel_offset = ((y * width) + x) * 4
                pixels[pixel_offset] = 0.0
                pixels[pixel_offset + 1] = 0.0
                pixels[pixel_offset + 2] = 0.0
                pixels[pixel_offset + 3] = 0.0

        # Keep the FILE-backed image and its color-space metadata. Copying these
        # linear pixels into a generated float image makes Blender apply a second
        # display transform and washes out the component RGB during save.
        image.pixels[:] = pixels
        image.update()
        previous_view_state = set_neutral_view_transform(bpy.context.scene)
        image_settings = bpy.context.scene.render.image_settings
        previous_file_format = getattr(image_settings, "file_format", None)
        previous_color_mode = getattr(image_settings, "color_mode", None)
        previous_quality = getattr(image_settings, "quality", None)
        previous_webp_lossless = getattr(image_settings, "webp_lossless", None)
        set_image_output_format(image_settings, output_path)
        try:
            image.save_render(output_path, scene=bpy.context.scene)
        finally:
            restore_view_transform(bpy.context.scene, previous_view_state)
            if previous_file_format is not None:
                image_settings.file_format = previous_file_format
            if previous_color_mode is not None:
                image_settings.color_mode = previous_color_mode
            if previous_quality is not None:
                image_settings.quality = previous_quality
            if previous_webp_lossless is not None and hasattr(image_settings, "webp_lossless"):
                image_settings.webp_lossless = previous_webp_lossless
    finally:
        bpy.data.images.remove(image)


def clamp01(value: float) -> float:
    return max(0.0, min(1.0, value))


def ensure_fallback_source_material():
    material_name = "FoxWatchFallbackSourceMaterial"
    existing_material = bpy.data.materials.get(material_name)
    if existing_material is not None:
        return existing_material

    material = bpy.data.materials.new(name=material_name)
    node_tree = material.node_tree
    node_tree.nodes.clear()

    output_node = node_tree.nodes.new(type="ShaderNodeOutputMaterial")
    output_node.location = (240, 0)
    diffuse_node = node_tree.nodes.new(type="ShaderNodeBsdfDiffuse")
    diffuse_node.location = (0, 0)
    diffuse_node.inputs[0].default_value = (1.0, 1.0, 1.0, 1.0)
    diffuse_node.inputs[1].default_value = 1.0
    node_tree.links.new(diffuse_node.outputs[0], output_node.inputs[0])
    return material


def ensure_flat_lineart_material():
    material_name = "FoxWatchFlatLineartMaterial"
    existing_material = bpy.data.materials.get(material_name)
    if existing_material is not None:
        return existing_material

    material = bpy.data.materials.new(name=material_name)
    node_tree = material.node_tree
    node_tree.nodes.clear()

    output_node = node_tree.nodes.new(type="ShaderNodeOutputMaterial")
    output_node.location = (240, 0)
    transparent_node = node_tree.nodes.new(type="ShaderNodeBsdfTransparent")
    transparent_node.location = (0, 0)
    node_tree.links.new(transparent_node.outputs[0], output_node.inputs[0])
    material.blend_method = "BLEND"
    if hasattr(material, "shadow_method"):
        material.shadow_method = "NONE"
    return material


FOUNDATION_FLOOR_IDS = {
    "foundation011x2t1", "foundation011x2t3",
    "foundation012x2t1", "foundation012x2t3",
    "foundation01t1", "foundation01t3",
    "foundation02t1", "foundation02t3",
}


def is_foundation_floor_render(structure_id: str, output_key: str, mode: str) -> bool:
    normalized_key = str(output_key or "").replace("\\", "/").strip("/").lower()
    return mode == "topdown" and str(structure_id or "").lower() in FOUNDATION_FLOOR_IDS and normalized_key == "components/floor"


def is_bunker_floor_render(structure_id: str, output_key: str, mode: str) -> bool:
    if mode != "topdown":
        return False
    normalized_id = str(structure_id or "").lower()
    normalized_key = str(output_key or "").replace("\\", "/").strip("/").lower()
    if normalized_id == "weatherstation":
        return normalized_key == "components/floormesh"
    return normalized_key == "components/floor" and re.fullmatch(
        r"(?:fort(?:corner)?t[123]|ammoroomt[23]|artilleryait[123]|atgunait[123]|engineroomt[23]|"
        r"fortflamet[23]|fortradart[123]|fortrampt[123]|medicalroomt[123]|mgait[123]|"
        r"observationbunkert[123]|rifleait[123]|fortfirepitt[123]|fortartillerysheltert[123]|trench(?:int)?t[123])",
        normalized_id,
    ) is not None


def set_webp_lossless(image_settings):
    image_settings.file_format = "WEBP"
    if hasattr(image_settings, "color_mode"):
        image_settings.color_mode = "RGBA"
    if hasattr(image_settings, "quality"):
        image_settings.quality = 100
    for property_name in ("webp_lossless", "use_webp_lossless", "use_lossless"):
        if hasattr(image_settings, property_name):
            setattr(image_settings, property_name, True)


def set_webp_lossy(image_settings, quality: int = 90):
    image_settings.file_format = "WEBP"
    if hasattr(image_settings, "color_mode"):
        image_settings.color_mode = "RGBA"
    if hasattr(image_settings, "quality"):
        image_settings.quality = quality
    if hasattr(image_settings, "webp_lossless"):
        image_settings.webp_lossless = False
    if hasattr(image_settings, "use_webp_lossless"):
        image_settings.use_webp_lossless = False
    if hasattr(image_settings, "use_lossless"):
        image_settings.use_lossless = False


def set_image_output_format(image_settings, output_path: str, lossless_webp: bool = True):
    extension = os.path.splitext(str(output_path or ""))[1].lower()
    if extension == ".png":
        image_settings.file_format = "PNG"
        if hasattr(image_settings, "color_mode"):
            image_settings.color_mode = "RGBA"
        if hasattr(image_settings, "quality"):
            image_settings.quality = 100
        if hasattr(image_settings, "compression"):
            image_settings.compression = 15
        return

    if lossless_webp:
        set_webp_lossless(image_settings)
    else:
        set_webp_lossy(image_settings)


def set_neutral_view_transform(scene):
    view_settings = scene.view_settings
    display_settings = scene.display_settings
    previous_view_transform = getattr(view_settings, "view_transform", None)
    previous_look = getattr(view_settings, "look", None)
    previous_exposure = getattr(view_settings, "exposure", None)
    previous_gamma = getattr(view_settings, "gamma", None)
    previous_display_device = getattr(display_settings, "display_device", None)

    if hasattr(display_settings, "display_device"):
        display_settings.display_device = "sRGB"
    if hasattr(view_settings, "view_transform"):
        available_names = set()
        if hasattr(bpy, "app") and hasattr(bpy.app, "ocio") and hasattr(bpy.app.ocio, "getCurrentConfig"):
            try:
                config = bpy.app.ocio.getCurrentConfig()
                if hasattr(config, "getViews"):
                    available_names = {str(name) for name in config.getViews()}
            except Exception:
                available_names = set()
        if "Standard" in available_names or not available_names:
            view_settings.view_transform = "Standard"
        elif "Raw" in available_names:
            view_settings.view_transform = "Raw"
    if hasattr(view_settings, "look"):
        view_settings.look = "None"
    if hasattr(view_settings, "exposure"):
        view_settings.exposure = 0.0
    if hasattr(view_settings, "gamma"):
        view_settings.gamma = 1.0

    return {
        "view_transform": previous_view_transform,
        "look": previous_look,
        "exposure": previous_exposure,
        "gamma": previous_gamma,
        "display_device": previous_display_device,
    }


def restore_view_transform(scene, previous_state):
    view_settings = scene.view_settings
    display_settings = scene.display_settings
    if previous_state.get("display_device") is not None and hasattr(display_settings, "display_device"):
        display_settings.display_device = previous_state["display_device"]
    if previous_state.get("view_transform") is not None and hasattr(view_settings, "view_transform"):
        view_settings.view_transform = previous_state["view_transform"]
    if previous_state.get("look") is not None and hasattr(view_settings, "look"):
        view_settings.look = previous_state["look"]
    if previous_state.get("exposure") is not None and hasattr(view_settings, "exposure"):
        view_settings.exposure = previous_state["exposure"]
    if previous_state.get("gamma") is not None and hasattr(view_settings, "gamma"):
        view_settings.gamma = previous_state["gamma"]


@contextlib.contextmanager
def suppress_native_stderr():
    """Mute C/C++ stderr (e.g. Freestyle duplicate-edge noise) without hiding Python logs."""
    sys.stderr.flush()
    try:
        os.fsync(2)
    except OSError:
        pass

    with open(os.devnull, "w", encoding="utf-8") as devnull:
        saved_fd = os.dup(2)
        try:
            os.dup2(devnull.fileno(), 2)
            yield
        finally:
            sys.stderr.flush()
            os.dup2(saved_fd, 2)
            os.close(saved_fd)


def render_fallback_source(output_path: str):
    view_layer = bpy.context.view_layer
    image_settings = bpy.context.scene.render.image_settings
    previous_override = view_layer.material_override
    previous_use_freestyle = bpy.context.scene.render.use_freestyle
    previous_file_format = getattr(image_settings, "file_format", None)
    previous_color_mode = getattr(image_settings, "color_mode", None)
    previous_quality = getattr(image_settings, "quality", None)
    previous_webp_lossless = getattr(image_settings, "webp_lossless", None)
    bpy.context.scene.render.filepath = output_path
    view_layer.material_override = ensure_fallback_source_material()
    bpy.context.scene.render.use_freestyle = True
    set_image_output_format(image_settings, output_path)

    freestyle_settings = view_layer.freestyle_settings
    while len(freestyle_settings.linesets) > 1:
        freestyle_settings.linesets.remove(freestyle_settings.linesets[-1])
    if len(freestyle_settings.linesets) == 0:
        line_set = freestyle_settings.linesets.new("FoxWatchFallback")
    else:
        line_set = freestyle_settings.linesets[0]

    line_style = line_set.linestyle
    if hasattr(line_style, "thickness"):
        line_style.thickness = 1.5
    if hasattr(line_style, "thickness_position"):
        line_style.thickness_position = "CENTER"
    if hasattr(line_style, "color"):
        line_style.color = (0.0, 0.0, 0.0)
    if hasattr(line_style, "alpha"):
        line_style.alpha = 1.0

    line_set.select_by_visibility = True
    line_set.visibility = "VISIBLE"
    line_set.select_contour = False
    line_set.select_external_contour = False
    line_set.select_silhouette = False
    line_set.select_border = False
    line_set.select_crease = True
    line_set.select_ridge_valley = False
    line_set.select_material_boundary = False
    line_set.select_edge_mark = False
    line_set.select_suggestive_contour = False
    try:
        # Freestyle prints non-fatal "edge appears twice, correcting" noise for
        # non-manifold game meshes; mute only during this render.
        with suppress_native_stderr():
            bpy.ops.render.render(write_still=True)
    finally:
        bpy.context.scene.render.use_freestyle = previous_use_freestyle
        view_layer.material_override = previous_override
        if previous_file_format is not None:
            image_settings.file_format = previous_file_format
        if previous_color_mode is not None:
            image_settings.color_mode = previous_color_mode
        if previous_quality is not None:
            image_settings.quality = previous_quality
        if previous_webp_lossless is not None and hasattr(image_settings, "webp_lossless"):
            image_settings.webp_lossless = previous_webp_lossless


def render_flat_lineart_source(output_path: str, thickness: int):
    view_layer = bpy.context.view_layer
    image_settings = bpy.context.scene.render.image_settings
    previous_override = view_layer.material_override
    previous_use_freestyle = bpy.context.scene.render.use_freestyle
    previous_file_format = getattr(image_settings, "file_format", None)
    previous_color_mode = getattr(image_settings, "color_mode", None)
    previous_quality = getattr(image_settings, "quality", None)
    previous_webp_lossless = getattr(image_settings, "webp_lossless", None)
    bpy.context.scene.render.filepath = output_path
    view_layer.material_override = ensure_flat_lineart_material()
    bpy.context.scene.render.use_freestyle = True
    set_image_output_format(image_settings, output_path)

    freestyle_settings = view_layer.freestyle_settings
    while len(freestyle_settings.linesets) > 1:
        freestyle_settings.linesets.remove(freestyle_settings.linesets[-1])
    if len(freestyle_settings.linesets) == 0:
        line_set = freestyle_settings.linesets.new("FoxWatchFlat")
    else:
        line_set = freestyle_settings.linesets[0]

    line_style = line_set.linestyle
    if hasattr(line_style, "thickness"):
        line_style.thickness = thickness
    if hasattr(line_style, "thickness_position"):
        line_style.thickness_position = "CENTER"
    if hasattr(line_style, "color"):
        line_style.color = (0.0, 0.0, 0.0)
    if hasattr(line_style, "alpha"):
        line_style.alpha = 1.0

    line_set.select_by_visibility = True
    line_set.visibility = "VISIBLE"
    line_set.select_contour = False
    line_set.select_external_contour = True
    line_set.select_silhouette = True
    line_set.select_border = False
    line_set.select_crease = True
    line_set.select_ridge_valley = False
    line_set.select_material_boundary = False
    line_set.select_edge_mark = False
    line_set.select_suggestive_contour = False
    try:
        with suppress_native_stderr():
            bpy.ops.render.render(write_still=True)
    finally:
        bpy.context.scene.render.use_freestyle = previous_use_freestyle
        view_layer.material_override = previous_override
        if previous_file_format is not None:
            image_settings.file_format = previous_file_format
        if previous_color_mode is not None:
            image_settings.color_mode = previous_color_mode
        if previous_quality is not None:
            image_settings.quality = previous_quality
        if previous_webp_lossless is not None and hasattr(image_settings, "webp_lossless"):
            image_settings.webp_lossless = previous_webp_lossless


def clamp01_channel(value: float) -> float:
    return max(0.0, min(1.0, value))


def stylize_flat_fill_color(red: float, green: float, blue: float) -> tuple[float, float, float]:
    luminance = (red * 0.2126) + (green * 0.7152) + (blue * 0.0722)
    chroma = max(red, green, blue) - min(red, green, blue)
    saturation_scale = FLAT_FILL_SATURATION + ((1.0 - chroma) * FLAT_FILL_VIBRANCE)

    red = luminance + ((red - luminance) * saturation_scale)
    green = luminance + ((green - luminance) * saturation_scale)
    blue = luminance + ((blue - luminance) * saturation_scale)

    target_luminance = 0.5 + ((luminance - 0.5) * FLAT_FILL_CONTRAST)
    target_luminance = pow(clamp01_channel(target_luminance), FLAT_FILL_GAMMA)
    luminance_scale = target_luminance / max(0.001, luminance)

    red *= luminance_scale
    green *= luminance_scale
    blue *= luminance_scale

    return (
        clamp01_channel(red),
        clamp01_channel(green),
        clamp01_channel(blue),
    )


def build_flat_region_fill_colors(
    width: int,
    height: int,
    source_pixels: list[float],
    lineart_pixels: list[float] | None,
) -> list[float]:
    pixel_count = width * height
    output_pixels = [0.0] * (pixel_count * 4)
    visited = [False] * pixel_count
    solid_threshold = 0.001

    barrier_mask = [False] * pixel_count
    if lineart_pixels is not None:
        for pixel_index in range(pixel_count):
            if lineart_pixels[(pixel_index * 4) + 3] > FLAT_EDGE_ALPHA_THRESHOLD:
                barrier_mask[pixel_index] = True

    for pixel_index in range(pixel_count):
        source_offset = pixel_index * 4
        alpha = source_pixels[source_offset + 3]
        if alpha <= solid_threshold:
            visited[pixel_index] = True
            continue
        if barrier_mask[pixel_index] or visited[pixel_index]:
            continue

        region_pixels: list[int] = []
        stack = [pixel_index]
        visited[pixel_index] = True
        red_total = 0.0
        green_total = 0.0
        blue_total = 0.0
        alpha_total = 0.0

        while stack:
            current_index = stack.pop()
            region_pixels.append(current_index)
            current_offset = current_index * 4
            current_alpha = source_pixels[current_offset + 3]
            if current_alpha > solid_threshold:
                red_total += source_pixels[current_offset] * current_alpha
                green_total += source_pixels[current_offset + 1] * current_alpha
                blue_total += source_pixels[current_offset + 2] * current_alpha
                alpha_total += current_alpha

            x = current_index % width
            y = current_index // width
            if x > 0:
                neighbor_index = current_index - 1
                neighbor_offset = neighbor_index * 4
                if not visited[neighbor_index] and not barrier_mask[neighbor_index] and source_pixels[neighbor_offset + 3] > solid_threshold:
                    visited[neighbor_index] = True
                    stack.append(neighbor_index)
            if x + 1 < width:
                neighbor_index = current_index + 1
                neighbor_offset = neighbor_index * 4
                if not visited[neighbor_index] and not barrier_mask[neighbor_index] and source_pixels[neighbor_offset + 3] > solid_threshold:
                    visited[neighbor_index] = True
                    stack.append(neighbor_index)
            if y > 0:
                neighbor_index = current_index - width
                neighbor_offset = neighbor_index * 4
                if not visited[neighbor_index] and not barrier_mask[neighbor_index] and source_pixels[neighbor_offset + 3] > solid_threshold:
                    visited[neighbor_index] = True
                    stack.append(neighbor_index)
            if y + 1 < height:
                neighbor_index = current_index + width
                neighbor_offset = neighbor_index * 4
                if not visited[neighbor_index] and not barrier_mask[neighbor_index] and source_pixels[neighbor_offset + 3] > solid_threshold:
                    visited[neighbor_index] = True
                    stack.append(neighbor_index)

        if alpha_total <= 0.0:
            continue

        fill_red = red_total / alpha_total
        fill_green = green_total / alpha_total
        fill_blue = blue_total / alpha_total
        fill_red, fill_green, fill_blue = stylize_flat_fill_color(fill_red, fill_green, fill_blue)
        for region_index in region_pixels:
            region_offset = region_index * 4
            output_pixels[region_offset] = fill_red
            output_pixels[region_offset + 1] = fill_green
            output_pixels[region_offset + 2] = fill_blue
            output_pixels[region_offset + 3] = source_pixels[region_offset + 3]

    return output_pixels


def generate_flat_topdown_from_source(
    source_path: str,
    fill_lineart_path: str,
    outline_lineart_path: str,
    output_path: str,
):
    if not os.path.exists(source_path):
        return

    source_image = bpy.data.images.load(source_path, check_existing=False)
    fill_lineart_image = bpy.data.images.load(fill_lineart_path, check_existing=False) if os.path.exists(fill_lineart_path) else None
    outline_lineart_image = bpy.data.images.load(outline_lineart_path, check_existing=False) if os.path.exists(outline_lineart_path) else None
    try:
        width, height = source_image.size
        if width <= 0 or height <= 0:
            return

        source_pixels = list(source_image.pixels)
        fill_lineart_pixels = list(fill_lineart_image.pixels) if fill_lineart_image is not None else None
        outline_lineart_pixels = list(outline_lineart_image.pixels) if outline_lineart_image is not None else None
        output_pixels = build_flat_region_fill_colors(width, height, source_pixels, fill_lineart_pixels)

        if outline_lineart_pixels is not None:
            for pixel_index in range(0, len(source_pixels), 4):
                line_alpha = outline_lineart_pixels[pixel_index + 3]
                if line_alpha <= FLAT_EDGE_ALPHA_THRESHOLD:
                    continue

                line_strength = clamp01_channel((line_alpha - FLAT_EDGE_ALPHA_THRESHOLD) / (1.0 - FLAT_EDGE_ALPHA_THRESHOLD))
                output_pixels[pixel_index] *= (1.0 - line_strength)
                output_pixels[pixel_index + 1] *= (1.0 - line_strength)
                output_pixels[pixel_index + 2] *= (1.0 - line_strength)
                output_pixels[pixel_index + 3] = max(output_pixels[pixel_index + 3], line_alpha)

        flat_image = bpy.data.images.new(
            name=f"FoxWatchFlat:{os.path.basename(output_path)}",
            width=width,
            height=height,
            alpha=True,
        )
        try:
            flat_image.pixels.foreach_set(output_pixels)
            previous_view_state = set_neutral_view_transform(bpy.context.scene)
            image_settings = bpy.context.scene.render.image_settings
            previous_file_format = getattr(image_settings, "file_format", None)
            previous_color_mode = getattr(image_settings, "color_mode", None)
            previous_quality = getattr(image_settings, "quality", None)
            previous_webp_lossless = getattr(image_settings, "webp_lossless", None)
            set_image_output_format(image_settings, output_path)
            try:
                flat_image.save_render(output_path, scene=bpy.context.scene)
            finally:
                restore_view_transform(bpy.context.scene, previous_view_state)
                if previous_file_format is not None:
                    image_settings.file_format = previous_file_format
                if previous_color_mode is not None:
                    image_settings.color_mode = previous_color_mode
                if previous_quality is not None:
                    image_settings.quality = previous_quality
                if previous_webp_lossless is not None and hasattr(image_settings, "webp_lossless"):
                    image_settings.webp_lossless = previous_webp_lossless
        finally:
            bpy.data.images.remove(flat_image)
    finally:
        bpy.data.images.remove(source_image)
        if fill_lineart_image is not None:
            bpy.data.images.remove(fill_lineart_image)
        if outline_lineart_image is not None:
            bpy.data.images.remove(outline_lineart_image)


def uses_rope_silhouette(document, collection):
    # Dig sites have freestanding rope spans. Built structures can also have
    # rope bindings on mixed-material meshes, e.g. the ruined bunker base.
    if document["structure"].get("categoryId") != "bunker" or not document["render"].get("clipFloor"):
        return False
    return any(
        len(obj.material_slots) == 1 and obj.active_material is not None
        and normalize_material_name(obj.active_material.name) == "RepeatingRope"
        for obj in collection.all_objects if obj.type == "MESH" and not obj.hide_render
    )


def rope_edge_strength(alpha, width):
    # The isometric spans cross most columns. Median vertical coverage
    # ignores the much taller posts and includes antialiased edge pixels.
    spans = []
    for x in range(width):
        coverage = 0.0
        for a in alpha[x::width]:
            if a:
                coverage += a
            elif coverage:
                spans.append(coverage)
                coverage = 0.0
        if coverage:
            spans.append(coverage)
    if not spans:
        return 0.0

    # Fade out the soft edge between 2 and 3 pixels at 256px master size.
    thickness = statistics.median(spans) * 256 / width
    return 0.75 * clamp01(3.0 - thickness)


def rope_icon_pixels(pixels, width, height):
    output = [1.0] * len(pixels)
    alpha = pixels[3::4]
    strength = rope_edge_strength(alpha, width)
    if not strength:
        output[3::4] = alpha
        return output
    for i in range(width * height):
        x = i % width
        adjacent = max(alpha[i - 1] if x else 0, alpha[i + 1] if x + 1 < width else 0,
                       alpha[i - width] if i >= width else 0, alpha[i + width] if i + width < len(alpha) else 0)
        output[4 * i + 3] = max(alpha[i], adjacent * strength)
    return output


def pencil_icon_pixels(pixels, width, height):
    output_pixels = [0.0] * len(pixels)
    visible_source_pixels = 0
    visible_output_pixels = 0
    for index in range(width * height):
        pixel_index = index * 4
        red = pixels[pixel_index]
        green = pixels[pixel_index + 1]
        blue = pixels[pixel_index + 2]
        alpha = pixels[pixel_index + 3]
        if alpha <= 0.001:
            continue

        visible_source_pixels += 1

        luminance = (0.2126 * red) + (0.7152 * green) + (0.0722 * blue)
        line_cut = clamp01((0.82 - luminance) / 0.6)
        output_alpha = clamp01(alpha * (1.0 - line_cut))
        if output_alpha <= 0.01:
            continue

        visible_output_pixels += 1

        output_pixels[pixel_index] = 1.0
        output_pixels[pixel_index + 1] = 1.0
        output_pixels[pixel_index + 2] = 1.0
        output_pixels[pixel_index + 3] = output_alpha

    result_is_readable = (
        visible_source_pixels > 0
        and (visible_output_pixels / visible_source_pixels) >= PENCIL_FALLBACK_MIN_VISIBLE_SOURCE_RATIO
    )
    if visible_source_pixels > 0 and not result_is_readable:
        for index in range(width * height):
            pixel_index = index * 4
            alpha = pixels[pixel_index + 3]
            if alpha <= 0.001:
                continue

            output_pixels[pixel_index] = 1.0
            output_pixels[pixel_index + 1] = 1.0
            output_pixels[pixel_index + 2] = 1.0
            output_pixels[pixel_index + 3] = alpha
    return output_pixels, result_is_readable


def generate_default_icon(icon_path: str, fallback_path: str, *, silhouette=False) -> bool:
    if not os.path.exists(icon_path):
        return False

    if os.path.exists(fallback_path):
        os.remove(fallback_path)

    image = bpy.data.images.load(icon_path, check_existing=False)
    try:
        width, height = image.size
        if width <= 0 or height <= 0:
            return False

        pixels = list(image.pixels)
        if silhouette:
            output_pixels = rope_icon_pixels(pixels, width, height)
            result_is_readable = any(output_pixels[3::4])
        else:
            output_pixels, result_is_readable = pencil_icon_pixels(pixels, width, height)

        fallback_image = bpy.data.images.new(
            name=f"FoxWatchPencilFallback:{os.path.basename(fallback_path)}",
            width=width,
            height=height,
            alpha=True,
        )
        try:
            fallback_image.pixels.foreach_set(output_pixels)
            previous_view_state = set_neutral_view_transform(bpy.context.scene)
            image_settings = bpy.context.scene.render.image_settings
            previous_file_format = getattr(image_settings, "file_format", None)
            previous_color_mode = getattr(image_settings, "color_mode", None)
            previous_quality = getattr(image_settings, "quality", None)
            previous_webp_lossless = getattr(image_settings, "webp_lossless", None)
            set_image_output_format(image_settings, fallback_path)
            try:
                fallback_image.save_render(fallback_path, scene=bpy.context.scene)
            finally:
                restore_view_transform(bpy.context.scene, previous_view_state)
                if previous_file_format is not None:
                    image_settings.file_format = previous_file_format
                if previous_color_mode is not None:
                    image_settings.color_mode = previous_color_mode
                if previous_quality is not None:
                    image_settings.quality = previous_quality
                if previous_webp_lossless is not None and hasattr(image_settings, "webp_lossless"):
                    image_settings.webp_lossless = previous_webp_lossless
        finally:
            bpy.data.images.remove(fallback_image)

        return result_is_readable
    finally:
        bpy.data.images.remove(image)


def autocenter_ortho_camera_from_render(camera_object, output_path: str, resolution_x: int, resolution_y: int, tolerance_px: float = 1.5):
    scene = bpy.context.scene
    probe_width = min(128, resolution_x)
    probe_height = max(1, round(probe_width * float(resolution_y) / max(float(resolution_x), 1.0)))
    probe_file = tempfile.NamedTemporaryFile(suffix=".center-probe.png", delete=False)
    probe_path = probe_file.name
    probe_file.close()
    try:
        scene.render.resolution_x = probe_width
        scene.render.resolution_y = probe_height
        scene.render.filepath = probe_path
        bpy.ops.render.render(write_still=True)
        margins = alpha_margins_from_image_path(probe_path)
        if margins is not None:
            delta_x = margins["left"] - margins["right"]
            delta_y = margins["top"] - margins["bottom"]
            scaled_tolerance = tolerance_px * (float(probe_width) / max(float(resolution_x), 1.0))
            if abs(delta_x) > scaled_tolerance or abs(delta_y) > scaled_tolerance:
                aspect_ratio = max(float(probe_width) / max(float(probe_height), 1.0), 0.01)
                view_height = float(camera_object.data.ortho_scale)
                view_width = view_height * aspect_ratio
                shift_local_x = (delta_x * 0.5) * (view_width / float(probe_width))
                shift_local_y = (delta_y * 0.5) * (view_height / float(probe_height))
                world_offset = camera_object.matrix_world.to_quaternion() @ Vector((shift_local_x, shift_local_y, 0.0))
                camera_object.location += world_offset
    finally:
        if os.path.exists(probe_path):
            os.remove(probe_path)

    scene.render.resolution_x = resolution_x
    scene.render.resolution_y = resolution_y
    scene.render.filepath = output_path
    bpy.ops.render.render(write_still=True)
    return alpha_margins_from_image_path(output_path)


def normalize_allowed_id(value):
    return str(value or "").strip().lower()


def normalize_scene_entry(value):
    return str(value or "").replace("\\", "/").strip().lower()


def should_render(entry, allowed_ids, allowed_scene_entries):
    if allowed_scene_entries and normalize_scene_entry(entry.get("outputPath")) not in allowed_scene_entries:
        return False

    if allowed_ids:
        entry_ids = [entry.get("structureId"), *(entry.get("allowedStructureIds") or [])]
        if not any(normalize_allowed_id(value) in allowed_ids for value in entry_ids):
            return False

    return True


def normalize_asset_type_name(raw_asset_type: str | None) -> str:
    normalized_asset_type = str(raw_asset_type or "").strip().lower()
    if normalized_asset_type in {"item", "items"}:
        return "items"
    if normalized_asset_type in {"vehicle", "vehicles"}:
        return "vehicles"
    return "structures"


def structure_output_directory(base_output_dir: str, asset_type: str, structure_id: str) -> str:
    return os.path.join(base_output_dir, normalize_asset_type_name(asset_type), structure_id)


def ensure_structure_output_directory(base_output_dir: str, asset_type: str, structure_id: str) -> str:
    output_directory = structure_output_directory(base_output_dir, asset_type, structure_id)
    ensure_directory(output_directory)
    return output_directory


def render_file_stem_name(base_name: str, mode: str, scene_variant: str | None, scene_variant_document: dict | None = None) -> str:
    place_variant_after_mode = bool((scene_variant_document or {}).get("placeVariantAfterMode"))
    if not place_variant_after_mode:
        stem_name = base_name if not scene_variant else f"{base_name}.{scene_variant}"
        if mode == "topdown":
            return f"{stem_name}.texture"
        if mode == "flat":
            return f"{stem_name}.texture.flat"
        if mode == "preview":
            return f"{stem_name}.preview"
        if mode == "icon":
            return f"{stem_name}.icon.default"
        raise ValueError(f"Unsupported render mode '{mode}'")

    if mode == "topdown":
        stem_name = f"{base_name}.texture"
    elif mode == "flat":
        stem_name = f"{base_name}.texture.flat"
    elif mode == "preview":
        stem_name = f"{base_name}.preview"
    elif mode == "icon":
        stem_name = f"{base_name}.icon.default"
    else:
        raise ValueError(f"Unsupported render mode '{mode}'")

    if scene_variant:
        return f"{stem_name}.{scene_variant}"

    return stem_name


def render_file_extension(mode: str) -> str:
    if mode in {"preview", "icon"}:
        return ".png"
    return ".webp"


def resolve_render_output_path(base_output_dir: str, asset_type: str, structure_id: str, raw_output_key: str, scene_document: dict, mode: str, scene_variant: str | None) -> str:
    scene_variant_document = resolve_scene_variant_document(scene_document, scene_variant)
    normalized_output_key = str(raw_output_key or "").replace("\\", "/").strip("/")
    typed_output_directory = os.path.join(base_output_dir, normalize_asset_type_name(asset_type))
    asset_root_directory = os.path.normpath(os.path.join(base_output_dir, os.pardir))
    extension = render_file_extension(mode)
    stem = lambda base_name: f"{render_file_stem_name(base_name, mode, scene_variant, scene_variant_document)}{extension}"

    if structure_id == "mods":
        base_name = os.path.basename(normalized_output_key)
        output_directory = os.path.join(asset_root_directory, "shared", "modifications", base_name)
        return os.path.join(output_directory, stem(base_name))

    if structure_id == "packaged-pallets":
        base_name = os.path.basename(normalized_output_key)
        output_directory = os.path.join(asset_root_directory, "shared", "packaging", base_name)
        return os.path.join(output_directory, stem(base_name))

    if normalized_output_key.startswith("components/"):
        base_name = os.path.basename(normalized_output_key)
        output_directory = os.path.join(typed_output_directory, structure_id, "components", base_name)
        return os.path.join(output_directory, stem(base_name))

    if normalized_output_key.startswith("modifications/"):
        modification_parts = [part for part in normalized_output_key.split("/") if part]
        # modifications/<id>/components/<layerId>
        if len(modification_parts) >= 4 and modification_parts[2] == "components":
            modification_id = modification_parts[1]
            component_id = modification_parts[3]
            output_directory = os.path.join(
                typed_output_directory,
                structure_id,
                "modifications",
                modification_id,
                "components",
                component_id,
            )
            return os.path.join(output_directory, stem(component_id))

        base_name = os.path.basename(normalized_output_key)
        output_directory = os.path.join(typed_output_directory, structure_id, "modifications", base_name)
        return os.path.join(output_directory, stem(base_name))

    base_name = os.path.basename(normalized_output_key) or structure_id
    output_directory = os.path.join(typed_output_directory, structure_id)
    return os.path.join(output_directory, stem(base_name))


def preview_variants_for_mode(scene_document, mode):
    if mode != "preview":
        return [None]

    return [resolve_preview_direction(scene_document)]


def render_file_output_key(scene_document: dict, mode: str, preview_variant: str | None, scene_variant: str | None) -> str:
    if mode == "preview":
        return render_output_key(scene_document['render']['outputKey'], mode, None, scene_variant)

    return render_output_key(scene_document['render']['outputKey'], mode, preview_variant, scene_variant)


def should_generate_default_icon(scene_document: dict) -> bool:
    return bool((scene_document.get("render") or {}).get("generateDefaultIcon"))


def resolve_default_icon_output_path(preview_output_path: str) -> str:
    if preview_output_path.lower().endswith(".preview.png"):
        return preview_output_path[:-len(".preview.png")] + ".icon.default.png"

    return preview_output_path.replace(".preview", ".icon.default")


def allowed_modes_for_scene(scene_document: dict, requested_modes: list[str]) -> list[str]:
    configured_modes = scene_document.get("render", {}).get("modes") or []
    if not configured_modes:
        return requested_modes

    configured_mode_set = {str(mode).strip().lower() for mode in configured_modes if str(mode).strip()}
    return [mode for mode in requested_modes if mode in configured_mode_set]


def concrete_connector_preview(document, index_directory):
    def nodes(roots):
        for node in roots:
            yield node
            yield from nodes(node.get("children", []))

    def span(parts, prefix):
        return math.dist(*(parts[prefix + end]["unrealLocationCentimeters"]
                           for end in ("FrontSocket", "BackSocket")))

    preview = deepcopy(document)
    parts = {node["name"]: node for node in nodes(preview["scene"]["roots"])}
    # The generic spline export uses the blueprint's unplaced target as a
    # local vector. Both side roots already point along the straight span.
    for side in ("Right", "Left"):
        key = "TrenchConnectorCommonT3:DirtSpline" + side
        root, target = parts[key], parts[key + "Target"]
        length = math.dist(root["unrealLocationCentimeters"], target["unrealLocationCentimeters"])
        for child in root["children"]:
            # Center the wall and keep the trim at its authored distances.
            offset = (length / 2 if child["name"] == "TrenchT3ShortSpline01"
                      else math.hypot(*child["unrealLocationCentimeters"]))
            child["unrealLocationCentimeters"] = [offset, 0, 0]
            child["unrealRotationDegrees"] = [0, 0, 0]

    # The quad cover is a procedural placeholder. Use the same concrete
    # floor as the spatial connector, scaled by the native socket spans.
    trench_path = os.path.join(index_directory, "trencht3", "scene.json")
    if os.path.isfile(trench_path):
        trench = load_json(trench_path)
        donor = {node["name"]: node for node in nodes(trench["scene"]["roots"])}
        floor = parts["FloorQuadrilateralCover"]
        mesh_id = donor["Floor"]["meshId"]
        floor["meshId"] = mesh_id
        floor["scale"][0] = span(parts, "TrenchConnectorCommon:") / span(donor, "TrenchCommon:")
        slab = next(mesh for mesh in trench["assets"]["meshes"] if mesh["id"] == mesh_id)
        preview["assets"]["meshes"].append(slab)
    else:
        print("Missing trencht3 scene for connector preview floor, retaining the native cover")
    return preview


def render_documents(document, index_directory, modes):
    if (document["render"]["outputKey"] != "trenchconnectort3"
            or "preview" not in allowed_modes_for_scene(document, modes)):
        yield document, modes
        return
    other_modes = [mode for mode in modes if mode != "preview"]
    if other_modes:
        yield document, other_modes
    yield concrete_connector_preview(document, index_directory), ["preview"]


def render_cache_group(entry):
    structure_id = normalize_allowed_id(entry.get("structureId"))
    if structure_id in {"mods", "packaged-pallets"}:
        return f"{structure_id}:{normalize_scene_entry(entry.get('outputPath'))}"
    return structure_id or normalize_scene_entry(entry.get("outputPath"))


def planned_cache_outputs(args, entry, document, modes):
    paths, images = [], []
    structure_id = entry["structureId"]
    asset_type = normalize_asset_type_name(document.get("structure", {}).get("assetType"))
    allowed_variants = {variant.lower() for variant in args.scene_variant}
    for variant in scene_variant_ids(document, allowed_variants):
        for mode in allowed_modes_for_scene(document, modes):
            output_path = resolve_render_output_path(args.output_dir, asset_type, structure_id,
                                                     document["render"]["outputKey"], document, mode, variant)
            paths.append(output_path)
            if not rail_render_part(document) and has_contact_shadow(document, mode):
                paths.append(shadow_output_path(output_path))
            images.append({"path": os.path.abspath(output_path), "structureId": structure_id,
                           "sceneEntry": entry["outputPath"], "sceneVariant": variant, "renderMode": mode,
                           "fingerprint": hashlib.sha256(json.dumps({
                               "scene": document, "sceneVariant": variant, "renderMode": mode,
                               "previewVariant": resolve_preview_direction(document) if mode == "preview" else None,
                           }, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()})
            if mode == "preview" and variant is None and should_generate_default_icon(document):
                paths.append(resolve_default_icon_output_path(output_path))
            if mode in {"topdown", "flat"}:
                output_key = render_file_output_key(document, mode, None, variant)
                paths.extend(render_sidecar_paths(output_path, structure_id, output_key, args.render_data_root))
    return list(dict.fromkeys(paths)), images


def prepare_render_cache(args, index_document, selected_entries, modes, search_roots):
    # Partial groups can depend on unrendered sibling wall sidecars. Render those
    # normally; only complete groups may reuse their postprocessed output set.
    if not args.render_cache_dir or args.debug_bounds or args.limit > 0:
        return None, {}
    cache = RenderCache(args.render_cache_dir, {
        "blender": bpy.app.version_string, "buildHash": bpy.app.build_hash.decode(),
        "modes": modes, "sceneVariants": sorted(args.scene_variant),
        "pixelsPerMeter": args.pixels_per_meter, "previewSize": args.preview_size, "iconSize": args.icon_size,
    }, SCRIPT_DIR, bpy.data.filepath,
        lambda source: resolve_asset_path(source, search_roots),
        lambda name: find_material_sidecar(name, search_roots),
        lambda reference: resolve_exported_texture_path(reference, search_roots))
    all_groups, selected_groups = {}, {}
    for entry in index_document.get("scenes", []):
        all_groups.setdefault(render_cache_group(entry), []).append(entry["outputPath"])
    for entry in selected_entries:
        selected_groups.setdefault(render_cache_group(entry), []).append(entry)
    plans = {}
    for group, entries in selected_groups.items():
        if {entry["outputPath"] for entry in entries} != set(all_groups[group]):
            continue
        try:
            scenes, paths, images = [], [], []
            for entry in entries:
                document = load_json(os.path.join(os.path.dirname(args.index), entry["outputPath"]))
                for view, view_modes in render_documents(document, os.path.dirname(args.index), modes):
                    scenes.append((entry["outputPath"], view))
                    output_paths, output_images = planned_cache_outputs(args, entry, view, view_modes)
                    paths.extend(output_paths)
                    images.extend(output_images)
            if not paths:
                continue
            fingerprint = cache.fingerprint(scenes, paths)
            plans[group] = {"fingerprint": fingerprint, "paths": paths, "images": images,
                            "entries": {entry["outputPath"] for entry in entries},
                            "reused": not args.force_render and cache.lookup(group, fingerprint, paths)}
        except (OSError, ValueError, TypeError, KeyError) as error:
            print(f"Render cache unavailable for {group}; rendering normally: {error}")
    return cache, plans


def main():
    batch_started_at = time.perf_counter()
    args = parse_args()
    args.index = os.path.abspath(args.index)
    args.output_dir = os.path.abspath(args.output_dir)
    if args.public_root:
        args.public_root = os.path.abspath(args.public_root)
    if args.foxwatch_output_root:
        args.foxwatch_output_root = os.path.abspath(args.foxwatch_output_root)
    if args.render_data_root:
        args.render_data_root = os.path.abspath(args.render_data_root)
    if args.recycle_request:
        args.recycle_request = os.path.abspath(args.recycle_request)
    # Blender writes volatile Date and RenderTime PNG metadata even when visual
    # stamping is disabled. Removing only those metadata fields keeps pixels
    # unchanged and makes equivalent worker schedules byte deterministic.
    bpy.context.scene.render.use_stamp_date = False
    bpy.context.scene.render.use_stamp_render_time = False
    remove_default_startup_scene_objects()
    index_document = load_json(args.index)
    index_directory = os.path.dirname(args.index)
    search_roots = normalize_search_roots(args.public_root, args.foxwatch_output_root)
    ensure_directory(args.output_dir)
    if args.purge_existing:
        remove_collections_with_prefix("FoxWatch:")

    modes = args.mode or ["topdown", "preview"]
    rendered = 0
    reused = 0
    pending_component_wall_miters = []
    result_outputs = [] if args.result_journal else None
    completed_scene_entries = []
    slow_roles = []
    dependency_group_timings = []
    peak_memory = {"rss": 0, "private": 0}
    recycle_requested = False
    allowed_ids = {normalize_allowed_id(value) for value in args.only}
    allowed_scene_entries = {normalize_scene_entry(value) for value in args.scene_entry}
    selected_entries = [
        entry for entry in index_document.get("scenes", [])
        if should_render(entry, allowed_ids, allowed_scene_entries)
    ]
    selected_scene_entry_names = [entry.get("outputPath") for entry in selected_entries]
    render_cache, cache_plans = prepare_render_cache(args, index_document, selected_entries, modes, search_roots)
    dependency_group_started_at = time.perf_counter()
    for entry_index, entry in enumerate(selected_entries):
        structure_id = entry["structureId"]
        cache_plan = cache_plans.get(render_cache_group(entry))
        if cache_plan and cache_plan["reused"]:
            rendered += 1
            reused += 1
            completed_scene_entries.append(entry["outputPath"])
            if result_outputs is not None:
                result_outputs.extend({**item, "status": "reused"}
                                      for item in cache_plan["images"] if item["sceneEntry"] == entry["outputPath"])
            print("FOXWATCH_BLENDER_PROGRESS " + json.dumps({
                "completed": len(completed_scene_entries), "total": len(selected_entries),
                "sceneEntry": entry["outputPath"], "structureId": structure_id,
            }, separators=(",", ":")), flush=True)
            dependency_group_started_at = time.perf_counter()
            continue

        scene_path = os.path.join(index_directory, entry["outputPath"])
        scene_document = load_json(scene_path)
        asset_type = normalize_asset_type_name(scene_document.get("structure", {}).get("assetType"))
        output_directory = ensure_structure_output_directory(args.output_dir, asset_type, structure_id)
        allowed_scene_variants = {variant_id.lower() for variant_id in args.scene_variant}
        rendered_scene_variant = False
        documents = render_documents(scene_document, index_directory, modes)
        variants = scene_variant_ids(scene_document, allowed_scene_variants)
        for (scene_document, view_modes), scene_variant in product(documents, variants):
            rendered_scene_variant = True
            collection = import_render_scene(
                scene_document,
                search_roots,
                replace_existing=True,
                scene_variant=scene_variant,
                clip_bounds_mode="shader",
            )
            collection_bounds = collection_world_bounds(collection)
            rail_part = rail_render_part(scene_document)
            rail_anchor = None
            if rail_part:
                rail_anchor = collection_root_anchor_point(collection)
                isolate_rail_render_part(structure_id, collection, rail_part, collection_bounds[0].z)
                collection_bounds = collection_world_bounds(collection)
            if args.debug_bounds:
                create_bounds_debug_box(collection, collection_bounds[0], collection_bounds[1])

            for mode in allowed_modes_for_scene(scene_document, view_modes):
                preview_variants = preview_variants_for_mode(scene_document, mode)
                for preview_variant in preview_variants:
                    role_started_at = time.perf_counter()
                    render_state = apply_render_mode(
                        scene_document,
                        collection,
                        mode,
                        preview_variant=preview_variant,
                        scene_variant=scene_variant,
                        pixels_per_meter=args.pixels_per_meter,
                        preview_size=args.preview_size,
                        icon_size=args.icon_size,
                        bounds=collection_bounds,
                    )
                    render_state["renderDataRoot"] = args.render_data_root
                    output_key = render_file_output_key(scene_document, mode, preview_variant, scene_variant)
                    output_path = resolve_render_output_path(
                        args.output_dir,
                        asset_type,
                        structure_id,
                        scene_document['render']['outputKey'],
                        scene_document,
                        mode,
                        scene_variant,
                    )
                    ensure_directory(os.path.dirname(output_path))
                    bpy.context.scene.render.filepath = output_path
                    readability_state = configure_readability(collection) if uses_readability_profile(scene_document, mode) else None
                    render_margins = None
                    if mode == "flat":
                        source_file = tempfile.NamedTemporaryFile(suffix=".flat-source.webp", delete=False)
                        source_path = source_file.name
                        source_file.close()
                        fill_lineart_file = tempfile.NamedTemporaryFile(suffix=".flat-fill-lines.webp", delete=False)
                        fill_lineart_path = fill_lineart_file.name
                        fill_lineart_file.close()
                        outline_lineart_file = tempfile.NamedTemporaryFile(suffix=".flat-outline-lines.webp", delete=False)
                        outline_lineart_path = outline_lineart_file.name
                        outline_lineart_file.close()
                        try:
                            bpy.context.scene.render.filepath = source_path
                            bpy.ops.render.render(write_still=True)
                            render_flat_lineart_source(fill_lineart_path, FLAT_REGION_LINE_THICKNESS)
                            render_flat_lineart_source(outline_lineart_path, FLAT_FINAL_LINE_THICKNESS)
                            generate_flat_topdown_from_source(source_path, fill_lineart_path, outline_lineart_path, output_path)
                        finally:
                            if os.path.exists(source_path):
                                os.remove(source_path)
                            if os.path.exists(fill_lineart_path):
                                os.remove(fill_lineart_path)
                            if os.path.exists(outline_lineart_path):
                                os.remove(outline_lineart_path)
                    elif mode == "preview" and bpy.context.scene.camera is not None:
                        render_margins = autocenter_ortho_camera_from_render(
                            bpy.context.scene.camera,
                            output_path,
                            render_state["resolution"][0],
                            render_state["resolution"][1],
                        )
                    else:
                        lossless_floor = is_foundation_floor_render(structure_id, output_key, mode) or is_bunker_floor_render(structure_id, output_key, mode)
                        if lossless_floor:
                            set_webp_lossless(bpy.context.scene.render.image_settings)
                        try:
                            bpy.ops.render.render(write_still=True)
                        finally:
                            if lossless_floor:
                                set_webp_lossy(bpy.context.scene.render.image_settings)
                    if readability_state is not None:
                        try:
                            if not rail_part and has_contact_shadow(scene_document, mode):
                                render_contact_shadow(scene_document, collection, collection_bounds, output_path,
                                    render_state, args.pixels_per_meter, host_floor_bounds(scene_document, scene_path, search_roots))
                        finally:
                            restore_materials(readability_state)
                    apply_readability_grade(
                        output_path,
                        trench_readability_profile(structure_id, output_key, render_state["mode"]),
                        lossless_webp=is_bunker_floor_render(structure_id, output_key, mode),
                    )
                    apply_repeat_axis_edge_wrap(
                        output_path,
                        (scene_document.get("render") or {}).get("repeatAxis"),
                        render_state["mode"],
                        (scene_document.get("render") or {}).get("repeatRegion"),
                    )
                    apply_calibration_background(
                        output_path,
                        (scene_document.get("render") or {}).get("calibrationBackgroundColor"),
                        render_state["mode"],
                    )
                    if mode == "preview" and scene_variant is None and should_generate_default_icon(scene_document):
                        default_path = resolve_default_icon_output_path(output_path)
                        if uses_rope_silhouette(scene_document, collection):
                            generate_default_icon(output_path, default_path, silhouette=True)
                        else:
                            with tempfile.TemporaryDirectory() as temp:
                                source_path = os.path.join(temp, "lineart.png")
                                render_fallback_source(source_path)
                                if not generate_default_icon(source_path, default_path):
                                    print(f"Pencil fallback for {structure_id} was too sparse; using its alpha silhouette")
                    if mode in {"topdown", "flat"}:
                        anchor_projection = (
                            project_world_point_to_render(
                                bpy.context.scene.camera,
                                rail_anchor if rail_anchor is not None else collection_root_anchor_point(collection),
                                render_state["resolution"][0],
                                render_state["resolution"][1],
                            )
                            if bpy.context.scene.camera is not None
                            else (render_state.get("anchor") or {})
                        )
                        write_render_sidecar(
                            output_path,
                            structure_id,
                            output_key,
                            render_state,
                            args.pixels_per_meter,
                            anchor_projection,
                        )
                    if mode == "topdown" and (scene_document.get("render") or {}).get("nativeSplineSurface"):
                        publish_road_surface(collection, output_path,
                            render_sidecar_paths(output_path, structure_id, output_key, args.render_data_root))
                    pending_component_wall_miters.append((
                        output_path,
                        structure_id,
                        output_key,
                        render_state["mode"],
                    ))
                    if result_outputs is not None:
                        result_outputs.append({
                            "path": os.path.abspath(output_path),
                            "structureId": structure_id,
                            "sceneEntry": entry.get("outputPath"),
                            "sceneVariant": scene_variant,
                            "renderMode": render_state["mode"],
                            "fingerprint": hashlib.sha256(
                                json.dumps({
                                    "scene": scene_document,
                                    "sceneVariant": scene_variant,
                                    "renderMode": render_state["mode"],
                                    "previewVariant": preview_variant,
                                }, sort_keys=True, separators=(",", ":")).encode("utf-8")
                            ).hexdigest(),
                        })
                    role_elapsed_seconds = time.perf_counter() - role_started_at
                    if role_elapsed_seconds >= SLOW_RENDER_ROLE_SECONDS:
                        slow_roles.append({
                            "structureId": structure_id,
                            "sceneEntry": entry.get("outputPath"),
                            "sceneVariant": scene_variant,
                            "renderMode": render_state["mode"],
                            "outputKey": output_key,
                            "elapsedMs": round(role_elapsed_seconds * 1000.0),
                        })
                    if args.verbose:
                        print(
                            f"Rendered {structure_id}"
                            f"{f' [{scene_variant}]' if scene_variant else ''}"
                            f" ({render_state['mode']}{f':{preview_variant}' if preview_variant else ''}, {render_state['resolution'][0]}x{render_state['resolution'][1]}, {render_state['camera']}, "
                            f"center=({render_state['boundsCenterProjection']['pixelX']:.2f},{render_state['boundsCenterProjection']['pixelY']:.2f}), "
                            f"bounds L={render_state['boundsMargins']['left']:.2f} R={render_state['boundsMargins']['right']:.2f} "
                            f"T={render_state['boundsMargins']['top']:.2f} B={render_state['boundsMargins']['bottom']:.2f}"
                            + (
                                f", alpha L={render_margins['left']:.2f} R={render_margins['right']:.2f} "
                                f"T={render_margins['top']:.2f} B={render_margins['bottom']:.2f}"
                                if render_margins else ''
                            )
                            + ")"
                        )
            remove_collection(collection.name)

        if not rendered_scene_variant:
            continue

        rendered += 1
        completed_scene_entries.append(entry.get("outputPath"))
        print(
            "FOXWATCH_BLENDER_PROGRESS " + json.dumps({
                "completed": len(completed_scene_entries),
                "total": len(selected_entries),
                "sceneEntry": entry.get("outputPath"),
                "structureId": structure_id,
            }, separators=(",", ":")),
            flush=True,
        )
        next_entry = selected_entries[entry_index + 1] if entry_index + 1 < len(selected_entries) else None
        current_dependency_group = normalize_allowed_id(entry.get("structureId")) or normalize_scene_entry(entry.get("outputPath"))
        next_dependency_group = (
            normalize_allowed_id(next_entry.get("structureId")) or normalize_scene_entry(next_entry.get("outputPath"))
            if next_entry is not None
            else None
        )
        if next_dependency_group != current_dependency_group:
            dependency_group_timings.append({
                "dependencyGroup": current_dependency_group,
                "elapsedMs": round((time.perf_counter() - dependency_group_started_at) * 1000.0),
            })
            dependency_group_started_at = time.perf_counter()
            memory = process_memory_bytes()
            peak_memory["rss"] = max(peak_memory["rss"], memory.get("rss", 0))
            peak_memory["private"] = max(peak_memory["private"], memory.get("private", 0))
            if next_entry is not None and (
                memory.get("rss", 0) >= BLENDER_RECYCLE_RSS_BYTES
                or memory.get("private", 0) >= BLENDER_RECYCLE_PRIVATE_BYTES
                or (args.recycle_request and os.path.exists(args.recycle_request))
            ):
                recycle_requested = True
                break
        if args.limit > 0 and rendered >= args.limit:
            break

    # Wall cuts rely on the full set of sibling render sidecars. Applying them
    # inline made the result depend on scene iteration order: early components
    # could not yet see their perpendicular wall partners.
    for output_path, structure_id, output_key, mode in pending_component_wall_miters:
        apply_component_wall_miter_mask(output_path, structure_id, output_key, mode)

    completed_entries = set(completed_scene_entries)
    for group, plan in cache_plans.items():
        if not plan["reused"] and plan["entries"] <= completed_entries:
            try:
                render_cache.store(group, plan["fingerprint"], plan["paths"])
            except OSError as error:
                print(f"Could not record render cache for {group}: {error}")

    if result_outputs is not None:
        for result in result_outputs:
            output_path = result["path"]
            width, height = image_dimensions(output_path)
            margins = alpha_margins_from_image_path(output_path)
            result.update({
                "width": width,
                "height": height,
                "visible": margins is not None,
                "contentHash": file_sha256(output_path),
                "status": result.get("status", "written"),
            })

        write_result_journal(args.result_journal, result_outputs, rendered - reused)

    remaining_scene_entries = selected_scene_entry_names[len(completed_scene_entries):]
    write_metrics_journal(
        args.metrics_journal,
        "recycle" if recycle_requested else "complete",
        completed_scene_entries,
        remaining_scene_entries,
        rendered - reused,
        time.perf_counter() - batch_started_at,
        peak_memory,
        slow_roles,
        dependency_group_timings,
    )

    print(f"render_render_scenes: rendered {rendered - reused} structure(s), reused {reused} from cache, to {args.output_dir}")
    if reused:
        print(f"FoxWatch render cache: reused {reused} scene(s) with verified visual inputs and outputs")


if __name__ == "__main__":
    main()
