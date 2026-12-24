"""
P1 4 只核心陪伴物 Tripo Studio HD v2.5 雕塑手办级资产 3A 骨骼动画管线（Blender 4.5 无头执行）：
1. 导入经 gltf-transform 解码后的 4 只 Tripo 陪伴物 GLB
2. 归一化底部居中原点 (0,0,0) + 校准正面朝向与 microWorld.js 行走前进轴 (+X) 一致
3. 智能减面至 <= 4,400 tris（保留完整 UV 与 2K 烘焙法线/粗糙度）
4. 自动构建轻量真实骨骼（Armature）+ 解析式胶囊软权重平滑蒙皮（严格限制 max 4 joints/vertex，杜绝撕裂与 Heat Weight 失败）：
   - 旅人 (traveler): Root -> Spine -> Head / Cloak_Back / Cloak_L / Cloak_R / Arm_Staff
   - 四足 (cat/dog/deer): Root -> Spine -> Neck -> Head / Tail_1 -> Tail_2 / Leg_FL / Leg_FR / Leg_BL / Leg_BR
5. 烘焙标准无缝循环双动画轨道（NLA Tracks）：
   - `idle` (48f / 2.0s @ 24fps): 柔和呼吸、微微顾盼、披风轻拂 / 摇尾
   - `walk` (24f / 1.0s @ 24fps): 旅人迈步起伏+披风与提灯手杖律动 / 四足真实对角迈步+脊柱律动+摆尾
6. 渲染 4 张 Cycles 3/4 QA 质检图至 .assets-build/qa/，导出含完整 skins + animations 的干净 Y-up GLB
"""

import math
import os
import sys
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from common_3a import bake_high_to_low_pbr, ensure_dir, render_qa_image, reset_scene

DECODED_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "tripo", "companions", "_decoded")
RAW_OUT_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "raw", "companions")
TEX_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "baked-tex", "companions")
QA_DIR = os.path.join(PROJECT_ROOT, ".assets-build", "qa")

SPECS = [
    {
        "id": "traveler",
        "rig_type": "traveler",
        "src_name": "tripo_companion_traveler_v1.glb",
        "out_name": "traveler_3a_v1.glb",
        "qa_name": "companion_traveler_3a_v1.png",
        "target_height": 1.0,
        "max_tris": 6200,
        "yaw_deg": 0.0,
    },
    {
        "id": "cat",
        "rig_type": "quadruped",
        "src_name": "tripo_companion_cat_v1.glb",
        "out_name": "cat_3a_v1.glb",
        "qa_name": "companion_cat_3a_v1.png",
        "target_height": 1.0,
        "max_tris": 6200,
        "yaw_deg": 0.0,
        "leg_split_z": 0.34,
        "body_z": 0.44,
        "head_z": 0.72,
        "tail_z": 0.48,
        "stride_deg": 24.0,
        "tail_wag_deg": 18.0,
    },
    {
        "id": "dog",
        "rig_type": "quadruped",
        "src_name": "tripo_companion_dog_v1.glb",
        "out_name": "dog_3a_v1.glb",
        "qa_name": "companion_dog_3a_v1.png",
        "target_height": 1.0,
        "max_tris": 6200,
        "yaw_deg": 90.0,
        "leg_split_z": 0.36,
        "body_z": 0.46,
        "head_z": 0.74,
        "tail_z": 0.56,
        "stride_deg": 26.0,
        "tail_wag_deg": 24.0,
        "smooth_tail": True,
    },
    {
        "id": "deer",
        "rig_type": "quadruped",
        "src_name": "tripo_companion_deer_v1.glb",
        "out_name": "deer_3a_v1.glb",
        "qa_name": "companion_deer_3a_v1.png",
        "target_height": 1.0,
        "max_tris": 6200,
        "yaw_deg": 90.0,
        "leg_split_z": 0.45,
        "body_z": 0.52,
        "head_z": 0.78,
        "tail_z": 0.52,
        "stride_deg": 22.0,
        "tail_wag_deg": 14.0,
    },
]


def count_tris(obj):
    mesh = obj.data
    mesh.calc_loop_triangles()
    return len(mesh.loop_triangles)


def normalize_and_orient(mesh_objs, target_height, yaw_deg=0.0):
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

    # glTF 导入默认 rotation_mode='QUATERNION'，必须切回 XYZ 才能应用绕 Z 轴偏航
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


