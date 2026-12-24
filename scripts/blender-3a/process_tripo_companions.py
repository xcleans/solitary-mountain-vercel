"""
P1 4 只核心陪伴物 Tripo Studio HD v2.5 雕塑手办级资产 3A 管线（Blender 4.5 无头执行）：
1. 导入经 gltf-transform 解码后的 4 只 Tripo 陪伴物 GLB
2. 归一化底部居中原点 (0,0,0) + 校准正面朝向与 microWorld.js 行走前进轴 (+X) 一致
   （Tripo 默认在 glTF Y-up 中朝向 +Z，对应 Blender Z-up 中朝向 -Y；绕 Z 轴逆时针旋转 +90° 后朝向 +X！）
3. 智能减面至 <= 4,500 tris（保留完整 UV 与 2K 烘焙法线/粗糙度）
4. 渲染 4 张 Cycles 3/4 英雄视角 QA 质检图至 .assets-build/qa/
5. 导出无压缩干净 Y-up GLB 至 .assets-build/raw/companions/，交由 pipeline_companions.mjs 执行 KTX2 + Draco 压缩
"""

import math
import os
import sys
import bpy

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from common_3a import ensure_dir, export_selected_glb, render_qa_image, reset_scene

DECODED_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "tripo", "companions", "_decoded")
RAW_OUT_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "raw", "companions")
QA_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "qa")

SPECS = [
    {
        "src_name": "tripo_companion_traveler_v1.glb",
        "out_name": "traveler_3a_v1.glb",
        "qa_name": "companion_traveler_3a_v1.png",
        "target_height": 1.0,
        "max_tris": 4400,
        "yaw_deg": 0.0,  # 原模已朝 +X（microWorld 前进轴）
    },
    {
        "src_name": "tripo_companion_cat_v1.glb",
        "out_name": "cat_3a_v1.glb",
        "qa_name": "companion_cat_3a_v1.png",
        "target_height": 1.0,
        "max_tris": 4400,
        "yaw_deg": 0.0,  # 原模已朝 +X（microWorld 前进轴）
    },
    {
        "src_name": "tripo_companion_dog_v1.glb",
        "out_name": "dog_3a_v1.glb",
        "qa_name": "companion_dog_3a_v1.png",
        "target_height": 1.0,
        "max_tris": 4400,
        "yaw_deg": 90.0,  # 原模朝 -Y(Blender)，绕 Z 逆时针转 +90° 对齐 +X 前进轴
    },
    {
        "src_name": "tripo_companion_deer_v1.glb",
        "out_name": "deer_3a_v1.glb",
        "qa_name": "companion_deer_3a_v1.png",
        "target_height": 1.0,
        "max_tris": 4400,
        "yaw_deg": 90.0,  # 原模体轴朝 -Y(Blender)，绕 Z 逆时针转 +90° 对齐 +X 前进轴
    },
]


def count_tris(obj):
    mesh = obj.data
    mesh.calc_loop_triangles()
    return len(mesh.loop_triangles)


def normalize_and_orient(mesh_objs, target_height, yaw_deg=90.0):
    for o in mesh_objs:
        if o.parent:
            mat = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = mat

    for o in list(bpy.data.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    bpy.ops.object.select_all(action="DESELECT")
    for o in mesh_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    if len(mesh_objs) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active

    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # 校准正面朝向 +X（microWorld 沿 +X 轴行走）；glTF 导入默认为 QUATERNION，必须先切回 XYZ
    obj.rotation_mode = "XYZ"
    if abs(yaw_deg) > 1e-3:
        obj.rotation_euler = (0.0, 0.0, math.radians(yaw_deg))
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)

    coords = [obj.matrix_world @ v.co for v in obj.data.vertices]
    min_x = min(c.x for c in coords)
    max_x = max(c.x for c in coords)
    min_y = min(c.y for c in coords)
    max_y = max(c.y for c in coords)
    min_z = min(c.z for c in coords)
    max_z = max(c.z for c in coords)

    cur_h = max(1e-4, max_z - min_z)
    scale = target_height / cur_h
    cx = (min_x + max_x) * 0.5
    cy = (min_y + max_y) * 0.5

    for v in obj.data.vertices:
        v.co.x = (v.co.x - cx) * scale
        v.co.y = (v.co.y - cy) * scale
        v.co.z = (v.co.z - min_z) * scale
    obj.data.update()
    obj.location = (0.0, 0.0, 0.0)
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)
    return obj


def decimate_preserving_uvs(obj, max_tris):
    tris_before = count_tris(obj)
    if tris_before <= max_tris:
        print(f"  [Decimate] {obj.name}: {tris_before} tris <= {max_tris}, skipping")
        return tris_before, tris_before

    ratio = max(0.04, min(0.98, (max_tris * 0.96) / tris_before))
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    mod = obj.modifiers.new(name="CompanionDecimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)

    for poly in obj.data.polygons:
        poly.use_smooth = True
    obj.data.update()

    tris_after = count_tris(obj)
    print(f"  [Decimate] {obj.name}: {tris_before} -> {tris_after} tris (ratio={ratio:.3f})")
    return tris_before, tris_after


def process_one(spec):
    src_path = os.path.join(DECODED_DIR, spec["src_name"])
    if not os.path.exists(src_path):
        raise FileNotFoundError(f"Decoded companion GLB not found: {src_path}")

    reset_scene()
    print(f"\n=== Processing Companion: {spec['src_name']} ===")
    bpy.ops.import_scene.gltf(filepath=src_path)

    mesh_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    if not mesh_objs:
        raise RuntimeError(f"No mesh found in {src_path}")

    obj = normalize_and_orient(mesh_objs, spec["target_height"], spec["yaw_deg"])
    obj.name = spec["out_name"].replace(".glb", "")
    decimate_preserving_uvs(obj, spec["max_tris"])

    qa_path = os.path.join(QA_DIR, spec["qa_name"])
    render_qa_image([obj], qa_path, cam_dist=2.3, cam_elev=0.95, look_z=0.48)
    print(f"  [QA] Rendered -> {qa_path}")

    out_path = os.path.join(RAW_OUT_DIR, spec["out_name"])
    export_selected_glb([obj], out_path)


def main():
    ensure_dir(RAW_OUT_DIR)
    ensure_dir(QA_DIR)
    for spec in SPECS:
        process_one(spec)
    print("\n✅ All 4 Tripo 3A Companions processed in Blender 4.5!")


if __name__ == "__main__":
    main()
