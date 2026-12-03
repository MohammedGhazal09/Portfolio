"""Bakes day + night light into two lightmap atlases, vertex colours and a ground map, then exports src/room/assets/*.
Encoding everywhere: stored = cbrt(radiosity / RANGE), day RANGE 4, night RANGE 1.5 (8 bit)."""
import bpy, bmesh, os, sys, math, time
import numpy as np
from mathutils import Matrix
sys.path.insert(0, os.path.dirname(__file__))
import light
ROOT = light.ROOT; RANGE = {"day": 4.0, "night": 1.5}
SPP = int(os.environ.get("SPP", 1024)); RES = int(os.environ.get("RES", 2048)); RES1 = RES * 3 // 2
bpy.ops.wm.open_mainfile(filepath=f"{ROOT}/room.blend")
S = bpy.context.scene
with bpy.data.libraries.load(f"{ROOT}/tree.blend") as (a, b): b.objects = list(a.objects)
for o in b.objects:
    if o and o.type == "MESH": S.collection.objects.link(o)
bpy.context.view_layer.update()

def grp(*g): return [o for o in S.collection.objects if o.type == "MESH" and (o.get("g") in g)]
def flat(o):
    """apply modifiers + transform, single-user mesh, one UV layer"""
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), depsgraph=dg)
    me.transform(o.matrix_world); o.modifiers.clear(); o.data = me; o.matrix_world = Matrix(); o.animation_data_clear()
def join(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active; o.name = name; return o

for o in S.collection.objects:
    if o.type == "MESH": flat(o)
for o in grp("dyn"):
    if o.name.startswith("art_"):
        bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=8, use_grid_fill=True); bm.to_mesh(o.data); bm.free()
lm1 = join(grp("shell"), "lm1"); lm2 = join(grp("furn") + [o for o in grp("ext") if o.name.startswith(("rock.", "plinth")) or o.name == "rock"], "lm2")
def densify(o, maxlen):
    bm = bmesh.new(); bm.from_mesh(o.data)
    for _ in range(5):
        e = [e for e in bm.edges if e.calc_length() > maxlen]
        if not e: break
        bmesh.ops.subdivide_edges(bm, edges=e, cuts=1); bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.to_mesh(o.data); bm.free()
for o in grp("furn2"): densify(o, .06 if ("table" in o.name and "set" not in o.name) else .16)
for o in grp("props", "lamps", "furn2", "soft", "ext"): print("N", o.name, len(o.data.vertices), len(o.data.polygons), flush=True)
if "STOP" in os.environ: sys.exit()
vs = [join(grp("props", "furn2", "soft", "ext"), "vprops")]
for g in sorted({o["g"] for o in S.collection.objects if o.get("g", "").startswith("i_")} | {"door"}): vs.append(join(grp(g), g))
for o in vs:
    if o.name.startswith("i_pend"): o.visible_shadow = o.visible_diffuse = False  # globes must not block their own light
vs += [o for o in grp("dyn") if o.name.startswith("art_")] + grp("tree")
glass = join(grp("glass"), "glass"); dglass = join(grp("doorglass"), "door_glass")
screens = [o for o in grp("dyn") if o.name.startswith("screen")]