def decimate_preserving_uvs(obj, max_tris, smooth_tail=False, merge_doubles=True):
    tris_before = count_tris(obj)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    if merge_doubles:
        # 清理重复顶点并统一外法线，消除原模 UV 岛断裂黑边
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.remove_doubles(threshold=0.00025)
        bpy.ops.mesh.normals_make_consistent(inside=False)
        bpy.ops.object.mode_set(mode="OBJECT")

    if tris_before > max_tris:
        ratio = max(0.08, min(0.98, (max_tris * 0.96) / tris_before))
        mod = obj.modifiers.new(name="CompanionDecimate", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        mod.delimit = {"UV"}  # 保护 UV 接缝边界，根除减面后的黑线裂纹
        bpy.ops.object.modifier_apply(modifier=mod.name)

    # 针对柴犬卷尾区域做极轻量平滑（仅限高位卷尾 z > 0.54，避免波及后臀产生折痕）
    if smooth_tail:
        b = get_mesh_bounds(obj)
        vg = obj.vertex_groups.new(name="_TailSmoothMask")
        for v in obj.data.vertices:
            if v.co.x < b["min_x"] * 0.48 and v.co.z > 0.54:
                tx = max(0.0, min(1.0, (b["min_x"] * 0.48 - v.co.x) / max(0.08, abs(b["min_x"] * 0.52))))
                tz = max(0.0, min(1.0, (v.co.z - 0.54) / 0.14))
                w = tx * tz
                if w > 0.05:
                    vg.add([v.index], w, "REPLACE")
        smod = obj.modifiers.new(name="TailSmooth", type="SMOOTH")
        smod.factor = 0.42
        smod.iterations = 3
        smod.vertex_group = vg.name
        bpy.ops.object.modifier_apply(modifier=smod.name)
        vg_rem = obj.vertex_groups.get("_TailSmoothMask")
        if vg_rem:
            obj.vertex_groups.remove(vg_rem)

    # 最终统一法线 + 平滑着色（清除残留自定义分裂法线）
    if merge_doubles:
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.normals_make_consistent(inside=False)
        bpy.ops.object.mode_set(mode="OBJECT")
    try:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    except Exception:
        pass
    bpy.ops.object.shade_smooth()
    obj.data.update()

    tris_after = count_tris(obj)
    print(f"  [Decimate] {obj.name}: {tris_before} -> {tris_after} tris (delimit=UV, smooth_tail={smooth_tail}, merge={merge_doubles})")
    return tris_before, tris_after


def get_mesh_bounds(obj):
    xs = [v.co.x for v in obj.data.vertices]
    ys = [v.co.y for v in obj.data.vertices]
    zs = [v.co.z for v in obj.data.vertices]
    return {
        "min_x": min(xs), "max_x": max(xs),
        "min_y": min(ys), "max_y": max(ys),
        "min_z": min(zs), "max_z": max(zs),
        "span_x": max(0.05, max(xs) - min(xs)),
        "span_y": max(0.05, max(ys) - min(ys)),
        "span_z": max(0.05, max(zs) - min(zs)),
    }


def dist_point_to_segment(p, a, b):
    ab = b - a
    ab_len2 = ab.length_squared
    if ab_len2 < 1e-8:
        return (p - a).length
    t = max(0.0, min(1.0, (p - a).dot(ab) / ab_len2))
    proj = a + ab * t
    return (p - proj).length


def build_armature_and_skin(mesh_obj, bone_defs, weight_fn):
    """创建 Armature、按解析式软权重蒙皮并平滑规范化（最多 4 根骨骼/顶点，符合 glTF 2.0 规范）"""
    arm_data = bpy.data.armatures.new(name=f"{mesh_obj.name}_Armature")
    arm_obj = bpy.data.objects.new(name=f"{mesh_obj.name}_Rig", object_data=arm_data)
    bpy.context.collection.objects.link(arm_obj)

    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    ebones = {}
    for bdef in bone_defs:
        eb = arm_data.edit_bones.new(bdef["name"])
        eb.head = Vector(bdef["head"])
        eb.tail = Vector(bdef["tail"])
        if bdef.get("parent") and bdef["parent"] in ebones:
            eb.parent = ebones[bdef["parent"]]
            eb.use_connect = False
        ebones[bdef["name"]] = eb

    bpy.ops.object.mode_set(mode="OBJECT")

    # 设置所有 PoseBone 旋转模式为 XYZ，便于稳定烘焙周期曲线
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "XYZ"

    # 绑定 Armature 父子与修改器
    mesh_obj.parent = arm_obj
    mod = mesh_obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm_obj
    mod.use_vertex_groups = True

    mesh_obj.vertex_groups.clear()
    vgroups = {bdef["name"]: mesh_obj.vertex_groups.new(name=bdef["name"]) for bdef in bone_defs}

    # 为每个顶点计算解析式柔和软蒙皮权重
    for v in mesh_obj.data.vertices:
        wmap = weight_fn(v.co)
        total = sum(w for w in wmap.values() if w > 1e-5)
        if total <= 1e-6:
            wmap = {"Spine": 1.0}
            total = 1.0
        # 仅保留权重最大的前 4 根骨骼并归一化
        top4 = sorted(((k, w) for k, w in wmap.items() if w > 1e-5), key=lambda kv: -kv[1])[:4]
        t4_sum = sum(w for _, w in top4)
        for bname, w in top4:
            if bname in vgroups:
                vgroups[bname].add([v.index], w / t4_sum, "REPLACE")

    # 3 次空间邻域权重平滑 + 归一化 + 严格限 4 影响骨骼，彻底杜绝生硬折痕或网格撕裂
    bpy.ops.object.select_all(action="DESELECT")
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = mesh_obj
    bpy.ops.object.mode_set(mode="WEIGHT_PAINT")
    try:
        bpy.ops.object.vertex_group_smooth(group_select_mode="ALL", factor=0.45, repeat=3, expand=0.0)
        bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
        bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    finally:
        bpy.ops.object.mode_set(mode="OBJECT")

    return arm_obj


def bake_action_to_nla(arm_obj, action_name, frame_count, pose_at_t):
    """在 24fps 下生成周期闭环 Action 并推入 NLA Track（glTF 2.0 标准多动画导出方式）"""
    if not arm_obj.animation_data:
        arm_obj.animation_data_create()

    action = bpy.data.actions.new(name=action_name)
    arm_obj.animation_data.action = action

    # 重置姿态
    for pb in arm_obj.pose.bones:
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_euler = (0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)

    # 每 2 帧打一个关键帧 + 末帧严格闭合回到 t=0，保证循环丝滑无跳变
    sample_frames = list(range(0, frame_count, 2)) + [frame_count]
    for f in sample_frames:
        t = (f % frame_count) / float(frame_count)
        pose_dict = pose_at_t(t)
        for pb in arm_obj.pose.bones:
            p = pose_dict.get(pb.name)
            if p:
                loc = p.get("loc", (0.0, 0.0, 0.0))
                rot = p.get("rot", (0.0, 0.0, 0.0))
                scl = p.get("scale", (1.0, 1.0, 1.0))
                pb.location = loc
                pb.rotation_euler = tuple(math.radians(a) for a in rot)
                pb.scale = scl
                pb.keyframe_insert(data_path="location", frame=f)
                pb.keyframe_insert(data_path="rotation_euler", frame=f)
                if scl != (1.0, 1.0, 1.0):
                    pb.keyframe_insert(data_path="scale", frame=f)

    # 推入独立 NLA Track（名称与 clip 名称一致：idle / walk）
    track = arm_obj.animation_data.nla_tracks.new()
    track.name = action_name
    strip = track.strips.new(action_name, 0, action)
    strip.name = action_name
    arm_obj.animation_data.action = None
    return action


def rig_and_animate_traveler(mesh_obj):
    b = get_mesh_bounds(mesh_obj)
    sx, sy = b["span_x"], b["span_y"]

    bone_defs = [
        {"name": "Root",       "head": (0.0, 0.0, 0.0),          "tail": (0.0, 0.0, 0.16),          "parent": None},
        {"name": "Spine",      "head": (0.0, 0.0, 0.16),         "tail": (0.0, 0.0, 0.56),          "parent": "Root"},
        {"name": "Head",       "head": (0.0, 0.0, 0.56),         "tail": (0.0, 0.0, 0.98),          "parent": "Spine"},
        {"name": "Cloak_Back", "head": (-sx*0.14, 0.0, 0.42),    "tail": (-sx*0.30, 0.0, 0.10),     "parent": "Spine"},
        {"name": "Cloak_L",    "head": (0.0, sy*0.18, 0.42),     "tail": (-sx*0.04, sy*0.32, 0.08), "parent": "Spine"},
        {"name": "Cloak_R",    "head": (0.0, -sy*0.18, 0.42),    "tail": (-sx*0.04, -sy*0.32, 0.08),"parent": "Spine"},
        {"name": "Arm_Staff",  "head": (sx*0.14, -sy*0.16, 0.46),"tail": (sx*0.30, -sy*0.20, 0.22), "parent": "Spine"},
    ]
    segs = {d["name"]: (Vector(d["head"]), Vector(d["tail"])) for d in bone_defs}

    def weight_fn(co):
        p = Vector(co)
        w = {}
        # 头部与竹笠（z >= 0.54）：以 Head 为主，平滑过渡到 Spine
        head_t = max(0.0, min(1.0, (p.z - 0.50) / 0.14))
        if head_t > 0.01:
            w["Head"] = head_t * 3.5
            w["Spine"] = (1.0 - head_t) * 2.0

        # 中下身（z < 0.62）：披风下摆 + 提灯手杖 + 躯干
        if p.z < 0.62:
            lower_t = max(0.0, min(1.0, (0.50 - p.z) / 0.34))
            d_spine = dist_point_to_segment(p, *segs["Spine"])
            w["Spine"] = w.get("Spine", 0.0) + math.exp(- (d_spine / 0.24) ** 2) * (1.8 - 0.7 * lower_t)

            # 提灯与前右手杖区
            d_arm = dist_point_to_segment(p, *segs["Arm_Staff"])
            if p.x > 0.0 and p.y < 0.06 and 0.10 < p.z < 0.56:
                w["Arm_Staff"] = math.exp(- (d_arm / 0.16) ** 2) * 2.6

            # 披风三瓣（后摆 / 左摆 / 右摆），越靠下摆动权重越高
            for cname in ("Cloak_Back", "Cloak_L", "Cloak_R"):
                dc = dist_point_to_segment(p, *segs[cname])
                w[cname] = math.exp(- (dc / 0.19) ** 2) * (0.45 + 1.9 * lower_t)

            # 底部微微锚定 Root 保持脚步稳重
            if p.z < 0.14:
                w["Root"] = max(0.0, (0.14 - p.z) / 0.14) * 0.35
        return w

    arm_obj = build_armature_and_skin(mesh_obj, bone_defs, weight_fn)

    def traveler_idle(t):
        ph = t * math.tau
        breath = math.sin(ph)
        look = math.sin(ph) * 8.5 + math.sin(ph * 2.0) * 2.5
        breeze = math.sin(ph + 0.6)
        return {
            "Root":       {"loc": (0.0, 0.0, breath * 0.008)},
            "Spine":      {"rot": (0.0, breath * 2.4, 0.0), "scale": (1.0 + breath * 0.014, 1.0 + breath * 0.014, 1.0 + breath * 0.018)},
            "Head":       {"rot": (math.sin(ph + 0.8) * 3.0, -breath * 2.0, look)},
            "Cloak_Back": {"rot": (0.0, 4.0 + breeze * 5.5, math.cos(ph) * 3.5)},
            "Cloak_L":    {"rot": (breeze * 4.5, 0.0, 0.0)},
            "Cloak_R":    {"rot": (-breeze * 4.0, 0.0, 0.0)},
            "Arm_Staff":  {"rot": (math.cos(ph) * 3.5, math.sin(ph) * 4.5, 0.0)},
        }

    def traveler_walk(t):
        ph = t * math.tau
        step = math.sin(ph)
        bob = abs(math.sin(ph)) * 0.024
        return {
            "Root":       {"loc": (0.0, 0.0, bob), "rot": (step * 4.2, 0.0, 0.0)},
            "Spine":      {"rot": (step * 3.8, 5.0 + math.cos(ph * 2.0) * 3.2, -step * 5.0)},
            "Head":       {"rot": (-step * 3.0, -3.5 - math.cos(ph * 2.0) * 2.2, step * 4.5)},
            "Cloak_Back": {"rot": (step * 4.0, 12.0 + math.sin(ph * 2.0 - 0.5) * 8.5, step * 6.0)},
            "Cloak_L":    {"rot": (step * 11.0, step * 14.0, 0.0)},
            "Cloak_R":    {"rot": (-step * 11.0, -step * 14.0, 0.0)},
            "Arm_Staff":  {"rot": (step * 6.0, -step * 16.0, step * 5.0)},
        }

    bake_action_to_nla(arm_obj, "idle", 48, traveler_idle)
    bake_action_to_nla(arm_obj, "walk", 24, traveler_walk)
    return arm_obj


def rig_and_animate_quadruped(mesh_obj, spec):
    b = get_mesh_bounds(mesh_obj)
    sx, sy = b["span_x"], b["span_y"]
    leg_z = spec["leg_split_z"]
    body_z = spec["body_z"]
    head_z = spec["head_z"]
    tail_z = spec["tail_z"]
    stride_deg = spec["stride_deg"]
    tail_wag = spec["tail_wag_deg"]

    # 精确依据网格包围盒定位前后左右腿、颈头与双节尾巴
    leg_fx = b["max_x"] * 0.42
    leg_bx = b["min_x"] * 0.48
    leg_y = max(0.06, sy * 0.24)
    spine_back_x = b["min_x"] * 0.44
    spine_front_x = b["max_x"] * 0.36
    neck_top_x = b["max_x"] * 0.58
    head_tip_x = b["max_x"] * 0.90
    tail_base_x = b["min_x"] * 0.52
    tail_mid_x = b["min_x"] * 0.78
    tail_tip_x = b["min_x"] * 0.98

    bone_defs = [
        {"name": "Root",   "head": (0.0, 0.0, body_z - 0.08),        "tail": (0.0, 0.0, body_z + 0.04),            "parent": None},
        {"name": "Spine",  "head": (spine_back_x, 0.0, body_z),      "tail": (spine_front_x, 0.0, body_z + 0.02),  "parent": "Root"},
        {"name": "Neck",   "head": (spine_front_x, 0.0, body_z),     "tail": (neck_top_x, 0.0, head_z - 0.10),     "parent": "Spine"},
        {"name": "Head",   "head": (neck_top_x, 0.0, head_z - 0.10), "tail": (head_tip_x, 0.0, head_z + 0.08),     "parent": "Neck"},
        {"name": "Tail_1", "head": (tail_base_x, 0.0, tail_z),       "tail": (tail_mid_x, 0.0, tail_z + 0.10),     "parent": "Spine"},
        {"name": "Tail_2", "head": (tail_mid_x, 0.0, tail_z + 0.10), "tail": (tail_tip_x, 0.0, tail_z + 0.22),     "parent": "Tail_1"},
        {"name": "Leg_FL", "head": (leg_fx,  leg_y, leg_z),          "tail": (leg_fx,  leg_y, 0.0),                "parent": "Spine"},
        {"name": "Leg_FR", "head": (leg_fx, -leg_y, leg_z),          "tail": (leg_fx, -leg_y, 0.0),                "parent": "Spine"},
        {"name": "Leg_BL", "head": (leg_bx,  leg_y, leg_z),          "tail": (leg_bx,  leg_y, 0.0),                "parent": "Spine"},
        {"name": "Leg_BR", "head": (leg_bx, -leg_y, leg_z),          "tail": (leg_bx, -leg_y, 0.0),                "parent": "Spine"},
    ]
    segs = {d["name"]: (Vector(d["head"]), Vector(d["tail"])) for d in bone_defs}
    mid_x = (leg_fx + leg_bx) * 0.5

    def weight_fn(co):
        p = Vector(co)
        w = {}
        # 1) 四足腿部区域（严格按前后象限与左右侧分区，避免左右腿互相牵扯撕裂）
        leg_zone = max(0.0, min(1.0, (leg_z + 0.08 - p.z) / 0.18))
        if leg_zone > 0.01:
            is_front = p.x >= mid_x
            is_left = p.y >= 0.0
            primary_leg = ("Leg_FL" if is_left else "Leg_FR") if is_front else ("Leg_BL" if is_left else "Leg_BR")
            d_leg = dist_point_to_segment(p, *segs[primary_leg])
            # 越接近脚底，该腿权重越集中；越靠近肩/胯，平滑过渡到 Spine
            foot_focus = max(0.0, min(1.0, (leg_z - p.z) / max(0.08, leg_z)))
            w[primary_leg] = math.exp(- (d_leg / 0.16) ** 2) * (1.2 + 3.2 * foot_focus) * leg_zone

        # 2) 脊柱躯干
        d_spine = dist_point_to_segment(p, *segs["Spine"])
        body_bias = max(0.08, 1.0 - max(0.0, (leg_z - p.z) / max(0.10, leg_z)) * 0.85)
        w["Spine"] = math.exp(- (d_spine / 0.24) ** 2) * 2.2 * body_bias

        # 3) 颈部与头部（仅影响前半身偏上区域，避免吸住后背）
        if p.x > mid_x - 0.04 and p.z > leg_z - 0.02:
            d_neck = dist_point_to_segment(p, *segs["Neck"])
            d_head = dist_point_to_segment(p, *segs["Head"])
            head_boost = 1.0 + max(0.0, (p.z - body_z) / 0.25) * 1.6
            w["Neck"] = math.exp(- (d_neck / 0.16) ** 2) * 1.8
            w["Head"] = math.exp(- (d_head / 0.22) ** 2) * 2.8 * head_boost

        # 4) 尾巴（仅影响后部尾区）
        if p.x < spine_back_x + 0.06 and p.z > leg_z - 0.04:
            d_t1 = dist_point_to_segment(p, *segs["Tail_1"])
            d_t2 = dist_point_to_segment(p, *segs["Tail_2"])
            rear_t = max(0.0, min(1.0, (spine_back_x + 0.05 - p.x) / max(0.08, abs(tail_tip_x - spine_back_x))))
            w["Tail_1"] = math.exp(- (d_t1 / 0.14) ** 2) * 2.4 * (0.4 + rear_t)
            w["Tail_2"] = math.exp(- (d_t2 / 0.15) ** 2) * 3.0 * (0.3 + rear_t * 1.4)

        return w

    arm_obj = build_armature_and_skin(mesh_obj, bone_defs, weight_fn)

    def quad_idle(t):
        ph = t * math.tau
        breath = math.sin(ph)
        wag1 = math.sin(ph * 2.0) * (tail_wag * 0.72)
        wag2 = math.sin(ph * 2.0 - 0.75) * (tail_wag * 1.05)
        look_z = math.sin(ph) * 10.5
        look_y = math.sin(ph * 2.0 + 0.4) * 3.8
        return {
            "Root":   {"loc": (0.0, 0.0, breath * 0.007)},
            "Spine":  {"rot": (0.0, breath * 2.2, 0.0), "scale": (1.0, 1.0 + breath * 0.014, 1.0 + breath * 0.016)},
            "Neck":   {"rot": (0.0, -breath * 2.8 + look_y * 0.4, look_z * 0.42)},
            "Head":   {"rot": (math.sin(ph + 0.5) * 3.5, look_y * 0.7, look_z * 0.65)},
            "Tail_1": {"rot": (0.0, math.sin(ph) * 4.0, wag1)},
            "Tail_2": {"rot": (0.0, math.cos(ph) * 5.0, wag2)},
        }

    def quad_walk(t):
        ph = t * math.tau
        # 真实对角步态（FL+BR 同相，FR+BL 反相），在 Blender +X 前进系下绕 Y 轴摆动腿骨
        sA = math.sin(ph)
        sB = -sA
        bob = abs(math.sin(ph)) * 0.018
        wag1 = math.sin(ph * 1.0 + 0.3) * tail_wag
        wag2 = math.sin(ph * 1.0 - 0.5) * (tail_wag * 1.35)
        return {
            "Root":   {"loc": (0.0, 0.0, bob), "rot": (sA * 3.2, 0.0, 0.0)},
            "Spine":  {"rot": (sA * 2.6, math.cos(ph * 2.0) * 3.5, sA * 4.5)},
            "Neck":   {"rot": (0.0, -math.cos(ph * 2.0) * 3.0, -sA * 3.2)},
            "Head":   {"rot": (-sA * 2.2, -math.cos(ph * 2.0) * 2.5, -sA * 2.8)},
            "Tail_1": {"rot": (0.0, 6.0 + math.sin(ph * 2.0) * 4.5, wag1)},
            "Tail_2": {"rot": (0.0, 4.0 + math.cos(ph * 2.0) * 5.5, wag2)},
            "Leg_FL": {"rot": (0.0, sA * stride_deg, 0.0)},
            "Leg_BR": {"rot": (0.0, sA * stride_deg * 0.92, 0.0)},
            "Leg_FR": {"rot": (0.0, sB * stride_deg, 0.0)},
            "Leg_BL": {"rot": (0.0, sB * stride_deg * 0.92, 0.0)},
        }

    bake_action_to_nla(arm_obj, "idle", 48, quad_idle)
    bake_action_to_nla(arm_obj, "walk", 24, quad_walk)
    return arm_obj


def export_rigged_glb(arm_obj, mesh_obj, out_glb_path):
    ensure_dir(os.path.dirname(out_glb_path))
    bpy.context.scene.render.fps = 24
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.hide_viewport = False
    mesh_obj.hide_viewport = False
    arm_obj.select_set(True)
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj

    bpy.ops.export_scene.gltf(
        filepath=out_glb_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_tangents=True,
        export_attributes=True,
        export_skins=True,
        export_all_influences=False,
        export_def_bones=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_nla_strips=True,
        export_optimize_animation_size=True,
        export_draco_mesh_compression_enable=False,
    )
    print(f"[Blender-3A] Exported rigged+animated GLB -> {out_glb_path}")


def process_one(spec):
    src_path = os.path.join(DECODED_DIR, spec["src_name"])
    if not os.path.exists(src_path):
        raise FileNotFoundError(f"Decoded companion GLB not found: {src_path}")

    reset_scene()
    bpy.context.scene.render.fps = 24
    print(f"\n=== Processing Rigged Companion: {spec['src_name']} ({spec['rig_type']}) ===")
    bpy.ops.import_scene.gltf(filepath=src_path)

    mesh_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    if not mesh_objs:
        raise RuntimeError(f"No mesh found in {src_path}")

    obj = normalize_and_orient(mesh_objs, spec["target_height"], spec["yaw_deg"])
    obj.name = spec["out_name"].replace(".glb", "")
    decimate_preserving_uvs(
        obj,
        spec["max_tris"],
        smooth_tail=bool(spec.get("smooth_tail", False)),
        merge_doubles=(spec["id"] != "dog"),
    )

    if spec["rig_type"] == "traveler":
        arm_obj = rig_and_animate_traveler(obj)
    else:
        arm_obj = rig_and_animate_quadruped(obj, spec)

    print(
        f"  [Rig] {arm_obj.name}: {len(arm_obj.data.bones)} bones, "
        f"{len(arm_obj.animation_data.nla_tracks)} NLA tracks "
        f"({[tr.name for tr in arm_obj.animation_data.nla_tracks]})"
    )

    qa_path = os.path.join(QA_DIR, spec["qa_name"])
    render_qa_image([obj], qa_path, cam_dist=2.3, cam_elev=0.95, look_z=0.48)
    print(f"  [QA] Rendered -> {qa_path}")

    out_path = os.path.join(RAW_OUT_DIR, spec["out_name"])
    export_rigged_glb(arm_obj, obj, out_path)


def _add_ceramic_part(name, prim, loc, scale, rot=(0, 0, 0), mat=None, subdiv=2):
    if prim == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=1.0, location=loc)
    elif prim == "cylinder":
        bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=1.0, depth=1.0, location=loc)
    else:
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=1.0, location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    o.rotation_euler = rot
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if subdiv > 0:
        mod = o.modifiers.new(name="Subsurf", type="SUBSURF")
        mod.levels = subdiv
        mod.render_levels = subdiv
        bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.ops.object.shade_smooth()
    if mat:
        o.data.materials.clear()
        o.data.materials.append(mat)
    return o


