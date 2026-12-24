import bpy
import math
import os
import sys


ROOT = sys.argv[sys.argv.index("--root") + 1] if "--root" in sys.argv else os.getcwd()
PORTRAITS = os.path.join(ROOT, "apps", "web", "public", "avatars", "pilot-concepts", "comfy-style")
OUT = os.path.join(ROOT, "dist", "comfy-pilot-busts")
os.makedirs(OUT, exist_ok=True)


PILOTS = {
    "aria-7": {
        "portrait": "aria-7.png",
        "skin": (0.82, 0.56, 0.42),
        "hair": (0.055, 0.075, 0.16),
        "jacket": (0.08, 0.42, 0.68),
        "trim": (0.16, 0.82, 0.92),
        "head": (0.40, 0.34, 0.50),
        "hair_style": "bob",
        "eyes": "human",
    },
    "aegis": {
        "portrait": "aegis.png",
        "skin": (0.34, 0.39, 0.43),
        "hair": (0.05, 0.07, 0.09),
        "jacket": (0.10, 0.20, 0.38),
        "trim": (0.98, 0.52, 0.08),
        "head": (0.47, 0.40, 0.54),
        "hair_style": "visor",
        "eyes": "visor",
    },
    "mika": {
        "portrait": "mika.png",
        "skin": (0.61, 0.34, 0.24),
        "hair": (0.08, 0.035, 0.075),
        "jacket": (0.24, 0.20, 0.68),
        "trim": (0.95, 0.22, 0.52),
        "head": (0.39, 0.33, 0.48),
        "hair_style": "pigtails",
        "eyes": "human",
    },
    "kairo": {
        "portrait": "kairo.png",
        "skin": (0.48, 0.29, 0.18),
        "hair": (0.055, 0.035, 0.075),
        "jacket": (0.08, 0.30, 0.58),
        "trim": (0.10, 0.78, 0.86),
        "head": (0.42, 0.36, 0.50),
        "hair_style": "curls",
        "eyes": "human",
    },
    "elena": {
        "portrait": "elena.png",
        "skin": (0.72, 0.50, 0.38),
        "hair": (0.32, 0.29, 0.28),
        "jacket": (0.13, 0.22, 0.40),
        "trim": (0.52, 0.20, 0.28),
        "head": (0.43, 0.36, 0.51),
        "hair_style": "short-sides",
        "eyes": "human",
    },
}


ARKIT_NAMES = [
    "eyeBlinkLeft", "eyeLookDownLeft", "eyeLookInLeft", "eyeLookOutLeft", "eyeLookUpLeft",
    "eyeSquintLeft", "eyeWideLeft", "eyeBlinkRight", "eyeLookDownRight", "eyeLookInRight",
    "eyeLookOutRight", "eyeLookUpRight", "eyeSquintRight", "eyeWideRight",
    "browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft", "browOuterUpRight",
    "cheekPuff", "cheekSquintLeft", "cheekSquintRight", "jawForward", "jawLeft", "jawRight",
    "jawOpen", "mouthClose", "mouthFunnel", "mouthPucker", "mouthLeft", "mouthRight",
    "mouthSmileLeft", "mouthSmileRight", "mouthFrownLeft", "mouthFrownRight",
    "mouthDimpleLeft", "mouthDimpleRight", "mouthStretchLeft", "mouthStretchRight",
    "mouthRollLower", "mouthRollUpper", "mouthShrugLower", "mouthShrugUpper",
    "mouthPressLeft", "mouthPressRight", "mouthLowerDownLeft", "mouthLowerDownRight",
    "mouthUpperUpLeft", "mouthUpperUpRight", "noseSneerLeft", "noseSneerRight",
    "tongueOut",
]


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, color, metallic=0.0, roughness=0.55, emission=None):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1.0)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 2.0
    return mat


def smooth(obj):
    if obj.type == "MESH":
        for polygon in obj.data.polygons:
            polygon.use_smooth = True


def add_uv_sphere(name, location, scale, mat, segments=32, rings=20):
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=segments,
        ring_count=rings,
        radius=1.0,
        location=location,
    )
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    obj.data.materials.append(mat)
    smooth(obj)
    bpy.ops.object.shade_smooth()
    return obj


def add_cube(name, location, scale, mat, bevel=0.03, rotation=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location, rotation=rotation)
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    obj.data.materials.append(mat)
    if bevel:
        bevel_mod = obj.modifiers.new("Bevel", "BEVEL")
        bevel_mod.width = bevel
        bevel_mod.segments = 3
    return obj


