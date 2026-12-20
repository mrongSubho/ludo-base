import bpy
import os
import sys


ROOT = sys.argv[sys.argv.index("--root") + 1] if "--root" in sys.argv else os.getcwd()
RAW = os.path.join(ROOT, "raw", "metahuman")
DIST = os.path.join(ROOT, "dist", "metahuman-test")

CHARACTERS = {
    "ada": {"source": "ada.glb", "keep": ("face", "hair", "eyebrow", "eye")},
    "taro": {"source": "taro.glb", "keep": ("face", "hair", "eyebrow", "eye", "beard", "mustache")},
}


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def remove_object(obj):
    if obj and obj.name in bpy.data.objects:
        bpy.data.objects.remove(obj, do_unlink=True)


def mesh_bounds():
    points = []
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        if mesh and len(mesh.vertices):
            for vertex in mesh.vertices:
                world_point = obj.matrix_world @ vertex.co
                points.append(world_point)
        evaluated.to_mesh_clear()
    if not points:
        return None
    return (
        __import__("mathutils").Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points))),
        __import__("mathutils").Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points))),
    )


def delete_low_vertices(obj, floor_z):
    if obj.type != "MESH":
        return
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    bpy.ops.object.mode_set(mode="OBJECT")

    verts = [v for v in obj.data.vertices if (obj.matrix_world @ v.co).z < floor_z]
    if not verts:
        obj.select_set(False)
        return

    for vertex in verts:
        vertex.select = True
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.delete(type="VERT")
    bpy.ops.object.mode_set(mode="OBJECT")
    obj.select_set(False)


def keep_relevant_objects(character):
    keep_terms = CHARACTERS[character]["keep"]
    for obj in list(bpy.context.scene.objects):
        if obj.type != "MESH":
            continue
        name = obj.name.lower()
        if not any(term in name for term in keep_terms):
            remove_object(obj)


def remove_icospheres():
    for obj in list(bpy.context.scene.objects):
        if obj.name.lower().startswith("icosphere"):
            remove_object(obj)


def remove_unused_armatures():
    used_armatures = set()
    for obj in bpy.context.scene.objects:
        if obj.type == "MESH" and obj.parent and obj.parent.type == "ARMATURE":
            used_armatures.add(obj.parent)
        for modifier in obj.modifiers:
            if modifier.type == "ARMATURE" and modifier.object:
                used_armatures.add(modifier.object)

    for obj in list(bpy.context.scene.objects):
        if obj.type == "ARMATURE" and obj not in used_armatures:
            remove_object(obj)


def recalc_normals():
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.normals_make_consistent(inside=False)
        bpy.ops.object.mode_set(mode="OBJECT")
        obj.select_set(False)


def merge_materials():
    # Images can be safely scaled without changing UV layout or material names.
    for image in bpy.data.images:
        if image.size[0] <= 1024 and image.size[1] <= 1024:
            continue
        try:
            image.scale(1024, 1024)
            image.update()
        except RuntimeError:
            pass


def decimate_to_budget(target_triangles):
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        has_shape_keys = bool(obj.data.shape_keys and len(obj.data.shape_keys.key_blocks))
        total = sum(len(p.vertices) for p in obj.data.polygons)
        if total == 0:
            continue
        target = max(0.01, min(1.0, target_triangles / max(total // 3, 1)))
        if target >= 1.0:
            continue
        modifier = obj.modifiers.new("LudoBustDecimate", "DECIMATE")
        modifier.ratio = target
        modifier.use_collapse_triangulate = True
        if has_shape_keys:
            # Applying a decimator destroys the shape-key topology contract.
            # Keep it live and let glTF export evaluate it instead.
            continue
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=modifier.name)


def export_glb(character, pass_name, decimate_ratio=None):
    out_dir = os.path.join(DIST, character)
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, f"{character}-{pass_name}.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_animations=False,
        export_skins=True,
        export_morph=True,
        export_morph_normal=False,
        export_morph_tangent=False,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
    )
    print("EXPORTED", character, pass_name, out_path)


def process_character(character):
    clear_scene()
    source = os.path.join(RAW, CHARACTERS[character]["source"])
    bpy.ops.import_scene.gltf(filepath=source)
    remove_icospheres()
    keep_relevant_objects(character)
    remove_unused_armatures()

    bounds = mesh_bounds()
    if bounds:
        minimum, maximum = bounds
        height = maximum.z - minimum.z
        floor_z = minimum.z + height * 0.28
        for obj in list(bpy.context.scene.objects):
            if obj.type == "MESH":
                delete_low_vertices(obj, floor_z)

    recalc_normals()
    merge_materials()

    intermediate_target = 80000
    decimate_to_budget(intermediate_target)
    export_glb(character, "bust-intermediate")


for character in ("ada", "taro"):
    process_character(character)
