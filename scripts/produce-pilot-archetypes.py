import bpy
import math
import os
import sys


ROOT = sys.argv[sys.argv.index("--root") + 1] if "--root" in sys.argv else os.getcwd()
RAW = os.path.join(ROOT, "raw", "avatars")
DIST = os.path.join(ROOT, "dist", "avatars")

PILOTS = [
    ("pilot-mika", "female", "youth-tech-female-v1", (0.24, 0.62, 0.89), "bob"),
    ("pilot-spark", "female", "youth-tech-female-v1", (1.00, 0.58, 0.18), "goggles"),
    ("pilot-lyra", "female", "slim-cyber-female-v1", (0.95, 0.34, 0.28), "short"),
    ("pilot-aria", "female", "slim-cyber-female-v1", (0.14, 0.72, 0.92), "ponytail"),
    ("pilot-sora", "female", "slim-cyber-female-v1", (0.20, 0.88, 0.66), "swept"),
    ("pilot-valkyrie", "female", "slim-cyber-female-v1", (0.78, 0.38, 0.20), "helmet"),
    ("pilot-blaze", "male", "athletic-adult-v1", (1.00, 0.48, 0.14), "short"),
    ("pilot-elena", "female", "athletic-adult-v1", (0.55, 0.16, 0.68), "swept"),
    ("pilot-jett", "male", "athletic-adult-v1", (0.10, 0.34, 0.66), "hood"),
    ("pilot-kairo", "male", "athletic-adult-v1", (0.06, 0.56, 0.86), "visor"),
    ("pilot-nova", "female", "athletic-adult-v1", (0.16, 0.46, 0.84), "crown"),
    ("pilot-stark", "male", "athletic-adult-v1", (0.52, 0.20, 0.12), "glasses"),
    ("pilot-kestrel", "male", "heavy-veteran-v1", (0.90, 0.62, 0.24), "beard"),
    ("pilot-titan", "male", "heavy-veteran-v1", (0.12, 0.58, 0.82), "helmet"),
    ("pilot-vance", "male", "heavy-veteran-v1", (0.64, 0.34, 0.18), "beard"),
    ("pilot-vex", "male", "heavy-veteran-v1", (0.68, 0.16, 0.10), "hood"),
    ("pilot-aegis", "male", "android-synth-v1", (0.78, 0.82, 0.86), "android"),
    ("pilot-bolt", "male", "android-synth-v1", (0.14, 0.64, 0.72), "android"),
]


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_material(name, color, metallic=0.0, roughness=0.5, emission=None):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1.0)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 1.8
    return mat


def add_uv_sphere(name, location, scale, material, segments=24, rings=12):
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=segments,
        ring_count=rings,
        radius=1.0,
        location=location,
    )
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    obj.data.materials.append(material)
    bpy.ops.object.shade_smooth()
    return obj


def add_cube(name, location, scale, material, bevel=0.03, rotation=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location, rotation=rotation)
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    obj.data.materials.append(material)
    if bevel:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
    bpy.ops.object.modifier_apply(modifier=mod.name if bevel else "")
    return obj


def find_meshes():
    return [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]