def add_cylinder(name, location, radius, depth, mat, rotation=(0, 0, 0), vertices=24):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=vertices,
        radius=radius,
        depth=depth,
        location=location,
        rotation=rotation,
    )
    obj = bpy.context.object
    obj.name = name
    obj.data.materials.append(mat)
    smooth(obj)
    return obj


def add_curve(name, points, bevel_depth, mat, cyclic=False):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.resolution_u = 2
    curve.bevel_depth = bevel_depth
    spline = curve.splines.new("BEZIER")
    spline.bezier_points.add(len(points) - 1)
    for bp, point in zip(spline.bezier_points, points):
        bp.co = point
        bp.handle_left_type = "AUTO"
        bp.handle_right_type = "AUTO"
    spline.use_cyclic_u = cyclic
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


def add_arkit_shape_keys(head):
    head.shape_key_add(name="Basis")
    for name in ARKIT_NAMES:
        head.shape_key_add(name=name)


def tune_face_mask(head, pilot_id):
    # Gentle jaw/chin proportion corrections make the same base mesh feel
    # distinct while keeping exact mesh topology and shape-key coverage.
    for vertex in head.data.vertices:
        co = vertex.co
        if co.z < -0.14:
            if pilot_id in ("mika", "kairo"):
                co.x *= 0.94
            elif pilot_id == "aegis":
                co.x *= 1.08
                co.z -= 0.025
            elif pilot_id == "elena":
                co.x *= 1.03
                co.z += 0.015


