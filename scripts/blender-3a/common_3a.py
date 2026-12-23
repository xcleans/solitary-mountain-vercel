"""
Blender 4.5 LTS 3A 建模、Cycles 高模到低模烘焙（Normal / AO / BaseColor+ORM）与多角度 QA 质检工具库
"""

import math
import os
import bpy
import bmesh
from mathutils import Vector, noise


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 16
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 2
    scene.cycles.diffuse_bounces = 1
    scene.cycles.glossy_bounces = 1
    scene.cycles.bake_type = "NORMAL"
    scene.render.bake.use_pass_direct = False
    scene.render.bake.use_pass_indirect = False
    scene.render.bake.use_pass_color = True
    scene.render.bake.margin = 4


def ensure_dir(path):
    os.makedirs(path, exist_ok=True)


def set_smooth_shading(obj):
    if not obj or obj.type != "MESH":
        return
    mesh = obj.data
    for poly in mesh.polygons:
        poly.use_smooth = True


def add_bevel(obj, width=0.008, segments=2):
    mod = obj.modifiers.new(name="Bevel3A", type="BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(30)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def smart_uv_unwrap(obj, angle_limit=60.0, island_margin=0.02):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle_limit), island_margin=island_margin)
    bpy.ops.object.mode_set(mode="OBJECT")


def planar_top_uv_unwrap(obj, extent=2.7):
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            v = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            u = max(0.01, min(0.99, (v.x / (extent * 2.0)) + 0.5))
            w = max(0.01, min(0.99, (v.y / (extent * 2.0)) + 0.5))
            uv_layer[loop_idx].uv = (u, w)


def make_image(name, size, is_data=False):
    img = bpy.data.images.new(name=name, width=size, height=size, alpha=False)
    img.colorspace_settings.name = "Non-Color" if is_data else "sRGB"
    return img


def _bake_pass(high_obj, low_obj, img, bake_type, ray_distance=0.35, cage_extrusion=0.18):
    mat = low_obj.data.materials[0]
    nt = mat.node_tree
    img_node = nt.nodes.new("ShaderNodeTexImage")
    img_node.image = img
    nt.nodes.active = img_node

    bpy.ops.object.select_all(action="DESELECT")
    high_obj.select_set(True)
    low_obj.select_set(True)
    bpy.context.view_layer.objects.active = low_obj

    scene = bpy.context.scene
    scene.render.bake.use_selected_to_active = True
    scene.render.bake.cage_extrusion = cage_extrusion
    scene.render.bake.max_ray_distance = ray_distance
    scene.render.bake.margin = 4

    if bake_type == "NORMAL":
        scene.render.bake.normal_space = "TANGENT"
        bpy.ops.object.bake(type="NORMAL")
    elif bake_type == "AO":
        bpy.ops.object.bake(type="AO")
    elif bake_type == "DIFFUSE":
        scene.render.bake.use_pass_direct = False
        scene.render.bake.use_pass_indirect = False
        scene.render.bake.use_pass_color = True
        bpy.ops.object.bake(type="DIFFUSE")

    nt.nodes.remove(img_node)


def bake_high_to_low_pbr(high_obj, low_obj, prefix, tex_dir, size=512, roughness=0.78, metallic=0.04, ray_distance=0.45, cage_extrusion=0.22):
    """Cycles 真实高模到低模烘焙：切线空间 Normal + AO + BaseColor，并组装标准 glTF 2.0 PBR 材质"""
    ensure_dir(tex_dir)

    # 给低模挂载临时烘焙材质
    bake_mat = bpy.data.materials.new(name=f"{prefix}_PBR")
    bake_mat.use_nodes = True
    low_obj.data.materials.clear()
    low_obj.data.materials.append(bake_mat)

    img_col = make_image(f"{prefix}_basecolor", size, is_data=False)
    img_nor = make_image(f"{prefix}_normal", size, is_data=True)
    img_ao = make_image(f"{prefix}_ao", size, is_data=True)

    _bake_pass(high_obj, low_obj, img_col, "DIFFUSE", ray_distance, cage_extrusion)
    _bake_pass(high_obj, low_obj, img_nor, "NORMAL", ray_distance, cage_extrusion)
    _bake_pass(high_obj, low_obj, img_ao, "AO", ray_distance, cage_extrusion)

    # 打包 ORM 贴图：R=AO, G=Roughness(微调制), B=Metallic（符合 glTF 2.0 occlusionTexture + metallicRoughnessTexture 规范）
    img_orm = make_image(f"{prefix}_orm", size, is_data=True)
    ao_px = list(img_ao.pixels)
    orm_px = [0.0] * len(ao_px)
    for i in range(0, len(ao_px), 4):
        ao_v = ao_px[i]
        # 凹陷缝隙略增粗糙度，凸起岩棱略减粗糙度以增强 3A 层次
        r_v = max(0.25, min(0.96, roughness + (0.6 - ao_v) * 0.16))
        orm_px[i] = ao_v
        orm_px[i + 1] = r_v
        orm_px[i + 2] = metallic
        orm_px[i + 3] = 1.0
    img_orm.pixels.foreach_set(orm_px)

    col_path = os.path.join(tex_dir, f"{prefix}_basecolor.png")
    nor_path = os.path.join(tex_dir, f"{prefix}_normal.png")
    orm_path = os.path.join(tex_dir, f"{prefix}_orm.png")
    img_col.filepath_raw = col_path
    img_col.file_format = "PNG"
    img_col.save()
    img_nor.filepath_raw = nor_path
    img_nor.file_format = "PNG"
    img_nor.save()
    img_orm.filepath_raw = orm_path
    img_orm.file_format = "PNG"
    img_orm.save()

    # 构建标准 glTF 2.0 Principled BSDF 节点网络
    nt = bake_mat.node_tree
    nt.nodes.clear()
    out_node = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    tex_col = nt.nodes.new("ShaderNodeTexImage")
    tex_col.image = bpy.data.images.load(col_path)
    tex_col.image.colorspace_settings.name = "sRGB"
    nt.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])

    tex_nor = nt.nodes.new("ShaderNodeTexImage")
    tex_nor.image = bpy.data.images.load(nor_path)
    tex_nor.image.colorspace_settings.name = "Non-Color"
    nor_map = nt.nodes.new("ShaderNodeNormalMap")
    nor_map.inputs["Strength"].default_value = 1.15
    nt.links.new(tex_nor.outputs["Color"], nor_map.inputs["Color"])
    nt.links.new(nor_map.outputs["Normal"], bsdf.inputs["Normal"])

    tex_orm = nt.nodes.new("ShaderNodeTexImage")
    tex_orm.image = bpy.data.images.load(orm_path)
    tex_orm.image.colorspace_settings.name = "Non-Color"
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(tex_orm.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    # glTF 2.0 规范的 Occlusion 输入节点组（Blender glTF 导出器自动识别 glTF Material Output -> Occlusion）
    gltf_ng = bpy.data.node_groups.get("glTF Settings") or bpy.data.node_groups.new("glTF Settings", "ShaderNodeTree")
    if "Occlusion" not in [i.name for i in gltf_ng.interface.items_tree]:
        gltf_ng.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    gltf_node = nt.nodes.new("ShaderNodeGroup")
    gltf_node.node_tree = gltf_ng
    nt.links.new(sep.outputs["Red"], gltf_node.inputs["Occlusion"])

    # 隐藏高模以免进入导出或渲染
    high_obj.hide_render = True
    high_obj.hide_viewport = True
    return bake_mat


def render_qa_image(objs, qa_png_path, cam_dist=5.2, cam_elev=2.3, look_z=0.55):
    """渲染单资产 Cycles 3/4 英雄视角 QA 质检图，便于直接人工/视觉核验"""
    ensure_dir(os.path.dirname(qa_png_path))
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 20
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 640
    scene.render.resolution_y = 400
    scene.render.filepath = qa_png_path
    scene.render.image_settings.file_format = "PNG"

    # 深空暮蓝背景环境光
    world = bpy.data.worlds.new("QAWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.04, 0.08, 0.14, 1.0)
        bg.inputs["Strength"].default_value = 0.85

    # 三点布光（暖阳主光 + 天青辅光 + 轮廓逆光）
    lights = []
    for name, loc, energy, color in [
        ("KeySun", (4.5, -4.0, 5.5), 4.2, (1.0, 0.93, 0.82)),
        ("FillSky", (-4.5, -2.5, 3.0), 1.4, (0.62, 0.80, 1.0)),
        ("RimLight", (-2.0, 5.0, 3.2), 2.4, (0.82, 0.94, 1.0)),
    ]:
        ldata = bpy.data.lights.new(name=name, type="SUN")
        ldata.energy = energy
        ldata.color = color
        lobj = bpy.data.objects.new(name=name, object_data=ldata)
        lobj.location = loc
        direction = Vector((0, 0, look_z)) - Vector(loc)
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        bpy.context.collection.objects.link(lobj)
        lights.append(lobj)

    cam_data = bpy.data.cameras.new("QACam")
    cam_data.lens = 46
    cam_obj = bpy.data.objects.new("QACam", cam_data)
    cam_obj.location = (cam_dist * 0.78, -cam_dist * 0.65, cam_elev)
    direction = Vector((0, 0, look_z)) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    bpy.ops.render.render(write_still=True)

    # 清理临时灯光和相机，防止污染 GLB 导出
    bpy.data.objects.remove(cam_obj, do_unlink=True)
    for l in lights:
        bpy.data.objects.remove(l, do_unlink=True)


def export_selected_glb(objs, out_glb_path):
    ensure_dir(os.path.dirname(out_glb_path))
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.hide_viewport = False
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(
        filepath=out_glb_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_tangents=True,
        export_attributes=True,
        export_draco_mesh_compression_enable=False,
    )
    print(f"[Blender-3A] Exported raw GLB -> {out_glb_path}")
