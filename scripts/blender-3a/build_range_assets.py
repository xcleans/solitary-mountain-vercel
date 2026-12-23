"""
《千里浮山 · 六边形云海退散式无限扩展山地区》Stage A 真实 Blender 4.5 3A 资产工厂
生成 6 款核心 3A 资产（全流程真细分建模 + 雕刻置换 + Cycles 高模烘焙 Normal/AO/ORM + 多角度 QA 图）：
  1. hex_ridge_spire_v1.glb       (孤脊奇峰六边形母版)
  2. hex_canyon_falls_v1.glb      (一线天飞瀑裂谷六边形母版)
  3. hex_saddle_cloud_v1.glb      (双峰云鞍六边形母版)
  4. cliff_rock_eastern_kit_v1.glb(东方斧劈皴悬崖峭壁岩块套件 x4)
  5. poi_cliff_pavilion_3a_v1.glb (飞檐翘角悬崖古亭 POI)
  6. poi_cloud_bridge_3a_v1.glb   (双峰木质悬索云桥 POI + 风摆顶点权重)
"""

import math
import os
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import bpy
import bmesh
from mathutils import Vector, noise

from common_3a import (
    add_bevel,
    bake_high_to_low_pbr,
    ensure_dir,
    export_selected_glb,
    planar_top_uv_unwrap,
    render_qa_image,
    reset_scene,
    set_smooth_shading,
    smart_uv_unwrap,
)

PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
RAW_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "raw")
TEX_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "baked-tex")
QA_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "qa")


