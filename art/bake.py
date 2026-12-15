"""Bakes day + night light into two lightmap atlases, vertex colours and a ground map, then exports src/room/assets/*.
Encoding everywhere: light.encode (8 bit)."""
import bpy, bmesh, os, re, sys, math, time
import numpy as np
from mathutils import Matrix
sys.path.insert(0, os.path.dirname(__file__))
import light
ROOT = light.ROOT
SPP = int(os.environ.get("SPP", 1024)); RES = int(os.environ.get("RES", 2048)); RES1 = RES * 3 // 2
bpy.ops.wm.open_mainfile(filepath=f"{ROOT}/room.blend")
S = bpy.context.scene
with bpy.data.libraries.load(f"{ROOT}/tree.blend") as (a, b): b.objects = list(a.objects)
for o in b.objects:
    if o and o.type == "MESH": S.collection.objects.link(o)
bpy.context.view_layer.update()

def grp(*g): return [o for o in S.collection.objects if o.type == "MESH" and (o.get("g") in g)]
def flat(objs):
    """apply modifiers + transform, single-user meshes. One evaluation for all: each new one costs as much as the whole scene"""
    dg = bpy.context.evaluated_depsgraph_get(); done = [(o, bpy.data.meshes.new_from_object(o.evaluated_get(dg), depsgraph=dg)) for o in objs]
    for o, me in done: me.transform(o.matrix_world); o.modifiers.clear(); o.data = me; o.matrix_world = Matrix(); o.animation_data_clear()
def join(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active; o.name = name; return o

flat([o for o in S.collection.objects if o.type == "MESH"])
for o in grp("dyn"):
    if o.name.startswith("art_"):
        bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=8, use_grid_fill=True); bm.to_mesh(o.data); bm.free()
for o in grp("ext"):
    if re.fullmatch(r"rock(\.\d+)?", o.name): o.data.attributes.new("afar", "BOOLEAN", "FACE").data.foreach_set("value", [True] * len(o.data.polygons))  # garden walls, seen from the deck and beyond
lm1 = join(grp("shell"), "lm1"); lm2 = join(grp("furn") + [o for o in grp("ext") if o.name.startswith(("rock.", "plinth")) or o.name == "rock"], "lm2")
for o in grp("props", "lamps", "furn2", "soft", "ext"): print("N", o.name, len(o.data.vertices), len(o.data.polygons), flush=True)
if "STOP" in os.environ: sys.exit()
vs = [join(grp("props", "furn2", "soft", "ext"), "vprops")]
for g in sorted({o["g"] for o in S.collection.objects if o.get("g", "").startswith("i_")} | {"door"}): vs.append(join(grp(g), g))
for o in vs:
    if o.name.startswith(("i_pend", "i_hh", "i_mm", "i_ss")): o.visible_shadow = o.visible_diffuse = False  # globes must not block their own light, nor clock hands leave a shadow where they stood
vs += [o for o in grp("dyn") if o.name.startswith("art_")] + grp("tree")
glass = join(grp("glass"), "glass"); dglass = join(grp("doorglass"), "door_glass")
screens = [o for o in grp("dyn") if o.name.startswith("screen")]

# ---- drop faces nobody can ever see, so texels go where they count
from mathutils.bvhtree import BVHTree
from mathutils import Vector
rs = np.random.default_rng(1).normal(size=(24, 3)); rs /= np.linalg.norm(rs, axis=1)[:, None]
bms = []
for o in (lm1, lm2):
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.dissolve_degenerate(bm, dist=1e-6, edges=bm.edges[:]); bm.faces.ensure_lookup_table(); bm.faces.index_update(); bms.append(bm)
trees_ = [BVHTree.FromBMesh(bm) for bm in bms]
def sees_out(c, d, own, f):
    for t in trees_:
        h = t.ray_cast(c, d, .06)
        if h[0] is not None and t is own and h[2] == f.index: h = t.ray_cast(h[0] + d * 1e-4, d, .06 - h[3])  # a warped quad (the noisy stones) arches over its own centre
        if h[0] is not None: return False
    return True
for o, bm, own in zip((lm1, lm2), bms, trees_):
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
            if sees_out(c + nr * 4e-4, d, own, f): break
        else: dead.append(f)
    print("CULL", o.name, len(dead), "of", len(bm.faces), flush=True)
    bmesh.ops.delete(bm, geom=dead, context="FACES")
for o, bm in zip((lm1, lm2), bms): bm.to_mesh(o.data); bm.free()