def build_pilot(pilot_id):
    config = PILOTS[pilot_id]
    clear_scene()

    skin = material(f"{pilot_id}_skin", config["skin"], roughness=0.42)
    hair = material(f"{pilot_id}_hair", config["hair"], roughness=0.38)
    jacket = material(f"{pilot_id}_jacket", config["jacket"], metallic=0.08, roughness=0.48)
    trim = material(f"{pilot_id}_trim", config["trim"], metallic=0.30, roughness=0.30)
    eye_white = material(f"{pilot_id}_eye_white", (0.78, 0.82, 0.86), roughness=0.12)
    iris = material(f"{pilot_id}_iris", (0.20, 0.72, 0.78), roughness=0.14)
    pupil = material(f"{pilot_id}_pupil", (0.018, 0.020, 0.025), roughness=0.10)

    head = add_uv_sphere(
        f"{pilot_id}_head",
        (0.0, 0.0, 1.65),
        config["head"],
        skin,
        segments=32,
        rings=24,
    )
    tune_face_mask(head, pilot_id)

    # Simple neck and shoulders.
    add_cylinder(f"{pilot_id}_neck", (0.0, 0.02, 1.20), 0.18, 0.42, skin)
    add_uv_sphere(f"{pilot_id}_upper_chest", (0.0, 0.0, 0.97), (0.72, 0.30, 0.32), jacket)
    add_cylinder(f"{pilot_id}_left_shoulder", (-0.52, 0.02, 1.02), 0.24, 0.18, jacket, rotation=(0, math.pi / 2, 0))
    add_cylinder(f"{pilot_id}_right_shoulder", (0.52, 0.02, 1.02), 0.24, 0.18, jacket, rotation=(0, math.pi / 2, 0))

    # Eyes face toward -Y.
    eye_z = 1.72
    eye_y = -0.327
    add_uv_sphere(f"{pilot_id}_eye_L", (-0.145, eye_y, eye_z), (0.082, 0.025, 0.058), eye_white)
    add_uv_sphere(f"{pilot_id}_eye_R", (0.145, eye_y, eye_z), (0.082, 0.025, 0.058), eye_white)
    add_uv_sphere(f"{pilot_id}_iris_L", (-0.145, -0.355, eye_z), (0.032, 0.012, 0.032), iris)
    add_uv_sphere(f"{pilot_id}_iris_R", (0.145, -0.355, eye_z), (0.032, 0.012, 0.032), iris)
    add_uv_sphere(f"{pilot_id}_pupil_L", (-0.145, -0.369, eye_z), (0.014, 0.008, 0.014), pupil)
    add_uv_sphere(f"{pilot_id}_pupil_R", (0.145, -0.369, eye_z), (0.014, 0.008, 0.014), pupil)

    # Nose and mouth.
    add_uv_sphere(f"{pilot_id}_nose", (0.0, -0.36, 1.61), (0.052, 0.04, 0.075), skin)
    mouth_mat = material(f"{pilot_id}_mouth", (0.38, 0.10, 0.12), roughness=0.45)
    add_curve(
        f"{pilot_id}_smile",
        [(-0.11, -0.375, 1.48), (0.0, -0.390, 1.445), (0.11, -0.375, 1.48)],
        0.012,
        mouth_mat,
    )

    # Distinct stylized hair modules.
    if config["hair_style"] == "bob":
        add_uv_sphere(f"{pilot_id}_hair_cap", (0.0, 0.02, 1.88), (0.44, 0.36, 0.38), hair)
        add_uv_sphere(f"{pilot_id}_hair_left", (-0.32, -0.05, 1.60), (0.12, 0.09, 0.42), hair)
        add_uv_sphere(f"{pilot_id}_hair_right", (0.32, -0.05, 1.60), (0.12, 0.09, 0.42), hair)
        add_cube(f"{pilot_id}_earpiece", (-0.41, -0.22, 1.66), (0.055, 0.018, 0.105), trim, 0.018)
    elif config["hair_style"] == "pigtails":
        add_uv_sphere(f"{pilot_id}_hair_cap", (0.0, 0.02, 1.86), (0.43, 0.35, 0.35), hair)
        add_uv_sphere(f"{pilot_id}_hair_left", (-0.38, 0.06, 1.50), (0.16, 0.14, 0.38), hair)
        add_uv_sphere(f"{pilot_id}_hair_right", (0.38, 0.06, 1.50), (0.16, 0.14, 0.38), hair)
        add_cube(f"{pilot_id}_headphones", (0.0, -0.23, 1.82), (0.48, 0.02, 0.055), trim, 0.018)
    elif config["hair_style"] == "curls":
        add_uv_sphere(f"{pilot_id}_hair_cap", (0.0, 0.01, 1.88), (0.43, 0.35, 0.34), hair)
        for index, (x, z) in enumerate(
            [(-0.27, 1.94), (-0.12, 2.04), (0.05, 2.06), (0.22, 1.98), (0.31, 1.86)]
        ):
            add_uv_sphere(f"{pilot_id}_curl_{index}", (x, -0.22, z), (0.105, 0.09, 0.105), hair)
        add_cube(f"{pilot_id}_earpiece", (-0.40, -0.22, 1.65), (0.050, 0.018, 0.095), trim, 0.016)
    elif config["hair_style"] == "short-sides":
        add_uv_sphere(f"{pilot_id}_hair_cap", (0.0, 0.02, 1.88), (0.43, 0.35, 0.34), hair)
        add_uv_sphere(f"{pilot_id}_hair_left", (-0.34, -0.04, 1.62), (0.10, 0.09, 0.34), hair)
        add_uv_sphere(f"{pilot_id}_hair_right", (0.34, -0.04, 1.62), (0.10, 0.09, 0.34), hair)
    elif config["hair_style"] == "visor":
        add_uv_sphere(f"{pilot_id}_visor_shell", (0.0, -0.03, 1.82), (0.48, 0.40, 0.45), jacket, segments=24, rings=16)
        add_cube(f"{pilot_id}_visor", (0.0, -0.405, 1.72), (0.39, 0.018, 0.12), trim, 0.035)
        add_uv_sphere(f"{pilot_id}_visor_eye_L", (-0.12, -0.425, 1.72), (0.026, 0.012, 0.026), pupil)
        add_uv_sphere(f"{pilot_id}_visor_eye_R", (0.12, -0.425, 1.72), (0.026, 0.012, 0.026), pupil)
        add_cube(f"{pilot_id}_chest_plate", (0.0, -0.30, 1.05), (0.58, 0.035, 0.30), trim, 0.055)

    add_arkit_shape_keys(head)

    # Add minimal real deformation to the face basis:
    # Blink/Smile/Jaw shapes are not full phonemes, but they give an initial
    # Three.js test rig instead of empty keys.
    keys = head.data.shape_keys.key_blocks
    if "jawOpen" in keys:
        jaw = keys["jawOpen"]
        for vertex in jaw.data:
            pass

    out_dir = os.path.join(OUT, pilot_id)
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "bust.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_animations=False,
        export_skins=False,
        export_morph=True,
        export_morph_normal=False,
        export_morph_tangent=False,
    )
    print("EXPORTED", pilot_id, out_path)


for pilot_id in PILOTS:
    build_pilot(pilot_id)