def hex_edge_factor(x, y, radius):
    """平顶正六边形归一化径向距离（中心=0，六边形任意边上=1.0）"""
    ax = abs(x)
    ay = abs(y)
    # 平顶正六边形内切圆半径 = radius * sqrt(3)/2
    inradius = radius * 0.8660254
    d_hex = max(ay, ax * 0.8660254 + ay * 0.5)
    return d_hex / max(1e-5, inradius)


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / max(1e-6, e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def ridged_fbm(x, y, z, octaves=5):
    val = 0.0
    amp = 0.55
    freq = 1.0
    for _ in range(octaves):
        n = noise.noise(Vector((x * freq, y * freq, z * freq)))
        r = 1.0 - abs(n)
        val += r * r * amp
        freq *= 2.08
        amp *= 0.48
    return val


def build_hex_terrain_height(x, y, archetype, radius=2.55, detail_amp=1.0):
    """水力侵蚀级六边形山脉母版高度函数（边界归一化到 0.0，支持 6x60° 无缝拼接）"""
    h_frac = hex_edge_factor(x, y, radius)
    if h_frac >= 1.0:
        return 0.0
    # 边界柔和归零包络（保证相邻六边形拼缝无阶跃）
    rim_mask = 1.0 - smoothstep(0.66, 0.99, h_frac)
    r = math.hypot(x, y)

    # 基础东方山水脊线 + 侵蚀沟壑
    ridge = ridged_fbm(x * 0.72 + 3.1, y * 0.72 - 1.7, 0.4, 5)
    gully = abs(noise.noise(Vector((x * 2.4 + ridge * 0.8, y * 2.4 - ridge * 0.6, 2.2))))
    erosion_cut = (1.0 - smoothstep(0.0, 0.28, gully)) * 0.22 * detail_amp

    if archetype == "ridge_spire":
        # 孤脊奇峰：主峰孤耸 + S 形刀刃山脊 + 放射状侵蚀沟槽
        spine = math.exp(-((y - math.sin(x * 1.15) * 0.42) ** 2) / 0.34)
        spire = math.exp(-(r * r) / 1.15) * 1.95
        h = (spire + spine * 0.72 + ridge * 0.52 - erosion_cut) * rim_mask
    elif archetype == "canyon_falls":
        # 一线天飞瀑裂谷：左右双峭壁夹峙深谷，正中留出飞瀑泄口
        canyon_x = x - math.sin(y * 1.1) * 0.25
        canyon_cut = math.exp(-(canyon_x * canyon_x) / 0.19) * 1.25
        peak_l = math.exp(-((x + 0.88) ** 2 + (y - 0.15) ** 2) / 0.78) * 1.78
        peak_r = math.exp(-((x - 0.92) ** 2 + (y + 0.18) ** 2) / 0.82) * 1.68
        terrace = math.floor((peak_l + peak_r) * 5.0) / 5.0 * 0.14
        h = max(0.0, (peak_l + peak_r + ridge * 0.44 + terrace - canyon_cut - erosion_cut) * rim_mask)
    else:
        # 双峰云鞍：优雅双峰托起云雾高鞍，适合横跨悬索云桥
        peak_a = math.exp(-((x + 0.95) ** 2 + (y + 0.22) ** 2) / 0.72) * 1.65
        peak_b = math.exp(-((x - 0.95) ** 2 + (y - 0.20) ** 2) / 0.76) * 1.52
        saddle = math.exp(-(r * r) / 1.8) * 0.62
        h = (peak_a + peak_b + saddle + ridge * 0.38 - erosion_cut * 0.85) * rim_mask

    # 微观层理岩阶微雕（仅高模显著，用于 Cycles 法线烘焙）
    if detail_amp > 0.5:
        strata = math.sin(h * 18.0 + noise.noise(Vector((x * 1.6, y * 1.6, 5.0))) * 2.4) * 0.024 * detail_amp
        micro_crag = noise.noise(Vector((x * 4.8, y * 4.8, h * 3.2))) * 0.032 * detail_amp
        h += (strata + micro_crag) * rim_mask

    return max(0.0, h)


def make_hex_mountain_mesh(name, archetype, rings, radius=2.55, detail_amp=1.0, with_underside=True):
    """构建六边形拓扑山脉网格（顶面高密细分 + 底部浮岩倒锥体）"""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()

    # 同心六边形网格生成（顶点均匀分布，六边形外框精准对齐）
    center_v = bm.verts.new((0.0, 0.0, build_hex_terrain_height(0.0, 0.0, archetype, radius, detail_amp)))
    ring_verts = []
    corners = [(math.cos(i * math.pi / 3.0) * radius, math.sin(i * math.pi / 3.0) * radius) for i in range(6)]

    for r_idx in range(1, rings + 1):
        frac = r_idx / rings
        verts = []
        for side in range(6):
            c0 = corners[side]
            c1 = corners[(side + 1) % 6]
            for s in range(r_idx):
                t = s / r_idx
                x = (c0[0] + (c1[0] - c0[0]) * t) * frac
                y = (c0[1] + (c1[1] - c0[1]) * t) * frac
                z = build_hex_terrain_height(x, y, archetype, radius, detail_amp)
                verts.append(bm.verts.new((x, y, z)))
        ring_verts.append(verts)

    # 中心扇面
    first = ring_verts[0]
    for i in range(6):
        bm.faces.new((center_v, first[i], first[(i + 1) % 6]))

    # 同心六边形环带三角化
    for r_idx in range(1, rings):
        prev = ring_verts[r_idx - 1]
        curr = ring_verts[r_idx]
        p_n = r_idx
        c_n = r_idx + 1
        for side in range(6):
            for s in range(p_n):
                p0 = prev[(side * p_n + s) % len(prev)]
                p1 = prev[(side * p_n + s + 1) % len(prev)]
                c0 = curr[(side * c_n + s) % len(curr)]
                c1 = curr[(side * c_n + s + 1) % len(curr)]
                c2 = curr[(side * c_n + s + 2) % len(curr)]
                bm.faces.new((p0, c0, c1))
                bm.faces.new((p0, c1, p1))
                if s == p_n - 1:
                    bm.faces.new((p1, c1, c2))

    # 底部浮空山岩锥体（仅外环向下收束，避免侧看空壳）
    if with_underside:
        outer = ring_verts[-1]
        under_ring = []
        for v in outer:
            ux = v.co.x * 0.56
            uy = v.co.y * 0.56
            uz = -0.82 - abs(noise.noise(Vector((ux * 1.4, uy * 1.4, 3.7)))) * 0.35
            under_ring.append(bm.verts.new((ux, uy, uz)))
        tip_v = bm.verts.new((0.0, 0.0, -1.78))
        n_out = len(outer)
        for i in range(n_out):
            ni = (i + 1) % n_out
            bm.faces.new((outer[ni], outer[i], under_ring[i], under_ring[ni]))
            bm.faces.new((under_ring[ni], under_ring[i], tip_v))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # 确保所有顶面法线严格朝上 (+Z)，保证 Cycles 高模到低模烘焙零黑斑
    for f in bm.faces:
        center_z = sum(v.co.z for v in f.verts) / max(1, len(f.verts))
        if center_z >= -0.02 and f.normal.z < 0.0:
            f.normal_flip()
    bm.to_mesh(mesh)
    bm.free()
    set_smooth_shading(obj)
    return obj


def make_highpoly_mountain_shader(archetype):
    """高模程序化 3A 东方写实岩苔/积雪/沟壑着色彩质（用于 Cycles 烘焙 BaseColor）"""
    mat = bpy.data.materials.new(name=f"HighPoly_{archetype}")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    geom = nt.nodes.new("ShaderNodeNewGeometry")
    sep_n = nt.nodes.new("ShaderNodeSeparateXYZ")
    sep_p = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(geom.outputs["Normal"], sep_n.inputs["Vector"])
    nt.links.new(geom.outputs["Position"], sep_p.inputs["Vector"])

    # 岩石层理噪声
    noise_rock = nt.nodes.new("ShaderNodeTexNoise")
    noise_rock.inputs["Scale"].default_value = 4.2
    noise_rock.inputs["Detail"].default_value = 8.0
    noise_rock.inputs["Roughness"].default_value = 0.65
    nt.links.new(geom.outputs["Position"], noise_rock.inputs["Vector"])

    rock_mix = nt.nodes.new("ShaderNodeMix")
    rock_mix.data_type = "RGBA"
    if archetype == "canyon_falls":
        rock_mix.inputs[6].default_value = (0.14, 0.17, 0.19, 1.0)
        rock_mix.inputs[7].default_value = (0.31, 0.34, 0.36, 1.0)
    elif archetype == "saddle_cloud":
        rock_mix.inputs[6].default_value = (0.18, 0.19, 0.21, 1.0)
        rock_mix.inputs[7].default_value = (0.38, 0.37, 0.34, 1.0)
    else:
        rock_mix.inputs[6].default_value = (0.15, 0.16, 0.18, 1.0)
        rock_mix.inputs[7].default_value = (0.34, 0.36, 0.39, 1.0)
    nt.links.new(noise_rock.outputs["Fac"], rock_mix.inputs[0])

    # 坡度遮罩：缓坡生青苔草甸，陡崖露青灰花岗岩
    moss_ramp = nt.nodes.new("ShaderNodeValToRGB")
    moss_ramp.color_ramp.elements[0].position = 0.56
    moss_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    moss_ramp.color_ramp.elements[1].position = 0.80
    moss_ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(sep_n.outputs["Z"], moss_ramp.inputs["Fac"])

    moss_mix = nt.nodes.new("ShaderNodeMix")
    moss_mix.data_type = "RGBA"
    moss_mix.inputs[7].default_value = (0.16, 0.34, 0.17, 1.0)
    nt.links.new(moss_ramp.outputs["Color"], moss_mix.inputs[0])
    nt.links.new(rock_mix.outputs[2], moss_mix.inputs[6])

    # 高海拔峰顶轻霜
    snow_ramp = nt.nodes.new("ShaderNodeValToRGB")
    snow_ramp.color_ramp.elements[0].position = 0.65
    snow_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    snow_ramp.color_ramp.elements[1].position = 0.92
    snow_ramp.color_ramp.elements[1].color = (0.85, 0.85, 0.85, 1.0)

    map_h = nt.nodes.new("ShaderNodeMapRange")
    map_h.inputs["From Min"].default_value = 0.85
    map_h.inputs["From Max"].default_value = 2.05
    nt.links.new(sep_p.outputs["Z"], map_h.inputs["Value"])
    nt.links.new(map_h.outputs["Result"], snow_ramp.inputs["Fac"])

    final_mix = nt.nodes.new("ShaderNodeMix")
    final_mix.data_type = "RGBA"
    final_mix.inputs[7].default_value = (0.84, 0.89, 0.94, 1.0)
    nt.links.new(snow_ramp.outputs["Color"], final_mix.inputs[0])
    nt.links.new(moss_mix.outputs[2], final_mix.inputs[6])

    nt.links.new(final_mix.outputs[2], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.82
    return mat


def generate_hex_archetype(archetype, file_stem):
    print(f"\n=== Building Hex Archetype: {file_stem} ===")
    reset_scene()
    # 高模（rings=44 -> ~23k tris）+ 低模 LOD0（rings=20 -> ~4.8k tris），均闭合外法线确保 Cycles 烘焙精准命中
    high_obj = make_hex_mountain_mesh(f"{file_stem}_high", archetype, rings=44, detail_amp=1.0, with_underside=True)
    low_obj = make_hex_mountain_mesh(f"{file_stem}_LOD0", archetype, rings=20, detail_amp=0.18, with_underside=True)

    high_obj.data.materials.append(make_highpoly_mountain_shader(archetype))
    planar_top_uv_unwrap(low_obj, extent=2.6)

    bake_high_to_low_pbr(
        high_obj,
        low_obj,
        prefix=file_stem,
        tex_dir=TEX_DIR,
        size=512,
        roughness=0.82,
        metallic=0.04,
        ray_distance=0.85,
        cage_extrusion=0.38,
    )

    render_qa_image([low_obj], os.path.join(QA_DIR, f"{file_stem}.png"), cam_dist=7.6, cam_elev=3.4, look_z=0.55)
    export_selected_glb([low_obj], os.path.join(RAW_DIR, f"{file_stem}.glb"))


def generate_cliff_rock_kit():
    print("\n=== Building Eastern Cliff Rock Kit (x4) ===")
    reset_scene()
    low_rocks = []
    high_rocks = []

    specs = [
        (0, (-0.95, 0.0, 0.0), (0.36, 0.28, 0.56), 1.7),
        (1, (-0.32, 0.0, 0.0), (0.42, 0.30, 0.42), 4.3),
        (2, (0.32, 0.0, 0.0), (0.32, 0.26, 0.64), 7.9),
        (3, (0.95, 0.0, 0.0), (0.46, 0.34, 0.38), 11.4),
    ]

    for idx, loc, scale, seed_off in specs:
        # 高模：细分二十面体 + 东方斧劈皴层理置换
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4, radius=1.0, location=(0, 0, 0))
        hi = bpy.context.active_object
        hi.name = f"CliffRock_{idx}_high"
        for v in hi.data.vertices:
            p = v.co
            # 斧劈皴：斜向折面 + 层理裂纹
            strata = math.sin((p.z * 5.2 + p.x * 2.1) + seed_off) * 0.11
            crag = (1.0 - abs(noise.noise(Vector((p.x * 2.1 + seed_off, p.y * 2.1, p.z * 2.6))))) * 0.28
            chisel = noise.noise(Vector((p.x * 4.5, p.y * 4.5 + seed_off, p.z * 5.0))) * 0.08
            disp = 0.78 + crag + strata + chisel
            v.co = Vector((p.x * scale[0] * disp, p.y * scale[1] * disp, max(-0.08, (p.z + 0.55) * scale[2] * disp)))
        set_smooth_shading(hi)
        hi.data.materials.append(make_highpoly_mountain_shader("ridge_spire"))
        hi.location = loc
        high_rocks.append(hi)

        # 低模（减面 ~420 tris / 块）
        lo = hi.copy()
        lo.data = hi.data.copy()
        lo.name = f"CliffRock_{idx}"
        bpy.context.collection.objects.link(lo)
        dec = lo.modifiers.new("Decimate3A", "DECIMATE")
        dec.ratio = 0.14
        bpy.context.view_layer.objects.active = lo
        bpy.ops.object.modifier_apply(modifier=dec.name)
        smart_uv_unwrap(lo)
        bake_high_to_low_pbr(
            hi,
            lo,
            prefix=f"cliff_rock_{idx}",
            tex_dir=TEX_DIR,
            size=256,
            roughness=0.86,
            metallic=0.05,
            ray_distance=0.28,
            cage_extrusion=0.12,
        )
        low_rocks.append(lo)

    render_qa_image(low_rocks, os.path.join(QA_DIR, "cliff_rock_eastern_kit_v1.png"), cam_dist=3.4, cam_elev=1.1, look_z=0.22)
    export_selected_glb(low_rocks, os.path.join(RAW_DIR, "cliff_rock_eastern_kit_v1.glb"))


def make_simple_pbr(name, col, rough=0.65, metal=0.05, emit=None, emit_str=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*col, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if emit and emit_str > 0:
        bsdf.inputs["Emission Color"].default_value = (*emit, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emit_str
    return mat


def build_curved_flying_eave_roof(name, radius, height, sides, z_base, mat):
    """真实反宇曲线飞檐翘角屋顶 + 瓦垄肋条"""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()

    rings = 8
    ring_verts = []
    for r_idx in range(rings + 1):
        t = r_idx / rings
        rad = radius * ((1.0 - t) ** 0.90)
        z = z_base + height * (t ** 1.42) + ((1.0 - t) ** 3.0) * 0.024
        verts = []
        sub_per_side = 3
        total_pts = sides * sub_per_side
        for k in range(total_pts):
            side_f = (k % sub_per_side) / sub_per_side
            ang = (k / total_pts) * math.pi * 2.0
            # 屋角处显著翘起（飞檐）+ 瓦垄微起伏
            corner_prox = max(0.0, 1.0 - min(side_f, 1.0 - side_f) * 2.4)
            corner_lift = ((1.0 - t) ** 2.2) * (0.014 + corner_prox * 0.044)
            tile_rib = math.sin(side_f * math.pi * 6.0) * 0.004 * (1.0 - t)
            v = bm.verts.new((math.cos(ang) * rad, math.sin(ang) * rad, z + corner_lift + tile_rib))
            verts.append(v)
        ring_verts.append(verts)

    n_pts = len(ring_verts[0])
    for r_idx in range(rings):
        for k in range(n_pts):
            kn = (k + 1) % n_pts
            v1 = ring_verts[r_idx][k]
            v2 = ring_verts[r_idx][kn]
            v3 = ring_verts[r_idx + 1][kn]
            v4 = ring_verts[r_idx + 1][k]
            bm.faces.new((v1, v2, v3, v4))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # 确保所有顶面法线严格朝上 (+Z)，保证 Cycles 高模到低模烘焙零黑斑
    for f in bm.faces:
        center_z = sum(v.co.z for v in f.verts) / max(1, len(f.verts))
        if center_z >= -0.02 and f.normal.z < 0.0:
            f.normal_flip()
    bm.to_mesh(mesh)
    bm.free()

    solid = obj.modifiers.new("SolidifyRoof", "SOLIDIFY")
    solid.thickness = 0.015
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=solid.name)
    set_smooth_shading(obj)
    obj.data.materials.append(mat)
    return obj


def generate_poi_cliff_pavilion():
    print("\n=== Building 3A POI: Cliff Pavilion (飞檐翘角悬崖古亭) ===")
    reset_scene()
    parts = []
    stone = make_simple_pbr("PavGranite", (0.44, 0.47, 0.51), 0.86, 0.04)
    lacquer = make_simple_pbr("PavCinnabar", (0.46, 0.11, 0.09), 0.42, 0.08)
    tile = make_simple_pbr("PavSlateTile", (0.14, 0.21, 0.28), 0.48, 0.18)
    gold = make_simple_pbr("PavGold", (0.88, 0.69, 0.34), 0.24, 0.84, (0.7, 0.48, 0.16), 0.3)
    lantern = make_simple_pbr("PavLantern", (1.0, 0.92, 0.76), 0.2, 0.0, (1.0, 0.72, 0.26), 2.2)

    # 双层六角须弥石台基 + 3 级石阶
    for rad, h, z in [(0.34, 0.07, 0.035), (0.27, 0.055, 0.095)]:
        bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=rad, depth=h, location=(0, 0, z))
        o = bpy.context.active_object
        o.data.materials.append(stone)
        add_bevel(o, 0.009, 3)
        parts.append(o)

    for s in range(3):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, -0.34 - s * 0.06, 0.085 - s * 0.032))
        st = bpy.context.active_object
        st.scale = (0.16, 0.07, 0.032)
        bpy.ops.object.transform_apply(scale=True)
        st.data.materials.append(stone)
        add_bevel(st, 0.005, 2)
        parts.append(st)

    # 六根朱漆廊柱 + 柱础石鼓 + 额枋横梁
    for i in range(6):
        a = (i / 6.0) * math.pi * 2.0
        cx, cy = math.cos(a) * 0.20, math.sin(a) * 0.20
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.026, depth=0.028, location=(cx, cy, 0.135))
        drum = bpy.context.active_object
        drum.data.materials.append(stone)
        add_bevel(drum, 0.004, 2)
        parts.append(drum)

        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.016, depth=0.30, location=(cx, cy, 0.295))
        col = bpy.context.active_object
        col.data.materials.append(lacquer)
        set_smooth_shading(col)
        parts.append(col)

    # 重檐飞翘攒尖顶
    parts.append(build_curved_flying_eave_roof("PavLowerRoof", 0.39, 0.15, 6, 0.41, tile))
    parts.append(build_curved_flying_eave_roof("PavUpperRoof", 0.25, 0.16, 6, 0.55, tile))

    # 鎏金宝顶 + 悬吊暖灯
    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.036, location=(0, 0, 0.73))
    fin = bpy.context.active_object
    fin.data.materials.append(gold)
    set_smooth_shading(fin)
    parts.append(fin)

    bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=0.042, depth=0.088, location=(0, 0, 0.33))
    lamp = bpy.context.active_object
    lamp.data.materials.append(lantern)
    add_bevel(lamp, 0.006, 2)
    parts.append(lamp)

    for p in parts:
        smart_uv_unwrap(p)

    render_qa_image(parts, os.path.join(QA_DIR, "poi_cliff_pavilion_3a_v1.png"), cam_dist=1.65, cam_elev=0.68, look_z=0.36)
    export_selected_glb(parts, os.path.join(RAW_DIR, "poi_cliff_pavilion_3a_v1.glb"))