# ---- drop faces nobody can ever see, so texels go where they count
from mathutils.bvhtree import BVHTree
from mathutils import Vector
rs = np.random.default_rng(1).normal(size=(24, 3)); rs /= np.linalg.norm(rs, axis=1)[:, None]
bms = []
for o in (lm1, lm2):
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.dissolve_degenerate(bm, dist=1e-6, edges=bm.edges[:]); bm.faces.ensure_lookup_table(); bms.append(bm)
trees_ = [BVHTree.FromBMesh(bm) for bm in bms]
for o, bm in zip((lm1, lm2), bms):
    dead = []
    for f in bm.faces:
        c, nr = f.calc_center_median(), f.normal
        if f.calc_area() < 1e-9 or (nr.z > .9 and c.z > 2.8) or (nr.z < -.9 and c.z < .02) or (nr.y < -.9 and c.y < -3.6): dead.append(f); continue
        if o is lm2 and f.calc_area() < 4e-4: continue
        # sample the middle and towards each corner: a big face is only hidden if all of it is
        pts = [c] + [c.lerp(v.co, .8) for v in f.verts]
        for c, d in ((q, Vector(d)) for q in pts for d in rs):
            if d.dot(nr) < 0: d = -d
            if d.dot(nr) < .3: continue
            if all(t.ray_cast(c + nr * 4e-4, d, .06)[0] is None for t in trees_): break
        else: dead.append(f)
    print("CULL", o.name, len(dead), "of", len(bm.faces), flush=True)
    bmesh.ops.delete(bm, geom=dead, context="FACES")
for o, bm in zip((lm1, lm2), bms): bm.to_mesh(o.data); bm.free()

# ---- lightmap UVs: box-project connected charts, shelf-pack them
DENS = {"floor": 1.35, "black": .35, "roof": .3, "pooltile": .4, "keys": .6, "screenbody": .6, "page": .7}
def unwrap(o, RES):
    me = o.data; bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
    n = len(bm.faces); par = list(range(n))
    def find(i):
        while par[i] != i: par[i] = par[par[i]]; i = par[i]
        return i
    ax = []
    for f in bm.faces:
        k = max(range(3), key=lambda i: abs(f.normal[i]) + (2 - i) * 1e-3); ax.append((k, f.normal[k] > 0, f.material_index))
    for e in bm.edges:
        if len(e.link_faces) == 2:
            i, j = e.link_faces[0].index, e.link_faces[1].index
            if ax[i] == ax[j]: par[find(i)] = find(j)
    ch = {}
    for i in range(n): ch.setdefault(find(i), []).append(i)
    items = []
    for root, fs in ch.items():
        k = ax[root][0]; u, v = [i for i in range(3) if i != k]
        P = np.array([(l.vert.co[u], l.vert.co[v]) for i in fs for l in bm.faces[i].loops])
        best = None  # the ceiling is pitched: try its angle too, keep the tighter box
        for t in (0, .0855, -.0855):
            Rm = np.array([[math.cos(t), -math.sin(t)], [math.sin(t), math.cos(t)]]); Q = P @ Rm; a_ = np.prod(Q.max(0) - Q.min(0))
            if best is None or a_ < best[0] * .9: best = (a_, Rm, Q)
        Rm, P = best[1:]; mn = P.min(0); wh = P.max(0) - mn
        d = DENS.get(me.materials[ax[root][2]].name.split(".")[0], 1.0)
        if me.materials[ax[root][2]].name == "walnut" and wh.min() > 5: d = .4  # ceiling void above the slats
        items.append((fs, (u, v, Rm), None, mn, wh * d, d, wh[0] < wh[1]))
    items.sort(key=lambda it: -min(it[4]))
    pad = 5 / RES
    def pack(s):
        x = y = h = 0; out = []
        for it in items:
            w, hh = max(it[4]) * s + pad, min(it[4]) * s + pad
            if w > 1: return None
            if x + w > 1: x, y, h = 0, y + h, 0
            out.append((x, y)); x += w; h = max(h, hh)
            if y + h > 1: return None
        return out
    lo, hi = 0, 1
    for _ in range(40):
        mid = (lo + hi) / 2
        if pack(mid): lo = mid
        else: hi = mid
    pos = pack(lo); uvl = bm.loops.layers.uv.new("LM"); cov = 0
    for (fs, (u, v, Rm), _, mn, wh, d, swap), (x, y) in zip(items, pos):
        cov += wh[0] * wh[1] * lo * lo
        for i in fs:
            for l in bm.faces[i].loops:
                a, b = (np.array((l.vert.co[u], l.vert.co[v])) @ Rm - mn) * d * lo
                if swap: a, b = b, a
                l[uvl].uv = (x + pad / 2 + a, y + pad / 2 + b)
    bm.to_mesh(me); bm.free()
    print("UV", o.name, "charts", len(items), "texels/m", round(lo * RES, 1), "fill", round(float(cov), 3), flush=True)
