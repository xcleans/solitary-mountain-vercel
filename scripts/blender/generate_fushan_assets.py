"""
浮山 3A 东方建筑与微缩道具 Blender Python (bpy) 自动化建模与 CC0/AI-3D 统一后处理管线

用法（需本机安装 Blender 4.x，例如 brew install --cask blender）：
  1) 生成高精倒角飞檐 PBR .glb 到 .assets-build/structures/：
     blender --background --python scripts/blender/generate_fushan_assets.py

  2) 批量规范化外部 CC0（Quaternius / Kenney）或 AI 3D（Meshy / Tripo）模型
     （自动底面居中归零、统一微缩比例、法线重算、轻量减面并导出 .glb）：
     blender --background --python scripts/blender/generate_fushan_assets.py -- \
       --import-external /path/to/raw_ai_or_cc0.glb \
       --out .assets-build/structures/custom_prop_v1.glb \
       --target-height 0.55 --decimate 0.45
"""

import math
import os
import sys

try:
    import bpy
    import bmesh
    from mathutils import Vector
except ImportError:
    print("请在 Blender 环境中运行：blender --background --python scripts/blender/generate_fushan_assets.py")
    sys.exit(1)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_mat(name, base_color, roughness=0.65, metallic=0.05, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission and emission_strength > 0:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_bevel(obj, width=0.008, segments=3):
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(32)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def build_curved_eave_roof(name, radius, height, sides, z_base, mat):
    """生成带东方飞檐翘角弧线的重檐攒尖屋顶"""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()

    rings = 6
    ring_verts = []
    for r_idx in range(rings + 1):
        t = r_idx / rings  # 0=檐口, 1=宝顶
        rad = radius * (1.0 - t) ** 0.92
        # 反宇曲线（凹弧屋坡 + 檐口轻翘）
        z = z_base + height * (t ** 1.38) + (1.0 - t) ** 3 * 0.022
        verts = []
        for s in range(sides):
            ang = (s / sides) * math.pi * 2.0
            # 屋角飞檐上翘
            corner_lift = ((1.0 - t) ** 2.4) * 0.036
            v = bm.verts.new((math.cos(ang) * rad, math.sin(ang) * rad, z + corner_lift))
            verts.append(v)
        ring_verts.append(verts)

    for r_idx in range(rings):
        for s in range(sides):
            s_next = (s + 1) % sides
            v1 = ring_verts[r_idx][s]
            v2 = ring_verts[r_idx][s_next]
            v3 = ring_verts[r_idx + 1][s_next]
            v4 = ring_verts[r_idx + 1][s]
            if v3 != v4:
                bm.faces.new((v1, v2, v3, v4))
            else:
                bm.faces.new((v1, v2, v3))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    solid = obj.modifiers.new(name="Solidify", type="SOLIDIFY")
    solid.thickness = 0.012
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=solid.name)
    obj.data.materials.append(mat)
    return obj