# ---- lightmap UVs: box-project connected charts, shelf-pack them
DENS = {"floor": 1.35, "black": .35, "roof": .3, "pooltile": .4, "stone": .5, "stone_tan": .4, "stone_slate": .4, "keys": .6, "screenbody": .6, "page": .7}
def unwrap(o, RES):
    me = o.data; bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
    n = len(bm.faces); par = list(range(n))
    def find(i):
        while par[i] != i: par[i] = par[par[i]]; i = par[i]
        return i
    afar = np.zeros(n, bool)
    if "afar" in me.attributes: me.attributes["afar"].data.foreach_get("value", afar); me.attributes.remove(me.attributes["afar"])
    ax = []
    for f in bm.faces:
        k = max(range(3), key=lambda i: abs(f.normal[i]) + (2 - i) * 1e-3); ax.append((k, f.normal[k] > 0, f.material_index, afar[f.index]))
    seam = {}  # models split their vertices along texture seams: faces that meet there are still one surface, not slivers that no texel lands on
    for e in bm.edges:
        key = tuple(sorted(tuple(round(c * 2e4) for c in v.co) for v in e.verts))
        for f in e.link_faces:
            g = seam.setdefault((key, ax[f.index]), f.index)
            if g != f.index: par[find(g)] = find(f.index)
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
        d = DENS.get(me.materials[ax[root][2]].name.split(".")[0], 1.0) * (.5 if ax[root][3] else 1)
        if me.materials[ax[root][2]].name == "walnut" and wh.min() > 5: d = .4  # ceiling void above the slats
        items.append((fs, (u, v, Rm), None, mn, wh * d, d, wh[0] < wh[1]))
    items.sort(key=lambda it: -min(it[4]))
    pad, T = 5 / RES, 2 / RES  # every chart at least two texels across, so its own light lands on it
    def pack(s):
        x = y = h = 0; out = []
        for it in items:
            w, hh = max(max(it[4]) * s, T) + pad, max(min(it[4]) * s, T) + pad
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
        cov += wh[0] * wh[1] * lo * lo; ka, kb = (max(1, T / max(e * lo, 1e-9)) for e in (max(wh), min(wh)))
        for i in fs:
            for l in bm.faces[i].loops:
                a, b = (np.array((l.vert.co[u], l.vert.co[v])) @ Rm - mn) * d * lo
                if swap: a, b = b, a
                l[uvl].uv = (x + pad / 2 + a * ka, y + pad / 2 + b * kb)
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
walls = None
def unbury(o, day, night):
    """a vertex inside other geometry, or pressed against it, bakes black and smears that over its faces: it takes its open neighbours' light instead"""
    global walls
    if walls is None:
        bm = bmesh.new()
        for w in S.collection.objects:
            if w.type == "MESH" and w not in (glass, dglass, *screens): bm.from_mesh(w.data)
        walls = BVHTree.FromBMesh(bm); bm.free()
    n = len(o.data.vertices); co, nr = np.empty(n * 3, np.float32), np.empty(n * 3, np.float32); o.data.vertices.foreach_get("co", co); o.data.vertices.foreach_get("normal", nr); co, nr = co.reshape(-1, 3), nr.reshape(-1, 3)
    e = np.empty(len(o.data.edges) * 2, np.int32); o.data.edges.foreach_get("vertices", e); e = e.reshape(-1, 2); i, j = np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]]
    lum = day.mean(1) + night.mean(1); top = np.zeros(n); np.maximum.at(top, i, lum[j]); dead = np.zeros(n, bool)
    for v in np.where(lum < .5 * top)[0]:
        c, d0, shut = Vector(co[v]), Vector(nr[v]), 0
        for k, d in enumerate(Vector(q) if Vector(q).dot(d0) > 0 else -Vector(q) for q in rs[:16]):
            hit, hn, _, dist = walls.ray_cast(c + d0 * 1e-4, d, .5)
            shut += hit is not None and (dist < .005 or hn.dot(d) > 0)  # pressed against something, or seeing a solid from inside
            if k + 1 - shut > 4: break
        dead[v] = shut >= 12
    if not dead.any(): return day, night
    print("BURIED", o.name, int(dead.sum()), "of", n, flush=True)
    for _ in range(40):
        ok = ~dead[j]; t = np.zeros(n); np.add.at(t, i[ok], 1); got = dead & (t > 0)
        for a in (day, night): s = np.zeros_like(a); np.add.at(s, i[ok], a[j[ok]]); a[got] = s[got] / t[got][:, None]
        dead &= ~got
    return day, night
def settle(o, day, night):
    day, night = unbury(o, day.copy(), night.copy()); return smooth(o, day), smooth(o, night)