def generate(pilot_id, sex, archetype, accent, headwear):
    clear_scene()
    source = os.path.join(RAW, f"{pilot_id}-v1.glb")
    if pilot_id not in ("pilot-aria", "pilot-aegis"):
        source = os.path.join(RAW, "pilot-aria-v1.glb" if sex == "female" else "pilot-aegis-v1.glb")
    bpy.ops.import_scene.gltf(filepath=source)

    for obj in list(bpy.context.scene.objects):
        if obj.name == "Icosphere":
            bpy.data.objects.remove(obj, do_unlink=True)

    mesh_objects = find_meshes()
    skinned = [obj for obj in mesh_objects if obj.find_armature() is not None]
    if not skinned:
        raise RuntimeError(f"{pilot_id}: no skinned mesh found")
    rig_mesh = skinned[0]

    # The proof GLB also ships a static duplicate. It is not needed for real-time
    # rendering and would inflate draw calls. Merge every modular accessory into
    # the active skinned mesh so the final export retains its 52 morph targets.
    for obj in mesh_objects:
        if obj is not rig_mesh and obj not in skinned:
            bpy.data.objects.remove(obj, do_unlink=True)

    proportion = {
        "youth-tech-female-v1": (0.94, 0.94, 1.02),
        "slim-cyber-female-v1": (0.98, 0.96, 1.06),
        "athletic-adult-v1": (1.04, 1.02, 1.00),
        "heavy-veteran-v1": (1.14, 1.10, 1.04),
        "android-synth-v1": (1.08, 1.04, 1.08),
    }[archetype]

    rig_mesh.scale = (
        rig_mesh.scale.x * proportion[0],
        rig_mesh.scale.y * proportion[1],
        rig_mesh.scale.z * proportion[2],
    )

    arc = make_material(f"{pilot_id}_armor", (0.08, 0.13, 0.18), 0.72, 0.28)
    accent_mat = make_material(f"{pilot_id}_accent", accent, 0.42, 0.22, accent)
    hair_mat = make_material(
        f"{pilot_id}_hair",
        (0.055, 0.045, 0.055) if archetype == "android-synth-v1" else (0.12, 0.07, 0.035),
        0.05,
        0.36,
    )

    head_z = 1.55
    head_location = (0.0, 0.0, head_z)
    head_scale = (0.24, 0.20, 0.30)
    if sex == "male":
        head_scale = (0.27, 0.22, 0.31)

    # Modular collar and shoulder plating.
    add_cube(f"{pilot_id}_collar", (0.0, 0.0, 1.22), (0.34, 0.24, 0.055), arc, 0.025)
    add_cube(f"{pilot_id}_left_pauldron", (-0.31, 0.0, 1.18), (0.10, 0.19, 0.075), arc, 0.025)
    add_cube(f"{pilot_id}_right_pauldron", (0.31, 0.0, 1.18), (0.10, 0.19, 0.075), arc, 0.025)

    if headwear in ("bob", "short", "swept", "ponytail", "hood", "beard"):
        add_uv_sphere(
            f"{pilot_id}_hair_cap",
            (0.0, -0.02, 1.72),
            (0.265, 0.215, 0.205),
            hair_mat,
        )
    if headwear in ("ponytail", "hood"):
        add_uv_sphere(
            f"{pilot_id}_hair_back",
            (0.0, 0.17, 1.55),
            (0.16, 0.12, 0.38),
            hair_mat,
        )
    if headwear in ("visor", "goggles", "glasses"):
        add_cube(f"{pilot_id}_visor", (0.0, -0.205, 1.67), (0.22, 0.018, 0.045), accent_mat, 0.018)
    if headwear in ("helmet", "android", "crown"):
        add_uv_sphere(
            f"{pilot_id}_headwear",
            head_location,
            (0.29, 0.24, 0.34),
            arc,
        )
        if headwear == "android":
            add_cube(f"{pilot_id}_face_aperture", (0.0, -0.245, 1.60), (0.17, 0.018, 0.075), accent_mat, 0.018)
            add_cube(f"{pilot_id}_brow_sensor", (0.0, -0.245, 1.77), (0.13, 0.012, 0.018), accent_mat, 0.006)
    if headwear == "beard":
        add_uv_sphere(
            f"{pilot_id}_beard",
            (0.0, -0.205, 1.46),
            (0.16, 0.09, 0.16),
            hair_mat,
        )

    # Merge accessory meshes into the skinned face mesh. Keep the skinned mesh
    # active so Blender preserves its shape keys during merge/export.
    modules = [obj for obj in find_meshes() if obj is not rig_mesh]
    if modules:
        bpy.ops.object.select_all(action="DESELECT")
        bpy.context.view_layer.objects.active = rig_mesh
        rig_mesh.select_set(True)
        for obj in modules:
            obj.select_set(True)
        bpy.ops.object.join()

    out_dir = os.path.join(DIST, pilot_id, "v1")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "bust.glb")

    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_animations=False,
        export_skins=True,
        export_morph=True,
        export_morph_normal=True,
        export_morph_tangent=True,
    )
    print(f"EXPORTED {pilot_id} {archetype} -> {out_path}")


for config in PILOTS:
    generate(*config)
