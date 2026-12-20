import bpy
import os
import sys

ROOT = sys.argv[sys.argv.index("--root") + 1] if "--root" in sys.argv else os.getcwd()
INPUT = os.path.join(ROOT, "dist", "metahuman-test")
OUTPUT = os.path.join(INPUT, "previews")
os.makedirs(OUTPUT, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    world = bpy.data.worlds.new("Preview World")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.035, 0.055, 0.095, 1)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.75
    scene.world = world


def look_at(obj, target):
    direction = target - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


for root, _, files in os.walk(INPUT):
    for filename in sorted(files):
        if not filename.lower().endswith(".glb"):
            continue
        glb = os.path.join(root, filename)
        clear_scene()
        bpy.ops.import_scene.gltf(filepath=glb)
        scene = bpy.context.scene

        points = []
        for obj in scene.objects:
            if obj.type != "MESH":
                continue
            for corner in obj.bound_box:
                points.append(obj.matrix_world @ __import__("mathutils").Vector(corner))
        if not points:
            continue
        minimum = __import__("mathutils").Vector(tuple(min(p[i] for p in points) for i in range(3)))
        maximum = __import__("mathutils").Vector(tuple(max(p[i] for p in points) for i in range(3)))
        center = (minimum + maximum) * 0.5
        height = max(maximum.z - minimum.z, 0.01)
        target = __import__("mathutils").Vector((center.x, center.y, minimum.z + height * 0.58))

        bpy.ops.object.camera_add(location=(target.x, target.y - height * 1.25, target.z))
        camera = bpy.context.object
        camera.data.type = "ORTHO"
        camera.data.ortho_scale = height * 0.82
        look_at(camera, target)
        scene.camera = camera

        key_data = bpy.data.lights.new("Key", "AREA")
        key_data.energy = 450
        key_data.size = 3.0
        key = bpy.data.objects.new("Key", key_data)
        scene.collection.objects.link(key)
        key.location = (1.8, -2.5, 3.2)
        look_at(key, target)

        rim_data = bpy.data.lights.new("Rim", "AREA")
        rim_data.energy = 300
        rim_data.color = (0.15, 0.75, 1.0)
        rim_data.size = 2.5
        rim = bpy.data.objects.new("Rim", rim_data)
        scene.collection.objects.link(rim)
        rim.location = (-2.0, 1.5, 2.5)
        look_at(rim, target)

        out_name = filename[:-4] + ".png"
        scene.render.filepath = os.path.join(OUTPUT, out_name)
        bpy.ops.render.render(write_still=True)
        print("RENDERED", filename)
