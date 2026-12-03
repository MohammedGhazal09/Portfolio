"""Hero jacaranda (reduced from 3.9M tris) -> .cache/tree.blend (trunk, and leaves that cast the baked shadow).
  impostors: billboard atlas of distant trees.   bloom: the crown itself, src/room/assets/bloom.bin (where the clusters sit) and bloom.webp (what they look like)."""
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
elif "bloom" in sys.argv:
    from PIL import Image
    OUT = os.path.abspath(f"{ROOT}/../src/room/assets")
    # ---- where: the real leaves' positions, thinned to one cluster per 11.5 cm cell
    o = load("jacaranda_tree"); me = o.data
    mi = np.empty(len(me.polygons), np.int32); me.polygons.foreach_get("material_index", mi)
    L = [m.name for m in me.materials].index("jacaranda_tree_leaves"); lab = islands(me); nv = len(me.vertices)
    v = np.empty(nv * 3, np.float32); me.vertices.foreach_get("co", v); v = v.reshape(-1, 3) * .56 + np.array([-9, 30, -.6], np.float32)
    lv = np.empty(len(me.loops), np.int32); me.loops.foreach_get("vertex_index", lv); ls = np.empty(len(me.polygons), np.int32); me.polygons.foreach_get("loop_start", ls)
    leafv = np.zeros(nv, bool)
    for k in range(3): leafv[lv[ls[mi == L] + k]] = True
    n = lab.max() + 1; cnt = np.bincount(lab, minlength=n); il = np.zeros(n, bool); il[lab[leafv]] = True
    c = np.stack([np.bincount(lab, v[:, a], n) / cnt for a in range(3)], 1)[il]
    cell = np.floor(c / .115).astype(np.int64); _, inv, num = np.unique(cell, axis=0, return_inverse=True, return_counts=True); inv = inv.ravel()
    p = np.stack([np.bincount(inv, c[:, a]) / num for a in range(3)], 1); keep = num >= 2; p, num = p[keep], num[keep]
    if len(p) > 30000: s = rng.choice(len(p), 30000, replace=False, p=num / num.sum()); p, num = p[s], num[s]
    # ---- how lit: march a coarse density grid towards the sun and the sky
    g = .28; lo = p.min(0) - 1; dim = np.ceil((p.max(0) + 1 - lo) / g).astype(int); D = np.zeros(dim, np.float32)
    np.add.at(D, tuple(np.floor((p - lo) / g).astype(int).T), np.minimum(num, 12) / 12.0)
    for a in range(3): D = (np.roll(D, 1, a) + 2 * D + np.roll(D, -1, a)) / 4
    def at(q):
        i = np.floor((q - lo) / g).astype(int); ok = ((i >= 0) & (i < dim)).all(1); r = np.zeros(len(q), np.float32); r[ok] = D[tuple(i[ok].T)]; return r
    def through(d, k): return np.exp(-k * sum(at(p + np.array(d) * g * s) for s in range(1, 16)))
    sun = through(light.SUN, .42); dirs = [Vector((math.cos(a) * r, math.sin(a) * r, z)).normalized() for r, z, m in ((0, 1, 1), (.9, .8, 6), (1, .15, 6)) for a in (2 * math.pi * i / m for i in range(m))]
    sky = np.mean([through(d, .38) for d in dirs], 0)
    B = D.copy()
    for _ in range(5):
        for a in range(3): B = (np.roll(B, 1, a) + 2 * B + np.roll(B, -1, a)) / 4
    G = np.stack(np.gradient(B), 3)[tuple(np.floor((p - lo) / g).astype(int).T)]
    nrm = -G / (np.linalg.norm(G, axis=1)[:, None] + 1e-4) + (p - np.array([-9, 30, 4.2])) * .12; nrm /= np.linalg.norm(nrm, axis=1)[:, None]
    P = np.stack([p[:, 0], p[:, 2], -p[:, 1]], 1); NR = np.stack([nrm[:, 0], nrm[:, 2], -nrm[:, 1]], 1)  # three.js axes
    mn, mx = P.min(0), P.max(0); size = .26 + .18 * rng.random(len(P)) ** 1.5
    rnd = rng.integers(0, 256, len(P)); kind = rng.integers(0, 4, len(P))
    u16 = np.c_[np.round((P - mn) / (mx - mn) * 65535), np.round(size * 65535)].astype("<u2")
    i8 = np.c_[np.round(NR * 127), rng.integers(-127, 128, len(P))].astype("i1"); u8 = np.c_[sun * 255, np.clip(sky * 1.25, 0, 1) * 255, rnd, kind].astype("u1")
    open(f"{OUT}/bloom.bin", "wb").write(np.r_[mn, mx].astype("<f4").tobytes() + u16.tobytes() + i8.tobytes() + u8.tobytes())
    print("BLOOM", len(c), "leaves ->", len(P), "clusters", mn, mx, "sun", sun.mean(), "sky", sky.mean(), os.path.getsize(f"{OUT}/bloom.bin") // 1024, "KB", flush=True)
    # ---- what: panicles of modelled trumpet flowers, rendered flat
    bpy.ops.wm.read_factory_settings(use_empty=True); s = bpy.context.scene
    def vmat(name):
        m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; b = nt.nodes["Principled BSDF"]; a = nt.nodes.new("ShaderNodeAttribute"); a.attribute_name = "c"
        nt.links.new(a.outputs[0], b.inputs["Base Color"]); b.inputs["Roughness"].default_value = .8; b.inputs["Subsurface Weight"].default_value = 0; return m
    VM = vmat("v"); mix = lambda a, b, t: tuple(x + (y - x) * t for x, y in zip(a, b))
    def obj(V, F, C):
        me = bpy.data.meshes.new("m"); me.from_pydata(V, [], F); me.color_attributes.new("c", "FLOAT_COLOR", "POINT").data.foreach_set("color", np.array([(*q, 1) for q in C], np.float32).ravel())
        for q in me.polygons: q.use_smooth = True
        me.materials.append(VM); return me
    def flower(bud=False):
        V, F, C, m, kk = [], [], [], 25, 9; hue = rng.random()
        rim = mix((.30, .15, .62), (.44, .20, .66), hue); deep = mix((.15, .055, .40), (.22, .07, .42), hue)
        for i in range(kk):
            t = i / (kk - 1)
            for j in range(m):
                a = 2 * math.pi * j / m; lobe = max(0, t - .62) / .38; w = .5 + .5 * math.cos(5 * a)
                r = (.035 + .125 * t ** .75) if not bud else .05 * math.sin(math.pi * min(1, t * .9 + .08)); r += 0 if bud else lobe ** 1.4 * (.05 + .13 * w)
                V.append((r * math.cos(a), r * math.sin(a), t * (.62 if not bud else .4) - (0 if bud else lobe ** 2 * .07 * w))); C.append(mix(deep, rim, t ** .8) if t < .8 else mix(rim, (.62, .42, .80), (t - .8) * 2.2 * w))
        for i in range(kk - 1):
            for j in range(m): F.append((i * m + j, i * m + (j + 1) % m, (i + 1) * m + (j + 1) % m, (i + 1) * m + j))
        return obj(V, F, C)
    def leaflet(l, w, col): return obj([(0, 0, 0), (w, l * .4, .01), (0, l, 0), (-w, l * .4, .01)], [(0, 1, 2, 3)], [col] * 4)
    def panicle(k):
        rng2 = np.random.default_rng(40 + k); objs = []
        for i in range(120):
            h = rng2.random(); a = rng2.random() * 6.283; r = .62 * (1 - h * .66) * rng2.random() ** .45
            o = bpy.data.objects.new("f", flower(rng2.random() < .16)); d = Vector((math.cos(a) * r * 1.3, math.sin(a) * r * 1.3, .35 - h * .2 - .35 * rng2.random())).normalized()
            o.matrix_world = Matrix.Translation((r * math.cos(a) * .95, r * math.sin(a), -.62 + h * 1.15)) @ d.to_track_quat("Z", "Y").to_matrix().to_4x4() @ Matrix.Scale(.33 * rng2.uniform(.8, 1.15), 4); objs.append(o)
        for i in range(5): objs.append(frond(rng2, rng2.uniform(.5, .8), (rng2.uniform(-.2, .2), 0, rng2.uniform(-.5, .1)), rng2.random() * 6.283))
        return objs
    def frond(r2, size, at, ang):
        V, F, C = [], [], []
        for s in (-1, 1):
            for i in range(8):
                y = .12 + i * .115; L = .34 * math.sin(math.pi * (.15 + .75 * i / 7)); base = Vector((0, y, .1 * y * (1 - y)))
                d = Vector((s * .86, .5, -.12)).normalized()
                for k in range(int(L / .052)):
                    for e in (-1, 1):
                        q = base + d * (k * .052 + .03); nrm = Vector((-d.y, d.x, 0)) * e; b = len(V); l = .078; w = .024
                        V += [q, q + nrm * l * .5 + d * w, q + nrm * l + d * .012, q + nrm * l * .5 - d * w]; F.append((b, b + 1, b + 2, b + 3)); C += [mix((.10, .20, .025), (.24, .30, .05), r2.random())] * 4
        o = bpy.data.objects.new("l", obj([tuple(q) for q in V], F, C)); o.matrix_world = Matrix.Translation(at) @ Matrix.Rotation(ang, 4, "Y") @ Matrix.Rotation(math.pi / 2 + r2.uniform(-.35, .35), 4, "X") @ Matrix.Scale(size, 4); return o
    light.cycles(96); w = bpy.data.worlds.new("W"); s.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1); w.node_tree.nodes["Background"].inputs[1].default_value = .75
    light._light("SUN", (0, 0, 5), 1.6, (1, 1, 1), .3, (math.radians(38), math.radians(-18), 0))
    cam = bpy.data.cameras.new("c"); co = bpy.data.objects.new("c", cam); s.collection.objects.link(co); s.camera = co; cam.type = "ORTHO"; cam.ortho_scale = 1.6; co.location = (0, -10, 0); co.rotation_euler = (math.pi / 2, 0, 0)
    s.render.film_transparent = True; s.render.resolution_x = s.render.resolution_y = 512; s.view_settings.view_transform = "Standard"; s.render.image_settings.file_format = "PNG"; s.render.image_settings.color_mode = "RGBA"
    sheet = np.zeros((1024, 1024, 4), np.float32)
    for k in range(4):
        objs = panicle(k)
        for q in objs: s.collection.objects.link(q)
        s.render.filepath = f"{ROOT}/_bloom_{k}.png"; bpy.ops.render.render(write_still=True)
        for q in objs: bpy.data.objects.remove(q)
        sheet[(k // 2) * 512:(k // 2 + 1) * 512, (k % 2) * 512:(k % 2 + 1) * 512] = np.asarray(Image.open(f"{ROOT}/_bloom_{k}.png").convert("RGBA"), np.float32) / 255
    a, m = sheet[..., :3].copy(), sheet[..., 3] > .4
    for _ in range(40):
        acc = np.zeros_like(a); nn = np.zeros(m.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)): q = np.roll(m, (dy, dx), (0, 1)); acc += np.roll(a, (dy, dx), (0, 1)) * q[..., None]; nn += q
        new = ~m & (nn > 0); a[new] = acc[new] / nn[new][:, None]; m |= new
    Image.fromarray((np.dstack([a, sheet[..., 3]]) * 255 + .5).astype(np.uint8), "RGBA").save(f"{OUT}/bloom.webp", quality=86, method=6, exact=True); print("bloom.webp", os.path.getsize(f"{OUT}/bloom.webp") // 1024, "KB")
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