unwrap(lm1, RES1); unwrap(lm2, RES1)

# ---- ground catcher
gm = bpy.data.meshes.new("ground"); gm.from_pydata([(-32, 2, -.46), (32, 2, -.46), (32, 66, -.46), (-32, 66, -.46)], [], [(0, 1, 2, 3)])
uv = gm.uv_layers.new(name="LM")
for i, c in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]): uv.data[i].uv = c
ground = bpy.data.objects.new("ground", gm); S.collection.objects.link(ground)
far = bpy.data.meshes.new("far"); far.from_pydata([(-400, -400, -.5), (400, -400, -.5), (400, 400, -.5), (-400, 400, -.5)], [], [(0, 1, 2, 3)])
faro = bpy.data.objects.new("far", far); S.collection.objects.link(faro)
mm = bpy.data.materials.new("gmat"); mm.use_nodes = True; mm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (.08, .13, .03, 1)
gm.materials.append(mm); far.materials.append(mm)

# ---- export geometry before we touch materials (light comes from the maps)
def smooth(o, a, n=5):
    """edge-aware blur along mesh edges: removes sampling noise, keeps shadow borders"""
    e = np.empty(len(o.data.edges) * 2, np.int32); o.data.edges.foreach_get("vertices", e); e = e.reshape(-1, 2); i = np.r_[e[:, 0], e[:, 1]]; j = np.r_[e[:, 1], e[:, 0]]
    N = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get("normal", N); N = N.reshape(-1, 3)
    for _ in range(n):
        l = np.log(a.mean(1) + 2e-3); w = np.exp(-((l[i] - l[j]) / .45) ** 2) * np.clip((N[i] * N[j]).sum(1), 0, 1) ** 4
        s = np.zeros_like(a); t = np.zeros(len(a), np.float32); np.add.at(s, i, a[j] * w[:, None]); np.add.at(t, i, w)
        a = (a + s) / (1 + t)[:, None]
    return a
def vcol_encode(o, day, night):
    if not o.name.startswith("jacaranda"): day, night = smooth(o, day), smooth(o, night)
    c = np.ones((len(o.data.vertices), 4), np.float32)
    c[:, :3] = np.cbrt(np.clip(day / RANGE["day"], 0, 1)); c[:, 3] = np.cbrt(np.clip(night @ [.4, .45, .15] / RANGE["night"], 0, 1))
    return c

