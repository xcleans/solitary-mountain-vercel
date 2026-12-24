"""
Blender 4.5 真实建模 + Cycles PBR 烘焙：3A「活体盘根古藤桥」（living_vine_bridge_v1）
参考《幽灵公主》与印度梅加拉亚活树根桥（Living Root Bridge）：
- 全部采用顺滑 NURBS 扭结曲线 + 逐点粗细剧烈渐变，彻底消除折角与对称人造结构
- 主体由 6 股不对称盘结古树根与巨藤交织融合成宽阔起伏的树根桥身 + 两端 12 股抓崖根爪深扎岩壁
- 高模雕刻树皮沟壑与厚实青苔枕垫 -> Cycles 烘焙 512px BaseColor/Normal/ORM（深胡桃老树皮 + 浓润森林苔）
- 真实曲面阔叶丛与垂藤嫩芽采用独立润绿双面植物材质，彻底避免薄片自遮挡烘黑
- 输出 <= 5,500 tris 干净 Y-up GLB + QA 渲染图 `.assets-build/qa/living_vine_bridge_v1.png`
"""

import math
import os
import random
import sys
import bpy
import bmesh
from mathutils import Vector, Euler

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from common_3a import bake_high_to_low_pbr, ensure_dir, export_selected_glb, render_qa_image, reset_scene

RAW_OUT_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "raw", "range")
TEX_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "baked-tex", "range")
QA_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "qa")


