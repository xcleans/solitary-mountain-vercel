"""
Tripo Studio HD v2.5 雕塑级 3D 资产自动化 3A 管线（Blender 4.5 无头执行）：
1. 导入经 gltf-transform 解码后的 Tripo GLB（完整保留 UV 与 PBR 材质贴图）
2. 归一化世界尺度与精确底部居中原点（Bottom-Center Pivot at (0, 0, 0)，Y-up 导出）
3. 智能减面（奇岩 <= 5,500 tris，飞檐古亭 <= 9,500 tris），保留锐利雕塑轮廓与法线贴图
4. 渲染 Cycles 3/4 英雄视角 QA 质检图至 .assets-build/qa/
5. 导出无压缩干净 GLB 至 .assets-build/raw/，交由 pipeline_tripo.mjs 进行 KTX2 + Draco 终极压缩
"""

import os
import sys
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from common_3a import ensure_dir, export_selected_glb, render_qa_image, reset_scene

DECODED_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "tripo", "_decoded")
RAW_OUT_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "raw")
QA_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "qa")

SPECS = [
    {
        "src_name": "tripo_eastern_cliff_rock_v1.glb",
        "out_name": "tripo_hero_rock_v1.glb",
        "qa_name": "tripo_hero_rock_v1.png",
        "target_height": 1.0,
        "max_tris": 5500,
        "cam_dist": 2.6,
        "cam_elev": 1.1,
        "look_z": 0.45,
    },
    {
        "src_name": "tripo_eastern_cliff_pavilion_v1.glb",
        "out_name": "tripo_pavilion_v1.glb",
        "qa_name": "tripo_pavilion_v1.png",
        "target_height": 0.88,
        "max_tris": 9500,
        "cam_dist": 2.35,
        "cam_elev": 1.05,
        "look_z": 0.44,
    },
]


def count_tris(obj):
    mesh = obj.data
    mesh.calc_loop_triangles()
    return len(mesh.loop_triangles)


def normalize_bottom_center(mesh_objs, target_height):
    """应用全部父级/局部变换，将模型缩放至目标高度并精确对齐底部中心至世界原点 (0,0,0)"""
    # 先清除父子级关系并保留世界变换矩阵
    for o in mesh_objs:
        if o.parent:
            mat = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = mat

    # 删除残留空物体
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    # 若有多个 Mesh 合并为一个，确保统一原点和减面
    bpy.ops.object.select_all(action="DESELECT")
    for o in mesh_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    if len(mesh_objs) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active

    # 应用旋转与缩放
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # 计算世界空间包围盒（Blender Z-up，glTF 导出时自动转为 Y-up）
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

    ratio = max(0.05, min(0.98, (max_tris * 0.96) / tris_before))
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    mod = obj.modifiers.new(name="TripoDecimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)

    # 保持平滑法线（依靠切线空间 2K 烘焙法线贴图还原雕刻棱角）
    for poly in obj.data.polygons:
        poly.use_smooth = True
    obj.data.update()

    tris_after = count_tris(obj)
    print(f"  [Decimate] {obj.name}: {tris_before} -> {tris_after} tris (ratio={ratio:.3f})")
    return tris_before, tris_after


def process_one(spec):
    src_path = os.path.join(DECODED_DIR, spec["src_name"])
    if not os.path.exists(src_path):
        raise FileNotFoundError(f"Decoded Tripo GLB not found: {src_path}")

    reset_scene()
    print(f"\n=== Processing Tripo Asset: {spec['src_name']} ===")
    bpy.ops.import_scene.gltf(filepath=src_path)

    mesh_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    if not mesh_objs:
        raise RuntimeError(f"No mesh found in {src_path}")

    obj = normalize_bottom_center(mesh_objs, spec["target_height"])
    obj.name = spec["out_name"].replace(".glb", "")
    decimate_preserving_uvs(obj, spec["max_tris"])

    qa_path = os.path.join(QA_DIR, spec["qa_name"])
    render_qa_image(
        [obj],
        qa_path,
        cam_dist=spec["cam_dist"],
        cam_elev=spec["cam_elev"],
        look_z=spec["look_z"],
    )
    print(f"  [QA] Rendered -> {qa_path}")

    out_path = os.path.join(RAW_OUT_DIR, spec["out_name"])
    export_selected_glb([obj], out_path)


def main():
    ensure_dir(RAW_OUT_DIR)
    ensure_dir(QA_DIR)
    for spec in SPECS:
        process_one(spec)
    print("\n✅ All Tripo 3A assets processed in Blender 4.5!")


if __name__ == "__main__":
    main()