def build_pavilion_zen_3a():
    """3A 精工六角重檐望星古亭（带倒角石基、朱漆廊柱、飞檐翘角、鎏金宝顶、悬吊暖灯）"""
    reset_scene()
    stone = make_pbr_mat("GraniteStone", (0.46, 0.49, 0.53), roughness=0.86, metallic=0.04)
    lacquer = make_pbr_mat("CinnabarWood", (0.48, 0.12, 0.09), roughness=0.42, metallic=0.08)
    tile = make_pbr_mat("SlateRoofTile", (0.14, 0.20, 0.27), roughness=0.52, metallic=0.16)
    gold = make_pbr_mat("GildedBronze", (0.86, 0.68, 0.34), roughness=0.26, metallic=0.82, emission=(0.7, 0.48, 0.16), emission_strength=0.35)
    lantern = make_pbr_mat("WarmPaperLantern", (1.0, 0.92, 0.78), roughness=0.22, emission=(1.0, 0.74, 0.28), emission_strength=1.4)

    # 双层六角须弥石台基 + 倒角
    bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=0.31, depth=0.06, location=(0, 0, 0.03))
    b1 = bpy.context.active_object
    b1.data.materials.append(stone)
    add_bevel(b1, 0.008, 3)

    bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=0.25, depth=0.05, location=(0, 0, 0.085))
    b2 = bpy.context.active_object
    b2.data.materials.append(stone)
    add_bevel(b2, 0.007, 3)

    # 六根朱漆圆木柱 + 柱础石鼓
    for i in range(6):
        a = (i / 6.0) * math.pi * 2.0
        cx, cy = math.cos(a) * 0.185, math.sin(a) * 0.185
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.022, depth=0.024, location=(cx, cy, 0.12))
        drum = bpy.context.active_object
        drum.data.materials.append(stone)
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.015, depth=0.27, location=(cx, cy, 0.265))
        col = bpy.context.active_object
        col.data.materials.append(lacquer)

    # 重檐飞翘攒尖顶
    build_curved_eave_roof("LowerRoof", 0.34, 0.13, 6, 0.38, tile)
    build_curved_eave_roof("UpperRoof", 0.22, 0.14, 6, 0.50, tile)

    # 鎏金宝顶 + 暖光六角吊灯
    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.034, location=(0, 0, 0.655))
    finial = bpy.context.active_object
    finial.data.materials.append(gold)

    bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=0.038, depth=0.075, location=(0, 0, 0.31))
    lamp = bpy.context.active_object
    lamp.data.materials.append(lantern)
    add_bevel(lamp, 0.005, 2)


def import_and_harmonize_external_glb(src_path, out_path, target_height=0.55, decimate_ratio=0.5):
    """导入 CC0（Quaternius/Kenney）或 AI 3D（Meshy/Tripo）模型，规范轴心/比例/面数后导出 .glb"""
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=src_path)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No mesh found in {src_path}")

    # 计算整体世界包围盒
    min_v = Vector((1e9, 1e9, 1e9))
    max_v = Vector((-1e9, -1e9, -1e9))
    for obj in meshes:
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            min_v.x = min(min_v.x, wc.x)
            min_v.y = min(min_v.y, wc.y)
            min_v.z = min(min_v.z, wc.z)
            max_v.x = max(max_v.x, wc.x)
            max_v.y = max(max_v.y, wc.y)
            max_v.z = max(max_v.z, wc.z)

    center_x = (min_v.x + max_v.x) * 0.5
    center_y = (min_v.y + max_v.y) * 0.5
    cur_h = max(1e-4, max_v.z - min_v.z)
    scale = target_height / cur_h

    for obj in meshes:
        obj.location.x = (obj.location.x - center_x) * scale
        obj.location.y = (obj.location.y - center_y) * scale
        obj.location.z = (obj.location.z - min_v.z) * scale
        obj.scale *= scale
        if 0.05 < decimate_ratio < 0.98:
            mod = obj.modifiers.new(name="Decimate", type="DECIMATE")
            mod.ratio = decimate_ratio
            bpy.context.view_layer.objects.active = obj
            bpy.ops.object.modifier_apply(modifier=mod.name)

    export_glb(out_path)


def export_glb(out_path):
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_draco_mesh_compression_enable=False
    )
    print(f"Exported 3A Blender GLB -> {out_path}")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if "--import-external" in argv:
        src = argv[argv.index("--import-external") + 1]
        out = argv[argv.index("--out") + 1]
        th = float(argv[argv.index("--target-height") + 1]) if "--target-height" in argv else 0.55
        dec = float(argv[argv.index("--decimate") + 1]) if "--decimate" in argv else 0.5
        import_and_harmonize_external_glb(src, out, th, dec)
        return

    out_root = os.path.abspath(".assets-build/structures")
    build_pavilion_zen_3a()
    export_glb(os.path.join(out_root, "pavilion_zen_v1.glb"))


if __name__ == "__main__":
    main()