def vcol_encode(o, day, night):
    if not o.name.startswith("jacaranda"): day, night = settle(o, day, night)
    c = np.ones((len(o.data.vertices), 4), np.float32)
    c[:, :3] = light.encode(day, "day"); c[:, 3] = light.encode((night @ [.4, .45, .15])[:, None], "night")[:, 0]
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
bk = S.render.bake; bk.use_pass_direct = bk.use_pass_indirect = True; bk.use_pass_color = False; bk.margin = 5; bk.margin_type = "ADJACENT_FACES"; bk.use_clear = True  # chart borders take the light across the seam, so small charts never fill with a neighbour's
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
def bake_v(objs, mode):
    """Cycles prepares the whole scene again for each object it bakes, 3 s apiece: so they are baked as two stand-ins, one for what casts shadows and one for what may not"""
    stands = []
    for shadow in (True, False):
        part = [o for o in objs if o.visible_shadow == shadow]
        if not part: continue
        bm = bmesh.new(); mats = []
        for o in part:
            bm.faces.ensure_lookup_table(); f0 = len(bm.faces); bm.from_mesh(o.data); bm.faces.ensure_lookup_table()
            for f in bm.faces[f0:]: f.material_index += len(mats)
            mats += o.data.materials
        me = bpy.data.meshes.new("stand"); bm.to_mesh(me); bm.free()
        for m in mats: me.materials.append(m)
        me.color_attributes.active_color = me.color_attributes.new("bk", "FLOAT_COLOR", "POINT")
        st = bpy.data.objects.new("stand", me); S.collection.objects.link(st); st.visible_shadow = st.visible_diffuse = shadow; stands.append((st, part))
    for o in objs: o.hide_render = True
    bpy.ops.object.select_all(action="DESELECT")
    for st, _ in stands: st.select_set(True)
    bpy.context.view_layer.objects.active = stands[0][0]; t = time.time(); bk.target = "VERTEX_COLORS"; bpy.ops.object.bake(type="DIFFUSE")
    for st, part in stands:
        c = np.empty(len(st.data.vertices) * 4, np.float32); st.data.color_attributes["bk"].data.foreach_get("color", c); c = c.reshape(-1, 4)[:, :3]; i = 0
        for o in part: vdata[(o.name, mode)] = c[i:i + len(o.data.vertices)].copy(); i += len(o.data.vertices)
        assert i == len(c); me = st.data; bpy.data.objects.remove(st); bpy.data.meshes.remove(me)
    for o in objs: o.hide_render = False
    print("VBAKE", mode, len(objs), "objects", sum(len(o.data.vertices) for o in objs), "vertices", round(time.time() - t, 1), "s", flush=True)

def refine(objs, maxlen=.03):
    """light stored per vertex smears across a whole triangle: a quick bake finds the edges longer than 3 cm whose ends differ by a tenth of the stored range, and splits them.
    Measured as stored, so the noise of a quick bake in near-black corners never counts as an edge"""
    S.cycles.samples = 256
    for o in objs:  # triangles only: a split then always ends in clean triangles, never a polygon that triangulates back into the long edge
        me = o.data; n = np.empty(len(me.loops) * 3, np.float32); me.corner_normals.foreach_get("vector", n)
        me.attributes.new("cn", "FLOAT_VECTOR", "CORNER").data.foreach_set("vector", n)  # the shading as modelled, carried through every split
        bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.triangulate(bm, faces=bm.faces[:]); bm.to_mesh(me); bm.free()
    for r in range(12):
        t = time.time()
        for mode in ("day", "night"):
            light.setup(mode); bake_v(objs, mode)
        n = 0
        for o in objs:
            l = [light.encode(a.mean(1, keepdims=True), m)[:, 0] for a, m in zip(settle(o, vdata[(o.name, "day")], vdata[(o.name, "night")]), ("day", "night"))]
            co = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
            ev = np.empty(len(o.data.edges) * 2, np.int32); o.data.edges.foreach_get("vertices", ev); a, b = ev[0::2], ev[1::2]
            pick = np.where((np.linalg.norm(co[a] - co[b], axis=1) > maxlen) & (np.maximum(*(abs(x[a] - x[b]) for x in l)) > .1))[0]
            if not len(pick): continue
            bm = bmesh.new(); bm.from_mesh(o.data); bm.edges.ensure_lookup_table(); cut = grow = {bm.edges[i] for i in pick}
            while grow:  # a triangle split on two edges would be left with a quad: split its third too, so every piece is a triangle
                grow = {e for f in {f for e in grow for f in e.link_faces} if sum(x in cut for x in f.edges) == 2 for e in f.edges if e not in cut}; cut = cut | grow
            mid = bmesh.ops.subdivide_edges(bm, edges=list(cut), cuts=1, use_single_edge=True)["geom_inner"]
            bmesh.ops.connect_verts(bm, verts=[v for v in mid if isinstance(v, bmesh.types.BMVert)])  # a triangle split on all three edges is left a hexagon: four triangles
            bm.to_mesh(o.data); bm.free(); n += len(cut)
        print("REFINE", r, "split", n, "edges", round(time.time() - t, 1), "s", flush=True)
        if not n: break
    for o in objs:  # custom normals are stored against the faces round each vertex, so new faces scramble them: set them again from the carried copy
        me = o.data; n = np.empty(len(me.loops) * 3, np.float32); me.attributes["cn"].data.foreach_get("vector", n); n = n.reshape(-1, 3)
        me.attributes.remove(me.attributes["cn"]); me.normals_split_custom_set(n / np.maximum(np.linalg.norm(n, axis=1), 1e-9)[:, None])
refine([o for o in vs if not o.name.startswith("jacaranda")])

for mode in ("day", "night"):
    light.setup(mode)
    S.cycles.samples = SPP
    bake_img(lm1, f"lm1_{mode}", RES1); bake_img(lm2, f"lm2_{mode}", RES1); bake_img(ground, f"ground_{mode}", 1024)
    S.cycles.samples = max(64, SPP // 2)
    bake_v(vs, mode)
np.savez_compressed(f"{ROOT}/bake_v.npz", **{f"{k}|{m}": a for (k, m), a in vdata.items()})  # raw vertex light, to tune unbury() and smooth() without baking again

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