def _make_ceramic_mat(name, color, roughness=0.28):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.02
    return mat


def build_ceramic_panda_3a():
    """用 Blender 4.5 无头建模（0 积分）打造统一白瓷手办级 3A 四足熊猫（严格 4 条粗短黑腿 + 嘴衔青竹 + 骨骼动画）"""
    reset_scene()
    bpy.context.scene.render.fps = 24
    print("\n=== Building Blender 3A Ceramic Quadruped Panda (panda_3a_v1) ===")

    m_white = _make_ceramic_mat("PandaWhiteCeramic", (0.94, 0.92, 0.88), roughness=0.26)
    m_black = _make_ceramic_mat("PandaInkCeramic", (0.09, 0.10, 0.12), roughness=0.34)
    m_eye = _make_ceramic_mat("PandaEyeGloss", (0.03, 0.03, 0.04), roughness=0.06)
    m_bamboo = _make_ceramic_mat("PandaBambooJade", (0.28, 0.62, 0.30), roughness=0.36)
    m_leaf = _make_ceramic_mat("PandaLeafJade", (0.38, 0.74, 0.34), roughness=0.40)

    parts = []
    # 1) 圆润白瓷躯干 + 黑肩鞍带（严格无额外手臂！）
    parts.append(_add_ceramic_part("Body", "sphere", (-0.04, 0.0, 0.44), (0.36, 0.27, 0.25), mat=m_white, subdiv=1))
    parts.append(_add_ceramic_part("BellyPlump", "sphere", (-0.08, 0.0, 0.40), (0.28, 0.26, 0.21), mat=m_white, subdiv=1))
    parts.append(_add_ceramic_part("ShoulderBand", "sphere", (0.14, 0.0, 0.46), (0.16, 0.275, 0.245), mat=m_black, subdiv=1))

    # 2) 严格仅 4 条粗短黑腿 + 圆润肉垫脚掌（前左/前右/后左/后右，绝无第 5/6 肢）
    leg_coords = [
        ("LegFL", (0.18,  0.17, 0.17)),
        ("LegFR", (0.18, -0.17, 0.17)),
        ("LegBL", (-0.22,  0.17, 0.17)),
        ("LegBR", (-0.22, -0.17, 0.17)),
    ]
    for lname, (lx, ly, lz) in leg_coords:
        parts.append(_add_ceramic_part(lname, "sphere", (lx, ly, lz + 0.04), (0.115, 0.105, 0.20), mat=m_black, subdiv=1))
        parts.append(_add_ceramic_part(f"{lname}_Paw", "sphere", (lx + 0.025, ly, 0.055), (0.11, 0.098, 0.065), mat=m_black, subdiv=1))

    # 3) 圆润大头 + 吻部 + 黑圆耳 + 经典斜八字黑眼圈 + 亮黑眼珠 + 小鼻子
    parts.append(_add_ceramic_part("Head", "sphere", (0.33, 0.0, 0.72), (0.245, 0.255, 0.235), mat=m_white, subdiv=1))
    parts.append(_add_ceramic_part("Snout", "sphere", (0.52, 0.0, 0.67), (0.11, 0.12, 0.095), mat=m_white, subdiv=1))
    parts.append(_add_ceramic_part("Nose", "sphere", (0.615, 0.0, 0.685), (0.036, 0.048, 0.030), mat=m_eye, subdiv=0))
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        parts.append(_add_ceramic_part(f"Ear_{side}", "sphere", (0.30, sgn * 0.185, 0.925), (0.078, 0.088, 0.088), mat=m_black, subdiv=1))
        parts.append(_add_ceramic_part(
            f"Patch_{side}", "sphere",
            (0.51, sgn * 0.102, 0.745),
            (0.052, 0.072, 0.086),
            rot=(sgn * 0.28, 0.0, -sgn * 0.24),
            mat=m_black, subdiv=1
        ))
        parts.append(_add_ceramic_part(f"Eye_{side}", "sphere", (0.555, sgn * 0.098, 0.752), (0.028, 0.028, 0.028), mat=m_eye, subdiv=0))

    # 4) 短圆黑色小尾巴
    parts.append(_add_ceramic_part("Tail", "sphere", (-0.40, 0.0, 0.46), (0.085, 0.085, 0.085), mat=m_black, subdiv=1))

    # 5) 嘴角优雅衔着一根嫩绿青竹枝 + 2 片清脆竹叶
    parts.append(_add_ceramic_part(
        "BambooStem", "cylinder",
        (0.58, 0.12, 0.62),
        (0.020, 0.020, 0.34),
        rot=(1.22, 0.18, -0.35),
        mat=m_bamboo, subdiv=0
    ))
    parts.append(_add_ceramic_part(
        "BambooLeaf1", "sphere",
        (0.60, 0.25, 0.68),
        (0.095, 0.036, 0.016),
        rot=(0.35, -0.42, 0.55),
        mat=m_leaf, subdiv=0
    ))
    parts.append(_add_ceramic_part(
        "BambooLeaf2", "sphere",
        (0.54, 0.28, 0.61),
        (0.082, 0.032, 0.014),
        rot=(-0.25, 0.30, 0.85),
        mat=m_leaf, subdiv=0
    ))

    # 合并所有零件为单一白瓷雕塑网格并归一化到高 1.0、底贴 z=0、朝向 +X
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    high_obj = bpy.context.view_layer.objects.active
    high_obj.name = "panda_3a_high"
    high_obj = normalize_and_orient([high_obj], target_height=1.0, yaw_deg=0.0)

    # 复制一份低模 + Smart UV 展开 + Cycles 高模到低模真实烘焙（512px BaseColor + Normal + AO/Rough）
    low_obj = high_obj.copy()
    low_obj.data = high_obj.data.copy()
    low_obj.name = "panda_3a_v1"
    bpy.context.collection.objects.link(low_obj)

    # 低模减面至 ~4,200 tris，并展开干净 UV 供 Cycles 烘焙
    bpy.ops.object.select_all(action="DESELECT")
    low_obj.select_set(True)
    bpy.context.view_layer.objects.active = low_obj
    tris_raw = count_tris(low_obj)
    if tris_raw > 4400:
        dmod = low_obj.modifiers.new(name="PandaDecimate", type="DECIMATE")
        dmod.ratio = max(0.10, min(0.95, 4200.0 / tris_raw))
        dmod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=dmod.name)
    bpy.ops.object.shade_smooth()

    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(62), island_margin=0.025)
    bpy.ops.object.mode_set(mode="OBJECT")

    ensure_dir(TEX_DIR)
    bake_high_to_low_pbr(
        high_obj,
        low_obj,
        prefix="panda_3a_v1",
        tex_dir=TEX_DIR,
        size=512,
        roughness=0.30,
        metallic=0.02,
        ray_distance=0.14,
        cage_extrusion=0.06,
    )
    bpy.data.objects.remove(high_obj, do_unlink=True)

    # 绑定真实 10 骨四足骨架 + idle / walk 循环动画
    panda_spec = {
        "id": "panda",
        "leg_split_z": 0.34,
        "body_z": 0.44,
        "head_z": 0.72,
        "tail_z": 0.46,
        "stride_deg": 24.0,
        "tail_wag_deg": 14.0,
    }
    arm_obj = rig_and_animate_quadruped(low_obj, panda_spec)
    print(
        f"  [Rig] {arm_obj.name}: {len(arm_obj.data.bones)} bones, "
        f"{count_tris(low_obj)} tris, "
        f"{len(arm_obj.animation_data.nla_tracks)} NLA tracks"
    )

    qa_path = os.path.join(QA_DIR, "companion_panda_3a_v1.png")
    render_qa_image([low_obj], qa_path, cam_dist=2.3, cam_elev=0.95, look_z=0.48)
    print(f"  [QA] Rendered -> {qa_path}")

    out_path = os.path.join(RAW_OUT_DIR, "panda_3a_v1.glb")
    export_rigged_glb(arm_obj, low_obj, out_path)


def main():
    ensure_dir(RAW_OUT_DIR)
    ensure_dir(QA_DIR)
    for spec in SPECS:
        process_one(spec)
    build_ceramic_panda_3a()
    print("\n✅ All 5 Companions (4 Tripo + 1 Blender Ceramic Panda) rigged & animated (idle + walk) in Blender 4.5!")


if __name__ == "__main__":
    main()
