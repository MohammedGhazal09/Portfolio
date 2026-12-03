"""Hero jacaranda (reduced from 3.9M tris) -> .cache/tree.blend, plus a billboard atlas of distant trees."""
import bpy, os, sys, math
import numpy as np
from mathutils import Vector, Matrix
sys.path.insert(0, os.path.dirname(__file__))
import light
ROOT = light.ROOT
rng = np.random.default_rng(3)

def load(k):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=f"{ROOT}/src/{k}/{k}.gltf")
    o = next(o for o in bpy.context.scene.objects if o.type == "MESH")
    w = o.matrix_world.copy(); o.parent = None; o.data.transform(w); o.matrix_world = Matrix()
    for x in [x for x in bpy.context.scene.objects if x != o]: bpy.data.objects.remove(x)
    return o

def islands(me):
    e = np.empty(len(me.edges) * 2, np.int32); me.edges.foreach_get("vertices", e); e = e.reshape(-1, 2)
    lab = np.arange(len(me.vertices))
    while True:
        old = lab.copy(); m = np.minimum(lab[e[:, 0]], lab[e[:, 1]])
        np.minimum.at(lab, e[:, 0], m); np.minimum.at(lab, e[:, 1], m); lab = lab[lab]
        if (lab == old).all(): return np.unique(lab, return_inverse=True)[1]

def blossom(m):
    nt = m.node_tree; b = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"); src = b.inputs["Base Color"].links[0].from_socket
    bw = nt.nodes.new("ShaderNodeRGBToBW"); mx = nt.nodes.new("ShaderNodeMix"); mx.data_type = "RGBA"; mx.blend_type = "MULTIPLY"; mx.inputs["Factor"].default_value = 1
    nt.links.new(src, bw.inputs[0]); nt.links.new(bw.outputs[0], mx.inputs[6]); mx.inputs[7].default_value = (2.6, 1.5, 4.6, 1); nt.links.new(mx.outputs[2], b.inputs["Base Color"])

if "impostors" in sys.argv:
    for i, k in enumerate(("tree_small_02", "island_tree_01", "island_tree_02", "jacaranda_tree")):
        o = load(k); s = bpy.context.scene; light.setup("day"); light.cycles(160)
        for m in o.data.materials:
            b = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if b and "leaves" in m.name:
                b.inputs["Transmission Weight"].default_value = 0
                b.inputs["Roughness"].default_value = .7
                if k == "jacaranda_tree": blossom(m)
        c = [Vector(v) for v in o.bound_box]; mn = Vector([min(p[a] for p in c) for a in range(3)]); mx = Vector([max(p[a] for p in c) for a in range(3)])
        h = max(mx.z - mn.z, mx.x - mn.x) * 1.02
        g = bpy.data.meshes.new("g"); g.from_pydata([(-300, -300, 0), (300, -300, 0), (300, 300, 0), (-300, 300, 0)], [], [(0, 1, 2, 3)])
        go = bpy.data.objects.new("g", g); gm = bpy.data.materials.new("gm"); gm.use_nodes = True; gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (.075, .14, .03, 1)
        g.materials.append(gm); s.collection.objects.link(go); go.visible_camera = False
        cam = bpy.data.cameras.new("c"); co = bpy.data.objects.new("c", cam); s.collection.objects.link(co); s.camera = co
        cam.type = "ORTHO"; cam.ortho_scale = h; co.location = ((mn.x + mx.x) / 2, mn.y - 60, h / 2 - .01 * h); co.rotation_euler = (math.pi / 2, 0, 0); cam.clip_end = 500
        s.render.film_transparent = True; s.render.resolution_x = s.render.resolution_y = 1024
        s.view_settings.view_transform = "Raw"; s.render.image_settings.file_format = "OPEN_EXR"; s.render.image_settings.color_mode = "RGBA"
        s.render.filepath = f"{ROOT}/imp_{i}.exr"; bpy.ops.render.render(write_still=True)
        print("IMP", k, round(h, 2), flush=True)
else:
    o = load("jacaranda_tree"); me = o.data
    mi = np.empty(len(me.polygons), np.int32); me.polygons.foreach_get("material_index", mi)
    names = [m.name for m in me.materials]; L = names.index("jacaranda_tree_leaves")
    lab = islands(me); nv = len(me.vertices)
    v = np.empty(nv * 3, np.float32); me.vertices.foreach_get("co", v); v = v.reshape(-1, 3)
    leafv = np.zeros(nv, bool)
    lv = np.empty(len(me.loops), np.int32); me.loops.foreach_get("vertex_index", lv)
    ls = np.empty(len(me.polygons), np.int32); me.polygons.foreach_get("loop_start", ls)
    for k in range(3): leafv[lv[ls[mi == L] + k]] = True
    n = lab.max() + 1; isleaf = np.zeros(n, bool); isleaf[lab[leafv]] = True
    cnt = np.bincount(lab, minlength=n)
    keep = np.where(isleaf, rng.random(n) < .36, (cnt > 60) | (rng.random(n) < .25))
    cen = np.stack([np.bincount(lab, v[:, a], n) / cnt for a in range(3)], 1)
    sc = np.where(isleaf, 1.75, 1.0)[lab][:, None]
    v = cen[lab] + (v - cen[lab]) * sc; me.vertices.foreach_set("co", v.ravel())
    rnd = rng.random(n)[lab]
    a = me.color_attributes.new("rnd", "FLOAT_COLOR", "POINT"); col = np.ones((nv, 4), np.float32); col[:, 0] = rnd; a.data.foreach_set("color", col.ravel())
    import bmesh
    bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table(); kv = keep[lab]
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(~kv)[0]], context="VERTS"); bm.to_mesh(me); bm.free()
    bpy.context.view_layer.objects.active = o; o.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.mesh.separate(type="MATERIAL"); bpy.ops.object.mode_set(mode="OBJECT")
    for p in [p for p in bpy.context.scene.objects if p.type == "MESH"]:
        nm = p.data.materials[0].name; t = len(p.data.polygons)
        target = {"jacaranda_tree_leaves": 105000, "jacaranda_tree_branches": 30000, "jacaranda_tree_trunk": 9000}[nm]
        bpy.context.view_layer.objects.active = p; d = p.modifiers.new("d", "DECIMATE"); d.ratio = min(1, target / t); bpy.ops.object.modifier_apply(modifier="d")
        p.name = nm; p.data.transform(Matrix.Scale(.56, 4)); p["g"] = "tree"; p.location = (-9, 30, -.6)
        while len(p.data.uv_layers) > 1: p.data.uv_layers.remove(p.data.uv_layers[-1])
        p.data.uv_layers[0].name = "UVMap"
        print("TREE", nm, t, len(p.data.polygons), flush=True)
    bpy.ops.file.pack_all(); bpy.ops.wm.save_as_mainfile(filepath=f"{ROOT}/tree.blend", compress=True)