saved = {}
for m in bpy.data.materials:
    if not m.use_nodes: continue
    for b in [n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"]:
        saved[m.name] = dict(metal=b.inputs["Metallic"].default_value, ml=[l.from_socket for l in b.inputs["Metallic"].links], nl=[l.from_socket for l in b.inputs["Normal"].links])
        for k in ("Metallic", "Normal"):
            for l in list(b.inputs[k].links): m.node_tree.links.remove(l)
        b.inputs["Metallic"].default_value = 0
for o in (glass, dglass, *screens): o.hide_render = True
light.cycles(SPP, False)
bk = S.render.bake; bk.use_pass_direct = bk.use_pass_indirect = True; bk.use_pass_color = False; bk.margin = 5; bk.margin_type = "EXTEND"; bk.use_clear = True
imgs = {}
def bake_img(o, key, res):
    im = bpy.data.images.new(key, res, res, float_buffer=True, alpha=False)
    for m in o.data.materials:
        nt = m.node_tree; nd = nt.nodes.get("BAKE") or nt.nodes.new("ShaderNodeTexImage"); nd.name = "BAKE"; nd.image = im; nt.nodes.active = nd
    o.data.uv_layers.active = o.data.uv_layers["LM"]
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o
    t = time.time(); bk.target = "IMAGE_TEXTURES"; bpy.ops.object.bake(type="DIFFUSE")
    a = np.empty(res * res * 4, np.float32); im.pixels.foreach_get(a); a = a.reshape(res, res, 4)[::-1, :, :3].copy()
    np.save(f"{ROOT}/bake_{key}.npy", a); bpy.data.images.remove(im)
    print("BAKE", key, round(time.time() - t, 1), "mean", a.mean((0, 1)), "p50/p99", np.percentile(a, [50, 99, 99.9]), flush=True)
vdata = {}
def bake_v(o, mode):
    at = o.data.color_attributes.get("bk") or o.data.color_attributes.new("bk", "FLOAT_COLOR", "POINT")
    o.data.color_attributes.active_color = at
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o
    bk.target = "VERTEX_COLORS"; bpy.ops.object.bake(type="DIFFUSE")
    c = np.empty(len(o.data.vertices) * 4, np.float32); at.data.foreach_get("color", c); vdata[(o.name, mode)] = c.reshape(-1, 4)[:, :3].copy()
    print("VBAKE", o.name, mode, len(o.data.vertices), vdata[(o.name, mode)].mean(0), flush=True)

for mode in ("day", "night"):
    light.setup(mode)
    S.cycles.samples = SPP
    bake_img(lm1, f"lm1_{mode}", RES1); bake_img(lm2, f"lm2_{mode}", RES1); bake_img(ground, f"ground_{mode}", 1024)
    S.cycles.samples = max(64, SPP // 2)
    for o in vs: bake_v(o, mode)

# ---- restore materials, write vertex light, export
for m in bpy.data.materials:
    if m.name not in saved: continue
    nt = m.node_tree; b = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    nd = nt.nodes.get("BAKE")
    if nd: nt.nodes.remove(nd)
    b.inputs["Metallic"].default_value = saved[m.name]["metal"]
    for k, key in (("Metallic", "ml"), ("Normal", "nl")):
        for sk in saved[m.name][key]: nt.links.new(sk, b.inputs[k])
for o in vs:
    me = o.data; rnd = None
    if "rnd" in me.color_attributes:
        c = np.empty(len(me.vertices) * 4, np.float32); me.color_attributes["rnd"].data.foreach_get("color", c); rnd = c.reshape(-1, 4)[:, 0]
    for a in [a.name for a in me.color_attributes]: me.color_attributes.remove(me.color_attributes[a])
    at = me.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
    c = vcol_encode(o, vdata[(o.name, "day")], vdata[(o.name, "night")])
    if rnd is not None: c[:, 2] = c[:, 2] * 0 + rnd  # tree: blue channel carries the per-leaf random (bloom colour)
    at.data.foreach_set("color", c.ravel()); me.color_attributes.active_color = at; me.color_attributes.render_color_index = 0
for o in (ground, faro): bpy.data.objects.remove(o)
for o in (glass, dglass, *screens): o.hide_render = False
bpy.ops.wm.save_as_mainfile(filepath=f"{ROOT}/baked.blend", compress=True)

def export(objs, path):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs: o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_apply=False, export_yup=True, export_texcoords=True, export_normals=True,
        export_tangents=False, export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_active_vertex_color_when_no_material=True, export_animations=False, export_skins=False, export_morph=False, export_image_format="AUTO")
    print("EXPORT", path, os.path.getsize(path) / 1e6, flush=True)
os.makedirs(f"{ROOT}/out", exist_ok=True)
trees = [o for o in vs if o.name.startswith("jacaranda")]
export([lm1, lm2, glass, dglass, *screens, *[o for o in vs if o not in trees]], f"{ROOT}/out/room.glb")
export([o for o in trees if "leaves" not in o.name], f"{ROOT}/out/tree.glb")  # the crown is art/trees.py bloom
