import bpy
import sys

input_path = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else None
if not input_path:
    raise RuntimeError("Usage: blender -b --python scripts/inspect-avatar-glb.py -- input.glb")

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=input_path)

print("=== AVATAR INSPECTION ===")
print("objects:", len(bpy.context.scene.objects))
for obj in bpy.context.scene.objects:
    print(
        "OBJ",
        obj.name,
        "type=" + obj.type,
        "dims=" + repr(tuple(round(v, 4) for v in obj.dimensions)),
        "vertices=" + str(len(obj.data.vertices) if hasattr(obj.data, "vertices") else 0),
        "shapekeys=" + str(len(obj.data.shape_keys.key_blocks) if getattr(obj.data, "shape_keys", None) else 0),
    )