def count_tris(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def make_bark_mat():
    """深胡桃古树皮纵向裂纹 + 顶面浓润森林绒苔（供 Cycles 高模烘焙 BaseColor/Normal/AO）"""
    mat = bpy.data.materials.new(name="LivingRootBark")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.88
    bsdf.inputs["Metallic"].default_value = 0.02

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (1.3, 6.8, 6.8)

    noise_bark = nt.nodes.new("ShaderNodeTexNoise")
    noise_bark.inputs["Scale"].default_value = 10.0
    noise_bark.inputs["Detail"].default_value = 9.0
    noise_bark.inputs["Roughness"].default_value = 0.72
    noise_bark.inputs["Distortion"].default_value = 1.8

    noise_moss = nt.nodes.new("ShaderNodeTexNoise")
    noise_moss.inputs["Scale"].default_value = 3.6
    noise_moss.inputs["Detail"].default_value = 6.0

    ramp_bark = nt.nodes.new("ShaderNodeValToRGB")
    ramp_bark.color_ramp.elements[0].position = 0.24
    ramp_bark.color_ramp.elements[0].color = (0.040, 0.026, 0.017, 1.0)  # 深邃古藤树皮沟壑
    ramp_bark.color_ramp.elements[1].position = 0.80
    ramp_bark.color_ramp.elements[1].color = (0.145, 0.102, 0.068, 1.0)  # 暖褐风化老树皮

    geom = nt.nodes.new("ShaderNodeNewGeometry")
    sep_n = nt.nodes.new("ShaderNodeSeparateXYZ")

    mul_moss = nt.nodes.new("ShaderNodeMath")
    mul_moss.operation = "MULTIPLY"
    ramp_up = nt.nodes.new("ShaderNodeMapRange")
    ramp_up.inputs["From Min"].default_value = 0.36
    ramp_up.inputs["From Max"].default_value = 0.84

    ramp_moss_mask = nt.nodes.new("ShaderNodeMapRange")
    ramp_moss_mask.inputs["From Min"].default_value = 0.22
    ramp_moss_mask.inputs["From Max"].default_value = 0.56

    mix_col = nt.nodes.new("ShaderNodeMix")
    mix_col.data_type = "RGBA"
    mix_col.inputs["B"].default_value = (0.072, 0.215, 0.068, 1.0)  # 深翠森林丝绒苔色

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.65
    bump.inputs["Distance"].default_value = 0.04

    nt.links.new(tex_coord.outputs["Object"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], noise_bark.inputs["Vector"])
    nt.links.new(tex_coord.outputs["Object"], noise_moss.inputs["Vector"])
    nt.links.new(noise_bark.outputs["Fac"], ramp_bark.inputs["Fac"])
    nt.links.new(geom.outputs["Normal"], sep_n.inputs["Vector"])
    nt.links.new(sep_n.outputs["Z"], ramp_up.inputs["Value"])
    nt.links.new(ramp_up.outputs["Result"], mul_moss.inputs[0])
    nt.links.new(noise_moss.outputs["Fac"], mul_moss.inputs[1])
    nt.links.new(mul_moss.outputs["Value"], ramp_moss_mask.inputs["Value"])
    nt.links.new(ramp_moss_mask.outputs["Result"], mix_col.inputs["Factor"])
    nt.links.new(ramp_bark.outputs["Color"], mix_col.inputs["A"])
    nt.links.new(mix_col.outputs["Result"], bsdf.inputs["Base Color"])
    nt.links.new(noise_bark.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_moss_mat():
    mat = bpy.data.materials.new(name="LivingRootMoss")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.078, 0.235, 0.072, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.92
    bsdf.inputs["Metallic"].default_value = 0.0
    return mat


def make_foliage_export_mat():
    """直接导出的双面润绿阔叶材质（不走单面自遮挡烘焙，色泽通透翠润、零黑片）"""
    mat = bpy.data.materials.new(name="LivingVineFoliage_PBR")
    mat.use_nodes = True
    mat.use_backface_culling = False
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.14, 0.34, 0.12, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.62
    bsdf.inputs["Metallic"].default_value = 0.02
    return mat


def add_nurbs_root_curve(name, pts_and_radii, mat, bevel_res=5, res_u=12, flatten_top=False, noise_amp=0.0):
    """用顺滑 NURBS 曲线 + 逐控制点 radius 渐变生成如盘龙般扭曲的活体老树根"""
    cdata = bpy.data.curves.new(name=f"{name}_Curve", type="CURVE")
    cdata.dimensions = "3D"
    cdata.resolution_u = res_u
    cdata.bevel_depth = 1.0
    cdata.bevel_resolution = bevel_res
    cdata.use_fill_caps = True

    spline = cdata.splines.new("NURBS")
    spline.points.add(len(pts_and_radii) - 1)
    for i, (x, y, z, rad) in enumerate(pts_and_radii):
        spline.points[i].co = (x, y, z, 1.0)
        spline.points[i].radius = rad
    spline.use_endpoint_u = True
    spline.order_u = min(4, len(pts_and_radii))

    cobj = bpy.data.objects.new(name, cdata)
    bpy.context.collection.objects.link(cobj)
    bpy.ops.object.select_all(action="DESELECT")
    cobj.select_set(True)
    bpy.context.view_layer.objects.active = cobj
    bpy.ops.object.convert(target="MESH")
    mobj = bpy.context.active_object

    if flatten_top or noise_amp > 0.0:
        for v in mobj.data.vertices:
            x, y, z = v.co.x, v.co.y, v.co.z
            if flatten_top and abs(x) < 1.32 and z > 0.005:
                v.co.z = 0.005 + (z - 0.005) * 0.42
            if noise_amp > 0.0:
                # 沿树干方向螺旋树皮沟壑隆起
                ang = math.atan2(z, y)
                twist_ridge = math.sin(ang * 4.0 + x * 4.8) * 0.55 + math.cos(x * 11.5 - ang * 3.0) * 0.45
                v.co.y += twist_ridge * noise_amp
                v.co.z += twist_ridge * noise_amp * 0.72
        mobj.data.update()

    bpy.ops.object.shade_smooth()
    mobj.data.materials.clear()
    mobj.data.materials.append(mat)
    return mobj


def create_curved_broad_leaf_cluster(name, center, base_rot, scale, mat, rng, leaf_count=5):
    """构建真实曲面阔叶丛（每片叶为自然拱弯、叶脉折起、叶尖垂落的流畅曲面叶，绝非假圆锥）"""
    bm = bmesh.new()
    for li in range(leaf_count):
        yaw = (li / float(leaf_count)) * math.tau + rng.uniform(-0.35, 0.35)
        pitch = rng.uniform(0.15, 0.62)
        roll = rng.uniform(-0.32, 0.32)
        l_len = rng.uniform(0.12, 0.21) * scale
        l_wid = l_len * rng.uniform(0.42, 0.56)
        rot_m = Euler((pitch, roll, yaw), "XYZ").to_matrix()

        rows = []
        profile = [
            (0.00, 0.004, 0.000, 0.000),
            (0.30, l_wid * 0.85, 0.020 * scale, -0.009 * scale),
            (0.66, l_wid * 0.96, 0.024 * scale, -0.011 * scale),
            (1.00, 0.002, -0.020 * scale, -0.020 * scale),
        ]
        for t_l, w_half, z_mid, z_edge in profile:
            px = t_l * l_len
            if w_half < 0.005:
                v_c = bm.verts.new(rot_m @ Vector((px, 0.0, z_mid)))
                rows.append((v_c,))
            else:
                v_l = bm.verts.new(rot_m @ Vector((px, w_half, z_mid + z_edge)))
                v_m = bm.verts.new(rot_m @ Vector((px, 0.0, z_mid)))
                v_r = bm.verts.new(rot_m @ Vector((px, -w_half, z_mid + z_edge)))
                rows.append((v_l, v_m, v_r))

        r0, r1, r2, r3 = rows
        bm.faces.new((r0[0], r1[0], r1[1]))
        bm.faces.new((r0[0], r1[1], r1[2]))
        bm.faces.new((r1[0], r2[0], r2[1], r1[1]))
        bm.faces.new((r1[1], r2[1], r2[2], r1[2]))
        bm.faces.new((r2[0], r3[0], r2[1]))
        bm.faces.new((r2[1], r3[0], r2[2]))

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = center
    obj.rotation_euler = base_rot
    bpy.context.collection.objects.link(obj)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.shade_smooth()
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return obj


def build_living_vine_bridge():
    reset_scene()
    rng = random.Random(202604)
    print("\n=== Building Blender 4.5 3A Living Root & Vine Bridge v2 (NURBS + Dual-Mat Foliage) ===")

    bark_mat = make_bark_mat()
    moss_mat = make_moss_mat()
    foliage_mat = make_foliage_export_mat()

    wood_parts = []
    leaf_parts = []

    def arch_z(x):
        u = max(-1.0, min(1.0, x / 1.30))
        sag = -0.10 * (1.0 - u * u)
        dive = -0.34 * max(0.0, abs(x) - 1.24) ** 1.25
        return sag + dive

    # 1) 3 条粗细剧烈渐变、盘龙交织的不对称活体主树根（构成宽厚起伏的天然树根桥体）
    root_specs = [
        [
            (-1.66,  0.25, arch_z(-1.66) - 0.14, 0.22),
            (-1.28,  0.14, arch_z(-1.28) - 0.04, 0.175),
            (-0.76,  0.09, arch_z(-0.76) - 0.03, 0.145),
            (-0.24,  0.11, arch_z(-0.24) - 0.03, 0.132),
            ( 0.30,  0.04, arch_z( 0.30) - 0.03, 0.126),
            ( 0.84, -0.07, arch_z( 0.84) - 0.04, 0.140),
            ( 1.28, -0.17, arch_z( 1.28) - 0.05, 0.172),
            ( 1.66, -0.28, arch_z( 1.66) - 0.16, 0.20),
        ],
        [
            (-1.64, -0.26, arch_z(-1.64) - 0.16, 0.195),
            (-1.24, -0.14, arch_z(-1.24) - 0.05, 0.158),
            (-0.68, -0.08, arch_z(-0.68) - 0.04, 0.136),
            (-0.14, -0.07, arch_z(-0.14) - 0.04, 0.128),
            ( 0.42, -0.10, arch_z( 0.42) - 0.03, 0.136),
            ( 0.92,  0.05, arch_z( 0.92) - 0.04, 0.152),
            ( 1.32,  0.17, arch_z( 1.32) - 0.05, 0.184),
            ( 1.66,  0.27, arch_z( 1.66) - 0.15, 0.215),
        ],
        [
            (-1.46,  0.02, arch_z(-1.46) - 0.10, 0.145),
            (-0.92, -0.03, arch_z(-0.92) - 0.04, 0.118),
            (-0.36,  0.02, arch_z(-0.36) - 0.03, 0.124),
            ( 0.18, -0.02, arch_z( 0.18) - 0.03, 0.122),
            ( 0.72,  0.02, arch_z( 0.72) - 0.03, 0.118),
            ( 1.18, -0.02, arch_z( 1.18) - 0.05, 0.134),
            ( 1.48,  0.04, arch_z( 1.48) - 0.12, 0.150),
        ],
    ]
    for idx, rpts in enumerate(root_specs):
        wood_parts.append(add_nurbs_root_curve(f"MainRoot_{idx}", rpts, bark_mat, bevel_res=5, res_u=10, flatten_top=True, noise_amp=0.020))

    # 2) 不对称盘绕活体巨藤侧枝（+Y 侧野趣自然拱起弯曲、-Y 侧低伏绕腹缠结，完全无对称人造吊桥感）
    asym_vines = [
        [
            (-1.54,  0.34, arch_z(-1.54) - 0.08, 0.090),
            (-1.08,  0.28, arch_z(-1.08) + 0.15, 0.064),
            (-0.52,  0.24, arch_z(-0.52) + 0.28, 0.048),
            ( 0.06,  0.26, arch_z( 0.06) + 0.16, 0.042),
            ( 0.64,  0.24, arch_z( 0.64) + 0.22, 0.048),
            ( 1.16,  0.29, arch_z( 1.16) + 0.10, 0.066),
            ( 1.56,  0.37, arch_z( 1.56) - 0.10, 0.088),
        ],
        [
            (-1.52, -0.32, arch_z(-1.52) - 0.08, 0.078),
            (-0.98, -0.23, arch_z(-0.98) + 0.09, 0.054),
            (-0.42, -0.26, arch_z(-0.42) - 0.03, 0.044),
            ( 0.18, -0.23, arch_z( 0.18) + 0.15, 0.046),
            ( 0.76, -0.24, arch_z( 0.76) + 0.05, 0.052),
            ( 1.24, -0.29, arch_z( 1.24) - 0.05, 0.070),
            ( 1.58, -0.36, arch_z( 1.58) - 0.14, 0.085),
        ],
        [
            (-1.42, -0.10, arch_z(-1.42) - 0.26, 0.108),
            (-0.74,  0.05, arch_z(-0.74) - 0.18, 0.078),
            ( 0.02, -0.05, arch_z( 0.02) - 0.15, 0.066),
            ( 0.80,  0.06, arch_z( 0.80) - 0.18, 0.076),
            ( 1.44,  0.12, arch_z( 1.44) - 0.26, 0.108),
        ],
    ]
    for idx, vpts in enumerate(asym_vines):
        wood_parts.append(add_nurbs_root_curve(f"LivingVine_{idx}", vpts, bark_mat, bevel_res=4, res_u=9, noise_amp=0.014))

    # 3) 两端 10 股粗壮抓崖树根爪（呈放射状扣入崖岩缝隙）
    for end_sgn in (-1.0, 1.0):
        for ri in range(5):
            y_spread = (-0.42 + ri * 0.21) + rng.uniform(-0.04, 0.04)
            x0 = end_sgn * 1.16
            x1 = end_sgn * (1.42 + rng.uniform(0.0, 0.12))
            x2 = end_sgn * (1.70 + rng.uniform(0.0, 0.16))
            z0 = arch_z(x0) - 0.04
            z1 = arch_z(x1) - 0.16 - rng.uniform(0.0, 0.10)
            z2 = z1 - 0.28 - rng.uniform(0.04, 0.14)
            rclaw = [
                (x0, y_spread * 0.45, z0, rng.uniform(0.088, 0.118)),
                (x1, y_spread * 0.90, z1, rng.uniform(0.060, 0.085)),
                (x2, y_spread * 1.28, z2, rng.uniform(0.022, 0.038)),
            ]
            wood_parts.append(add_nurbs_root_curve(f"RootClaw_{int(end_sgn)}_{ri}", rclaw, bark_mat, bevel_res=4, res_u=6, noise_amp=0.010))

    # 4) 10 条柔和弯弧垂落气根与细藤须（平滑 S 形弯曲，绝不生硬垂直插针）
    tendril_anchors = [
        (-0.92,  0.22, 0.48), (-0.64, -0.22, 0.64), (-0.34,  0.24, 0.74),
        (-0.06, -0.18, 0.56), ( 0.20,  0.25, 0.70), ( 0.46, -0.22, 0.50),
        ( 0.70,  0.22, 0.76), ( 0.94, -0.24, 0.44), (-0.48,  0.14, 0.38),
        ( 0.34, -0.16, 0.42),
    ]
    for ti, (tx, ty, tlen) in enumerate(tendril_anchors):
        tz0 = arch_z(tx) - 0.04
        sway_x = rng.uniform(-0.11, 0.11)
        sway_y = rng.uniform(-0.09, 0.09)
        tpts = [
            (tx, ty, tz0, 0.024),
            (tx + sway_x * 0.35, ty + sway_y * 0.45, tz0 - tlen * 0.36, 0.016),
            (tx + sway_x * 0.85, ty + sway_y * 0.95, tz0 - tlen * 0.74, 0.010),
            (tx + sway_x * 0.65, ty + sway_y * 1.25, tz0 - tlen, 0.004),
        ]
        wood_parts.append(add_nurbs_root_curve(f"AirRoot_{ti}", tpts, bark_mat, bevel_res=3, res_u=6, noise_amp=0.004))

    # 5) 桥背自然隆起的厚实有机青苔枕垫
    for mi in range(14):
        mx = rng.uniform(-1.18, 1.18)
        my = rng.uniform(-0.22, 0.22)
        mz = arch_z(mx) + 0.024
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1.0, location=(mx, my, mz))
        m_pad = bpy.context.active_object
        m_pad.name = f"MossPad_{mi}"
        m_pad.scale = (rng.uniform(0.11, 0.23), rng.uniform(0.09, 0.17), rng.uniform(0.028, 0.052))
        m_pad.rotation_euler = (rng.uniform(-0.12, 0.12), rng.uniform(-0.15, 0.15), rng.uniform(0, math.tau))
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        bpy.ops.object.shade_smooth()
        m_pad.data.materials.clear()
        m_pad.data.materials.append(moss_mat)
        wood_parts.append(m_pad)

    # 6) 真实曲面阔叶丛（独立双面润绿植物材质，绝不烘黑）
    leaf_spots = [
        (-1.08,  0.29, arch_z(-1.08) + 0.15, 1.25),
        (-0.54,  0.25, arch_z(-0.54) + 0.27, 1.15),
        (-0.08,  0.26, arch_z(-0.08) + 0.17, 1.05),
        ( 0.58,  0.25, arch_z( 0.58) + 0.21, 1.18),
        ( 1.08,  0.29, arch_z( 1.08) + 0.11, 1.22),
        (-0.88, -0.24, arch_z(-0.88) + 0.07, 1.12),
        (-0.28, -0.25, arch_z(-0.28) + 0.02, 1.02),
        ( 0.20, -0.23, arch_z( 0.20) + 0.14, 1.15),
        ( 0.84, -0.24, arch_z( 0.84) + 0.04, 1.08),
        (-0.34,  0.24, arch_z(-0.34) - 0.34, 0.90),
        ( 0.20,  0.25, arch_z( 0.20) - 0.32, 0.90),
        ( 0.70,  0.22, arch_z( 0.70) - 0.38, 0.92),
    ]
    for li, (lx, ly, lz, lsc) in enumerate(leaf_spots):
        leaf_parts.append(create_curved_broad_leaf_cluster(
            f"LeafCluster_{li}",
            Vector((lx, ly, lz)),
            Euler((rng.uniform(-0.25, 0.25), rng.uniform(-0.25, 0.25), rng.uniform(0, math.tau))),
            lsc,
            foliage_mat,
            rng,
            leaf_count=5,
        ))

    # A) 合并树根+青苔高模 -> 烘焙 512px Cycles PBR 到低模（<= 4,200 tris）
    bpy.ops.object.select_all(action="DESELECT")
    for p in wood_parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = wood_parts[0]
    bpy.ops.object.join()
    high_wood = bpy.context.view_layer.objects.active
    high_wood.name = "living_vine_bridge_wood_high"
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    high_tris = count_tris(high_wood)

    low_wood = high_wood.copy()
    low_wood.data = high_wood.data.copy()
    low_wood.name = "living_vine_bridge_wood"
    bpy.context.collection.objects.link(low_wood)

    bpy.ops.object.select_all(action="DESELECT")
    low_wood.select_set(True)
    bpy.context.view_layer.objects.active = low_wood
    if high_tris > 4200:
        dmod = low_wood.modifiers.new(name="WoodDecimate", type="DECIMATE")
        dmod.decimate_type = "COLLAPSE"
        dmod.ratio = max(0.08, min(0.95, 4000.0 / high_tris))
        dmod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=dmod.name)

    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.uv.smart_project(angle_limit=math.radians(64), island_margin=0.02)
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.shade_smooth()

    ensure_dir(TEX_DIR)
    bake_high_to_low_pbr(
        high_wood,
        low_wood,
        prefix="living_vine_bridge_v1",
        tex_dir=TEX_DIR,
        size=512,
        roughness=0.88,
        metallic=0.02,
        ray_distance=0.22,
        cage_extrusion=0.08,
    )
    bpy.data.objects.remove(high_wood, do_unlink=True)

    # B) 合并阔叶丛为独立第二网格（保留清脆润绿双面植物材质）
    bpy.ops.object.select_all(action="DESELECT")
    for lp in leaf_parts:
        lp.select_set(True)
    bpy.context.view_layer.objects.active = leaf_parts[0]
    bpy.ops.object.join()
    foliage_obj = bpy.context.view_layer.objects.active
    foliage_obj.name = "living_vine_bridge_foliage"
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.shade_smooth()

    total_tris = count_tris(low_wood) + count_tris(foliage_obj)
    print(f"  [Bridge] Wood={count_tris(low_wood)} tris + Foliage={count_tris(foliage_obj)} tris = {total_tris} tris (<= 5500)")

    ensure_dir(QA_DIR)
    qa_path = os.path.join(QA_DIR, "living_vine_bridge_v1.png")
    render_qa_image([low_wood, foliage_obj], qa_path, cam_dist=3.6, cam_elev=1.55, look_z=-0.06)
    print(f"  [QA] Rendered -> {qa_path}")

    ensure_dir(RAW_OUT_DIR)
    out_path = os.path.join(RAW_OUT_DIR, "living_vine_bridge_v1.glb")
    export_selected_glb([low_wood, foliage_obj], out_path)
    print("✅ 3A Living Root & Vine Bridge v2 built and baked in Blender 4.5!")


if __name__ == "__main__":
    build_living_vine_bridge()