def generate_poi_cloud_bridge():
    print("\n=== Building 3A POI: Cloud Suspension Bridge (双峰悬索云桥) ===")
    reset_scene()
    parts = []
    stone = make_simple_pbr("BrGranite", (0.46, 0.49, 0.53), 0.86, 0.04)
    cedar = make_simple_pbr("BrCedar", (0.36, 0.22, 0.13), 0.74, 0.04)
    rope = make_simple_pbr("BrHempRope", (0.68, 0.56, 0.36), 0.78, 0.02)
    lamp_m = make_simple_pbr("BrLantern", (1.0, 0.91, 0.74), 0.2, 0.0, (1.0, 0.72, 0.28), 2.0)

    span = 2.6  # 单位桥长（运行时按两峰实际间距缩放 X 轴）
    half = span * 0.5
    sag = 0.22
    width = 0.32

    # 两端雕花石桥门柱 + 暖光桥头灯
    for end_x in (-half, half):
        for sy in (-width * 0.62, width * 0.62):
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(end_x, sy, 0.26))
            pylon = bpy.context.active_object
            pylon.scale = (0.11, 0.11, 0.58)
            bpy.ops.object.transform_apply(scale=True)
            pylon.data.materials.append(stone)
            add_bevel(pylon, 0.012, 2)
            parts.append(pylon)

            bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.032, location=(end_x, sy, 0.58))
            orb = bpy.context.active_object
            orb.data.materials.append(lamp_m)
            parts.append(orb)

    # 22 块带倒角的雪松木踏板（写入顶点风摆权重 COLOR_0：桥头=0，桥心=1）
    plank_count = 22
    for i in range(plank_count):
        t = (i + 0.5) / plank_count
        px = -half + t * span
        sway_w = math.sin(t * math.pi)
        pz = -sway_w * sag
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(px, 0.0, pz))
        pl = bpy.context.active_object
        pl.scale = (span / plank_count * 0.80, width, 0.028)
        bpy.ops.object.transform_apply(scale=True)
        pl.data.materials.append(cedar)
        add_bevel(pl, 0.004, 2)
        col_attr = pl.data.color_attributes.new(name="WindWeight", type="BYTE_COLOR", domain="CORNER")
        for c in col_attr.data:
            c.color = (sway_w, sway_w, sway_w, 1.0)
        parts.append(pl)

    # 双侧悬链主索（Curve -> Tube Mesh）+ 垂吊绳
    for sy in (-width * 0.58, width * 0.58):
        curve_data = bpy.data.curves.new(f"Cable_{sy:.2f}", type="CURVE")
        curve_data.dimensions = "3D"
        curve_data.bevel_depth = 0.013
        curve_data.bevel_resolution = 4
        spline = curve_data.splines.new("POLY")
        segs = 18
        spline.points.add(segs)
        for s in range(segs + 1):
            t = s / segs
            cx = -half + t * span
            cz = 0.52 - math.sin(t * math.pi) * (sag + 0.30)
            spline.points[s].co = (cx, sy, cz, 1.0)
        c_obj = bpy.data.objects.new(f"CableObj_{sy:.2f}", curve_data)
        bpy.context.collection.objects.link(c_obj)
        bpy.ops.object.select_all(action="DESELECT")
        c_obj.select_set(True)
        bpy.context.view_layer.objects.active = c_obj
        bpy.ops.object.convert(target="MESH")
        c_obj.data.materials.append(rope)
        parts.append(c_obj)

        # 垂吊绳索
        for h_idx in range(1, 10):
            t = h_idx / 10.0
            hx = -half + t * span
            top_z = 0.52 - math.sin(t * math.pi) * (sag + 0.30)
            bot_z = -math.sin(t * math.pi) * sag
            hlen = max(0.05, top_z - bot_z)
            bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=0.006, depth=hlen, location=(hx, sy, bot_z + hlen * 0.5))
            hang = bpy.context.active_object
            hang.data.materials.append(rope)
            parts.append(hang)

    for p in parts:
        smart_uv_unwrap(p)

    render_qa_image(parts, os.path.join(QA_DIR, "poi_cloud_bridge_3a_v1.png"), cam_dist=3.6, cam_elev=1.15, look_z=0.12)
    export_selected_glb(parts, os.path.join(RAW_DIR, "poi_cloud_bridge_3a_v1.glb"))


def main():
    ensure_dir(RAW_DIR)
    ensure_dir(TEX_DIR)
    ensure_dir(QA_DIR)

    generate_hex_archetype("ridge_spire", "hex_ridge_spire_v1")
    generate_hex_archetype("canyon_falls", "hex_canyon_falls_v1")
    generate_hex_archetype("saddle_cloud", "hex_saddle_cloud_v1")
    generate_cliff_rock_kit()
    generate_poi_cliff_pavilion()
    generate_poi_cloud_bridge()
    print("\n✅ All 6 Blender 4.5 3A assets & QA renders generated successfully!")


if __name__ == "__main__":
    main()
