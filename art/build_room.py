"""Builds the studio retreat in Blender (pip bpy), saves .cache/room.blend.
Blender axes: +Y is the meadow side. three.js (x, y, z) = blender (x, z, -y).
Run: .cache/bl/Scripts/python.exe art/build_room.py"""
import bpy, bmesh, math, os, random
import numpy as np
from mathutils import Vector, Matrix, Euler, noise

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".cache"))
SRC = os.path.join(ROOT, "src")
random.seed(7)
bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene

CEIL_BACK, CEIL_FRONT = 2.75, 3.35  # interior ceiling height at y=-3.5 and y=3.5
def ceil(y): return CEIL_BACK + (CEIL_FRONT - CEIL_BACK) * (y + 3.5) / 7

# ---------------------------------------------------------------- materials
def tex(nt, path, color, loc):
    n = nt.nodes.new("ShaderNodeTexImage"); n.image = bpy.data.images.load(path, check_existing=True)
    n.image.colorspace_settings.name = "sRGB" if color else "Non-Color"; n.location = loc
    return n

def mat(name, color=(0.8, 0.8, 0.8), rough=0.6, metal=0.0, set=None, maps=("diff", "nor", "arm"),
        tint=None, nstr=1.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1); b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if set:
        d = os.path.join(SRC, "tex", set); fs = os.listdir(d)
        f = lambda k: os.path.join(d, next(x for x in fs if k in x.lower()))
        if "diff" in maps:
            t = tex(nt, f("_diff"), True, (-900, 300))
            if tint:
                mx = nt.nodes.new("ShaderNodeMix"); mx.data_type = "RGBA"; mx.blend_type = "MULTIPLY"
                mx.inputs["Factor"].default_value = 1
                mx.inputs[7].default_value = (*tint, 1)
                nt.links.new(t.outputs[0], mx.inputs[6]); nt.links.new(mx.outputs[2], b.inputs["Base Color"])
            else: nt.links.new(t.outputs[0], b.inputs["Base Color"])
        if "arm" in maps:  # its red channel, the fine occlusion, is wired up by art/pack_models.mjs
            t = tex(nt, f("_arm"), False, (-900, 0))
            sp = nt.nodes.new("ShaderNodeSeparateColor"); nt.links.new(t.outputs[0], sp.inputs[0])
            nt.links.new(sp.outputs["Green"], b.inputs["Roughness"])
        if "nor" in maps:
            t = tex(nt, f("_nor_gl"), False, (-900, -300))
            nm = nt.nodes.new("ShaderNodeNormalMap"); nm.inputs["Strength"].default_value = nstr
            nt.links.new(t.outputs[0], nm.inputs["Color"]); nt.links.new(nm.outputs[0], b.inputs["Normal"])
    return m

def translucent(m, share, tint=(1, 1, 1)):
    """lets light through from behind. Only the bake sees it: the site's material stays the plain one"""
    nt = m.node_tree; b = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"); out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"); col = b.inputs["Base Color"]
    t = nt.nodes.new("ShaderNodeBsdfTranslucent"); mx = nt.nodes.new("ShaderNodeMixShader"); mul = nt.nodes.new("ShaderNodeVectorMath"); mul.operation = "MULTIPLY"; mul.inputs[1].default_value = tint
    if col.links: nt.links.new(col.links[0].from_socket, mul.inputs[0])
    else: mul.inputs[0].default_value = col.default_value[:3]
    fac = nt.nodes.new("ShaderNodeMath"); fac.operation = "MULTIPLY"; fac.inputs[0].default_value, fac.inputs[1].default_value = 1, share
    if b.inputs["Alpha"].links: nt.links.new(b.inputs["Alpha"].links[0].from_socket, fac.inputs[0])
    for a, c in ((mul.outputs[0], t.inputs[0]), (fac.outputs[0], mx.inputs[0]), (b.outputs[0], mx.inputs[1]), (t.outputs[0], mx.inputs[2]), (mx.outputs[0], out.inputs[0])): nt.links.new(a, c)

M = {
    "floor": mat("floor", set="herringbone_parquet", tint=(1.0, 0.92, 0.82)),
    "plaster": mat("plaster", (0.80, 0.755, 0.69), 0.9, set="white_plaster_02", maps=("nor",), nstr=0.6),
    "oak": mat("oak", set="oak_veneer_01", nstr=0.45),
    "walnut": mat("walnut", rough=0.45, set="oak_veneer_01", maps=("diff", "nor"), tint=(0.42, 0.29, 0.22), nstr=0.15),  # satin: the veneer's own roughness map streaks it pale along the grain
    "deck": mat("deck", set="wood_planks", tint=(0.78, 0.73, 0.70)),
    "stone": mat("stone", set="plain_rock", tint=(0.92, 0.90, 0.86)),  # art/rock.py
    "stone_tan": mat("stone_tan", set="plain_rock", tint=(0.98, 0.86, 0.70)),
    "stone_slate": mat("stone_slate", set="plain_rock", tint=(0.62, 0.65, 0.68)),
    "linen": mat("linen", (0.83, 0.79, 0.73), 0.95, set="rough_linen", maps=("nor", "arm"), nstr=0.9),
    "curtain": mat("curtain", (0.86, 0.81, 0.73), 0.95, set="rough_linen", maps=("nor", "arm"), nstr=0.9),
    "taupe": mat("taupe", (0.36, 0.30, 0.245), 0.95, set="rough_linen", maps=("nor", "arm"), nstr=1.0),
    "throw": mat("throw", (0.23, 0.19, 0.30), 0.95, set="poly_wool_herringbone", maps=("nor", "arm"), nstr=1.0),
    "teddy": mat("teddy", rough=1.0, set="curly_teddy_natural", maps=("diff", "nor")),
    "black": mat("black", (0.018, 0.017, 0.016), 0.38, 0.6),
    "brass": mat("brass", (0.72, 0.52, 0.28), 0.28, 1.0),
    "screenbody": mat("screenbody", (0.03, 0.03, 0.033), 0.32, 0.3),
    "alu": mat("alu", (0.62, 0.62, 0.64), 0.33, 1.0),
    "keys": mat("keys", (0.05, 0.05, 0.055), 0.6),
    "page": mat("page", (0.82, 0.77, 0.66), 0.95),
    "pot": mat("pot", (0.60, 0.57, 0.53), 0.75, set="white_plaster_02", maps=("nor",), nstr=0.8),
    "pooltile": mat("pooltile", (0.03, 0.055, 0.06), 0.35),
    "led": mat("led", (0.9, 0.85, 0.75), 0.6),
    "roof": mat("roof", (0.06, 0.06, 0.063), 0.55, 0.4),
    "pad": mat("pad", (0.52, 0.52, 0.54), 0.26, 1.0),
    "chrome": mat("chrome", (0.86, 0.86, 0.87), 0.09, 1.0),
    "capa": mat("capa", (0.74, 0.69, 0.60), 0.55),
    "capb": mat("capb", (0.085, 0.08, 0.10), 0.55),
    "mouse": mat("mouse", (0.13, 0.12, 0.13), 0.62),
    "capc": mat("capc", (0.72, 0.20, 0.04), 0.5),
    "ceramic": mat("ceramic", (0.10, 0.16, 0.17), 0.22),
    "coffee": mat("coffee", (0.028, 0.012, 0.005), 0.06),
    "vinyl": mat("vinyl", (0.008, 0.008, 0.009), 0.24),
    "label": mat("label", (0.62, 0.30, 0.09), 0.6),
    "cone": mat("cone", (0.028, 0.028, 0.030), 0.7),
    "enamel": mat("enamel", (0.80, 0.77, 0.70), 0.22),
    "face": mat("face", (0.80, 0.77, 0.71), 0.6),
    "note": mat("note", (0.86, 0.66, 0.12), 0.9),
    "spines": mat("spines", (0.22, 0.17, 0.14), 0.6),
}
translucent(M["curtain"], .5, (1, .95, .86))
BOOKC = [(.16, .10, .08), (.45, .36, .25), (.07, .10, .14), (.30, .11, .08), (.55, .50, .42), (.10, .14, .10), (.22, .18, .28), (.62, .42, .20), (.05, .05, .055)]
BOOKS = [mat(f"book{i}", c, 0.8) for i, c in enumerate(BOOKC)]

# ---------------------------------------------------------------- helpers
def link(o, group):
    S.collection.objects.link(o); o["g"] = group; return o

def boxuv(me, scale=1.0, grain=None):
    """World-scale box projection. `grain` is the world axis the texture's V runs along."""
    uv = me.uv_layers.get("UVMap") or me.uv_layers.new(name="UVMap")
    ox, oy = random.random(), random.random()
    for p in me.polygons:
        n = p.normal; a = max(range(3), key=lambda i: abs(n[i])); ax = [i for i in range(3) if i != a]
        u_ax, v_ax = ax
        if grain is not None and grain in ax: v_ax = grain; u_ax = next(i for i in ax if i != grain)
        for li in p.loop_indices:
            c = me.vertices[me.loops[li].vertex_index].co
            uv.data[li].uv = (c[u_ax] / scale + ox, c[v_ax] / scale + oy)

def finish(o, m, group, scale=1.0, grain=None, bevel=0.0, seg=1):
    me = o.data
    if bevel:
        bm = bmesh.new(); bm.from_mesh(me)
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=seg, affect="EDGES", profile=0.5)
        bm.to_mesh(me); bm.free()
        for p in me.polygons: p.use_smooth = True
    me.update(); boxuv(me, scale, grain)
    me.materials.clear(); me.materials.append(m if not isinstance(m, str) else M[m])
    link(o, group)
    if bevel:
        md = o.modifiers.new("wn", "WEIGHTED_NORMAL"); md.keep_sharp = False; md.weight = 100
    return o

def box(name, x, y, z, m, group="shell", bevel=0.004, scale=1.0, grain=None, rot=None, seg=1):
    """x,y,z are (min,max) ranges."""
    me = bpy.data.meshes.new(name); bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = Vector((x[0] + (v.co.x + .5) * (x[1] - x[0]), y[0] + (v.co.y + .5) * (y[1] - y[0]), z[0] + (v.co.z + .5) * (z[1] - z[0])))
    bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me)
    finish(o, m, group, scale, grain, bevel, seg)
    if rot: o.matrix_world = rot
    return o

def mesh(name, V, F, m, group, scale=.3, rot=None, smooth=True):
    me = bpy.data.meshes.new(name); me.from_pydata(V, [], F); o = bpy.data.objects.new(name, me)
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    for p in me.polygons: p.use_smooth = smooth
    finish(o, m, group, scale)
    md = o.modifiers.new("wn", "WEIGHTED_NORMAL"); md.keep_sharp = False; md.weight = 100
    if rot: o.matrix_world = rot
    return o

def rr(w, d, r, n=6):
    """outline of a rounded rectangle"""
    r = max(1e-4, min(r, w / 2 - 1e-5, d / 2 - 1e-5)); out = []
    for cx, cy, a0 in ((w/2 - r, d/2 - r, 0), (r - w/2, d/2 - r, 90), (r - w/2, r - d/2, 180), (w/2 - r, r - d/2, 270)):
        for i in range(n + 1): a = math.radians(a0 + 90 * i / n); out.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return out

def rbox(name, w, d, z0, z1, m, r=.01, e=.003, group="furn", rot=None, scale=1.0, n=6, k=3):
    """slab with corner radius r and edges rolled over by e; caps carry inner rings so baked vertex light has somewhere to live"""
    prof = [(e * (1 - math.sin(i / k * math.pi / 2)), z0 + e * (1 - math.cos(i / k * math.pi / 2))) for i in range(k + 1)]
    prof += [(i, z0 + z1 - z) for i, z in prof[::-1]]
    rings = [[(x, y, z) for x, y in rr(w - 2 * i, d - 2 * i, r - i, n)] for i, z in prof]
    if group[:2] in ("i_", "pr"):
        for f in (.82, .55, .25):
            inner = [(x * f, y * f) for x, y in rr(w - 2 * e, d - 2 * e, r - e, n)]
            rings = [[(x, y, z0) for x, y in inner], *rings, [(x, y, z1) for x, y in inner]]
    q = len(rings[0]); V = [p for g in rings for p in g]
    F = [(a * q + i, a * q + (i + 1) % q, (a + 1) * q + (i + 1) % q, (a + 1) * q + i) for a in range(len(rings) - 1) for i in range(q)]
    F += [tuple(range(q))[::-1], tuple((len(rings) - 1) * q + i for i in range(q))]
    return mesh(name, V, F, m, group, scale, rot)

def tube(name, pts, r, m, group, seg=12, scale=.3, rot=None):
    """a pipe through pts; r is one radius or one per point"""
    P = [Vector(p) for p in pts]; R = r if isinstance(r, (list, tuple)) else [r] * len(P); V, F = [], []
    up = Vector((0, 0, 1)) if abs((P[1] - P[0]).normalized().z) < .9 else Vector((1, 0, 0))
    for i, p in enumerate(P):
        t = (P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]).normalized(); a = t.cross(up).normalized(); b = t.cross(a); up = -b if b.dot(up) < 0 else b
        V += [p + (a * math.cos(q) + b * math.sin(q)) * R[i] for q in (2 * math.pi * j / seg for j in range(seg))]
    for i in range(len(P) - 1): F += [(i * seg + j, i * seg + (j + 1) % seg, (i + 1) * seg + (j + 1) % seg, (i + 1) * seg + j) for j in range(seg)]
    F += [tuple(range(seg))[::-1], tuple((len(P) - 1) * seg + j for j in range(seg))]
    return mesh(name, [tuple(v) for v in V], F, m, group, scale, rot)
def rod(name, a, b, r, m, group, seg=12, rot=None):
    a, b = Vector(a), Vector(b); return tube(name, [a.lerp(b, i / 4) for i in range(5)], r, m, group, seg, rot=rot)

def keycap(name, cx, cy, w, d, z0, h, m, group, rot, taper=.0012):
    V = [(cx + sx * (w / 2 - q), cy + sy * (d / 2 - q), z) for q, z in ((0, z0), (taper, z0 + h)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    F = [(0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    me = bpy.data.meshes.new(name); me.from_pydata(V, [], F); bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    o = finish(bpy.data.objects.new(name, me), m, group, 1.0, None, min(.0012, h * .3)); o.matrix_world = rot
    return o
# the same layout src/room/screens.ts prints its legends for, 0.2 mm per pixel on a 1400 x 600 canvas
ROWS = ["esc 1 2 3 4 5 6 7 8 9 0 - = del", "tab q w e r t y u i o p [ ] \\", "caps a s d f g h j k l ; ' return", "shift z x c v b n m , . / shift", "fn ctrl opt cmd _ cmd opt < v >"]
WIDE = {"del": 1.5, "tab": 1.5, "caps": 1.8, "return": 1.75, "shift": 2.2, "_": 5.4, "cmd": 1.25, "\\": 1.05}
def keyboard(px, z0, h, pick, group, rot, gap, taper):
    for r, row in enumerate(ROWS):
        ks = row.split(" "); u = 1376 / sum(WIDE.get(k, 1) for k in ks); x = 12.0
        for k in ks:
            w = u * WIDE.get(k, 1)
            keycap("key", (x + w / 2 - 700) * px, (300 - (12 + (r + .5) * 115.2)) * px, w * px - gap, 115.2 * px - gap, z0, h, pick(k, r), group, rot, taper); x += w

def curve(P, step, keep=0.0, bend=True):
    """resamples a line through points so none lie further apart than step. Spans up to `keep` long stay as they are; the rest bend smoothly through the points"""
    P = [Vector(p) for p in P]; D = [(b - a).length for a, b in zip(P, P[1:])]; n = len(P)
    T = [((P[i + 1] - P[i]) / D[i] * D[i - 1] + (P[i] - P[i - 1]) / D[i - 1] * D[i]) / (D[i] + D[i - 1]) if 0 < i < n - 1 else (P[min(i + 1, n - 1)] - P[max(i - 1, 0)]).normalized() for i in range(n)]; out = [P[0]]
    for i in range(n - 1):
        k = 1 if D[i] <= keep else math.ceil(D[i] / step)
        for t in (j / k for j in range(1, k + 1)):
            h = t * t * (3 - 2 * t); out.append(P[i].lerp(P[i + 1], h) + (T[i] * (t * (1 - t) ** 2) - T[i + 1] * (t * t * (1 - t))) * D[i] if bend else P[i].lerp(P[i + 1], t))
    return out

def lathe(name, prof, loc, m, group="props", seg=40, scale=.3, smooth=False, step=.02):
    """turns a profile of (radius, height). Without a lightmap baked light lives in the rings, so they sit close together; smooth profiles curve through their points, lips stay crisp"""
    me = bpy.data.meshes.new(name); bm = bmesh.new(); rings = []; prof = curve([(r, z, 0) for r, z in prof], step, .0045 if smooth else 0, smooth)
    for r, z, _ in prof: rings.append([bm.verts.new((r * math.cos(t), r * math.sin(t), z)) for t in (2 * math.pi * i / seg for i in range(seg))])
    for a, b in zip(rings, rings[1:]):
        for i in range(seg): bm.faces.new((a[i], a[(i + 1) % seg], b[(i + 1) % seg], b[i]))
    for a, b, g in ((prof[0], prof[1], rings[0]), (prof[-1], prof[-2], rings[-1])):
        if abs(a.y - b.y) > 1e-6 or b.x > a.x: bm.faces.new(g)  # a flat disc is its own lid
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces: f.smooth = len(f.verts) == 4
    bm.to_mesh(me); bm.free(); o = bpy.data.objects.new(name, me); finish(o, m, group, scale); o.location = loc
    md = o.modifiers.new("wn", "WEIGHTED_NORMAL"); md.keep_sharp = False; md.weight = 100
    return o

def ring(name, w, h, t, z0, z1, m, group, bevel, rot, scale=1.0, seg=1):
    """a mitred frame, w x h outside and t wide, in one piece; the grain follows each side round"""
    R4 = lambda a, b, z: [(x * a / 2, y * b / 2, z) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    V = R4(w, h, z0) + R4(w, h, z1) + R4(w - 2 * t, h - 2 * t, z1) + R4(w - 2 * t, h - 2 * t, z0); F = [(a + i, a + (i + 1) % 4, b + (i + 1) % 4, b + i) for a, b in ((0, 4), (4, 8), (8, 12), (12, 0)) for i in range(4)]
    me = bpy.data.meshes.new(name); me.from_pydata(V, [], F); bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.bevel(bm, geom=[e for e in bm.edges if e.calc_face_angle() > .1], offset=bevel, segments=seg, affect="EDGES", profile=.5); bm.to_mesh(me); bm.free()
    for p in me.polygons: p.use_smooth = True
    o = finish(bpy.data.objects.new(name, me), m, group, scale); uv = me.uv_layers["UVMap"].data; o.matrix_world = rot; off = [random.random() for _ in range(8)]
    md = o.modifiers.new("wn", "WEIGHTED_NORMAL"); md.keep_sharp = False; md.weight = 100
    for p in me.polygons:
        c = p.center; flat = h / 2 - abs(c.y) < w / 2 - abs(c.x); k = (0 if c.y < 0 else 1) if flat else (2 if c.x < 0 else 3)
        for l in p.loop_indices: v = me.vertices[me.loops[l].vertex_index].co; uv[l].uv = (((v.y if flat else v.x) + v.z) / scale + off[k], (v.x if flat else v.y) / scale + off[k + 4])
    return o

# rows of the nine planks in the photo, between their seams
PLANKS = [(4, 277), (282, 511), (516, 757), (765, 963), (968, 1175), (1182, 1424), (1429, 1633), (1637, 1841), (1847, 2046)]
def plank(x, y, z, along, rng):
    """one deck board, up to 2.4 m: it shows a strip from inside a single printed plank, never a printed seam"""
    R = (x, y, z); o = box("deck", x, y, z, "deck", bevel=.004, scale=2.4); me = o.data; uv = me.uv_layers["UVMap"].data; L = R[along][1] - R[along][0]
    T, W = sorted((i for i in range(3) if i != along), key=lambda i: R[i][1] - R[i][0]); a, b = rng.choice(PLANKS); a = rng.uniform(a + 8, b - 158); u0 = rng.uniform(.004, max(.004, .996 - L / 2.4)); flip = rng.random() < .5
    for l in me.loops:
        c = me.vertices[l.vertex_index].co; u = u0 + (c[along] - R[along][0]) / 2.4 * .992; row = a + 150 * (c[W] - R[W][0]) / (R[W][1] - R[W][0]) + (R[T][1] - c[T]) * 400
        uv[l.index].uv = (1 - u if flip else u, 1 - row / 2048)
    return o
def planks(x, y, z, along, rng, near=((),) * 4):
    """boards of random length end to end, joints on the joists, which lie 40 cm apart. `near` holds the joints of the rows before: none lands where one did two rows back,
    and seldom four rows back, or they line up in columns and stairs. Returns `near` moved on by this row"""
    R = [x, y, z]; lo, hi = R[along]; a = lo; cut = []; clear = lambda b, rows: all(abs(b - c) > .05 for r in rows for c in r)
    while a < hi - .01:
        ok = [b for b in (a + .4 * k for k in range(1 if a == lo else 3, 7)) if clear(b, near[-2:])] or [a + 2.4]; b = rng.choice(ok)
        if not clear(b, near): b = rng.choice(ok)
        b = min(hi, b); b = hi if hi - b < .3 and hi - a <= 2.4 else b
        R[along] = (a + (.0015 if a > lo else 0), b - (.0015 if b < hi else 0)); plank(*R, along, rng); cut += [b] * (b < hi); a = b
    return near[1:] + (tuple(cut),)

def stone(name, x, y, z, m, group="ext", r=.03, rough=.01, scale=2.0, cell=.16, fine=True, rot=None):
    """a block with worn, uneven edges: a box whose corners are rolled over by r, then weathered by noise"""
    H = [(b - a) / 2 for a, b in (x, y, z)]; C = Vector([(a + b) / 2 for a, b in (x, y, z)]); r = min(r, *(h * .9 for h in H)); q = Vector([random.uniform(-50, 50) for _ in range(3)]); G = []
    for h in H:
        n = max(1, round((2 * h - 2 * r) / cell)); e = [-h, -h + r * .45] if fine else [-h]; G.append(e + [-h + r + (2 * h - 2 * r) * i / n for i in range(n + 1)] + [-v for v in e[::-1]])
    V, at, F = [], {}, []
    def vert(*I):
        if I not in at:
            p = Vector([G[i][k] for i, k in enumerate(I)]); c = Vector([max(r - h, min(h - r, v)) for v, h in zip(p, H)]); n = (p - c).normalized(); p = c + n * r; w = p * 1.0 + q
            at[I] = len(V); V.append(p + C + n * rough * (noise.noise(w * 4) + .6 * noise.noise(w * 11)))
        return at[I]
    for a in range(3):
        b, c = [i for i in range(3) if i != a]
        for end in (0, len(G[a]) - 1):
            for i in range(len(G[b]) - 1):
                for j in range(len(G[c]) - 1):
                    I = []
                    for di, dj in ((0, 0), (1, 0), (1, 1), (0, 1)): t = [0, 0, 0]; t[a], t[b], t[c] = end, i + di, j + dj; I.append(vert(*t))
                    F.append(I)
    return mesh(name, V, F, m, group, scale, rot)

def shift(o, where, move):
    """moves the loose pieces of a downloaded model that `where(lo, hi)`, their world bounds, picks out: move maps a world point, None drops the piece"""
    bm = bmesh.new(); bm.from_mesh(o.data); W = o.matrix_world.copy(); I = W.inverted(); seen = set(); n = 0; dead = []
    for v in bm.verts:
        if v in seen: continue
        st, isl = [v], []; seen.add(v)
        while st:
            a = st.pop(); isl.append(a)
            for b in (e.other_vert(a) for e in a.link_edges):
                if b not in seen: seen.add(b); st.append(b)
        P = [W @ a.co for a in isl]
        if where([min(p[i] for p in P) for i in range(3)], [max(p[i] for p in P) for i in range(3)]):
            n += 1
            if not move: dead += isl; continue
            for a, p in zip(isl, P): a.co = I @ move(p)
    assert n, (o.name, "has no such piece"); bmesh.ops.delete(bm, geom=dead, context="VERTS"); bm.to_mesh(o.data); bm.free()

def asset(key, loc, rotz=0.0, scale=1.0, group="props", pick=None, decimate=None, rename=None, rot=None, recenter=False):
    """Imports a downloaded glTF, joins it, drops it at loc."""
    before = set(bpy.data.objects)
    p = os.path.join(SRC, key, key + ".gltf")
    bpy.ops.import_scene.gltf(filepath=p if os.path.exists(p) else os.path.join(SRC, key, key + ".glb"))
    new = [o for o in bpy.data.objects if o not in before]
    ms = [o for o in new if o.type == "MESH"]
    keep = [o for o in ms if pick is None or pick(o.name)]
    assert keep, (key, [o.name for o in ms])
    bpy.context.view_layer.update()
    for o in keep:
        w = o.matrix_world.copy(); o.animation_data_clear(); o.constraints.clear(); o.parent = None; o.data = o.data.copy(); o.data.transform(w); o.matrix_world = Matrix()
        for md in list(o.modifiers): o.modifiers.remove(md)
    for o in new:
        if o not in keep: bpy.data.objects.remove(o)
    for o in keep:
        if any(k in o.name for k in ("pebbles", "_dirt")):
            md = o.modifiers.new("d", "DECIMATE"); md.ratio = .07; bpy.context.view_layer.objects.active = o; bpy.ops.object.modifier_apply(modifier="d")
    bpy.ops.object.select_all(action="DESELECT")
    for o in keep: o.select_set(True)
    bpy.context.view_layer.objects.active = keep[0]
    if len(keep) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    if decimate:
        md = o.modifiers.new("d", "DECIMATE"); md.ratio = decimate; bpy.ops.object.modifier_apply(modifier="d")
    if recenter:
        c = [v.co for v in o.data.vertices]
        mn = Vector([min(v[i] for v in c) for i in range(3)]); mx = Vector([max(v[i] for v in c) for i in range(3)])
        o.data.transform(Matrix.Translation(-Vector(((mn.x + mx.x) / 2, (mn.y + mx.y) / 2, mn.z))))
    o.data.uv_layers[0].name = "UVMap"
    while len(o.data.uv_layers) > 1: o.data.uv_layers.remove(o.data.uv_layers[-1])
    o.matrix_world = Matrix.Translation(loc) @ ((rot or Euler((0, 0, math.radians(rotz)))).to_matrix().to_4x4()) @ Matrix.Scale(scale, 4)
    o.name = rename or key; o["g"] = group
    for c in list(o.users_collection): c.objects.unlink(o)
    S.collection.objects.link(o)
    for m in o.data.materials:  # sun comes through leaves, yellower than it went in
        if any(k in m.name for k in ("leaves", "potted_plant_04")): translucent(m, .45, (1.25, 1.3, .45))
    return o

def screen(name, w, h, loc, rot, m=None, r=0.0, R=0.0):
    """A UV 0..1 panel, with rounded corners r or bent to a cylinder of radius R; runtime swaps in a live canvas."""
    if R: n = 40; V = [(R * math.sin((i / n - .5) * w / R), R * math.cos((i / n - .5) * w / R) - R, (j - .5) * h) for i in range(n + 1) for j in (0, 1)]; F = [(2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1) for i in range(n)]; U = [(i / n, j) for i in range(n + 1) for j in (0, 1)]
    else:
        o2 = rr(w, h, r) if r else [(w/2, h/2), (-w/2, h/2), (-w/2, -h/2), (w/2, -h/2)]
        V = [(x, 0, z) for x, z in o2]; F = [tuple(range(len(V)))[::-1]]; U = [(x / w + .5, z / h + .5) for x, z in o2]
    me = bpy.data.meshes.new(name); me.from_pydata(V, [], F); me.update()
    if me.polygons[0].normal.y > 0: me.flip_normals()
    uv = me.uv_layers.new(name="UVMap")
    for l in me.loops: uv.data[l.index].uv = U[l.vertex_index]
    o = bpy.data.objects.new(name, me); me.materials.append(m or M["screenbody"]); link(o, "dyn"); o.location = loc; o.rotation_euler = rot
    return o

def apply(o, kind, **k):
    md = o.modifiers.new("m", kind)
    for a, b in k.items(): setattr(md, a, b)
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o; bpy.ops.object.modifier_apply(modifier="m")

def sheet(name, w, l, nu, nv, at, m, group, scale=.5, filled=True):
    """cloth to be: one layer, or two sewn round the edge. at(x, y, side) places a point of the flat w x l cloth; its flat place is kept as px, py, ps"""
    me = bpy.data.meshes.new(name); bm = bmesh.new(); rim = {}; P = [bm.verts.layers.float.new(k) for k in ("px", "py", "ps")]; uv = bm.loops.layers.uv.new("UVMap"); ox, oy = random.random(), random.random()
    for s in (1, -1) if filled else (1,):
        g = {}
        for i in range(nu + 1):
            for j in range(nv + 1):
                edge = filled and (i in (0, nu) or j in (0, nv)); q = (i / nu * w, j / nv * l, 0 if edge else s); v = rim.get((i, j)) if edge else None
                if not v:
                    v = bm.verts.new(at(*q))
                    for k, a in zip(P, q): v[k] = a
                    if edge: rim[(i, j)] = v
                g[(i, j)] = v
        for i in range(nu):
            for j in range(nv):
                q = (g[(i, j)], g[(i + 1, j)], g[(i + 1, j + 1)], g[(i, j + 1)]); f = bm.faces.new(q if s > 0 else q[::-1]); f.smooth = True
                for c in f.loops: c[uv].uv = (c.vert[P[0]] / scale + ox, c.vert[P[1]] / scale + oy)
    if filled: bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me); bm.free(); o = bpy.data.objects.new(name, me); me.materials.append(M[m]); link(o, group); return o

def settle(o, colliders, frames, pressure=0, stiff=(30, 30, 10), bend=.8, gap=.006):
    """lets it fall, then freezes it"""
    for c in colliders:
        k = next((k for k in c.modifiers if k.type == "COLLISION"), None) or c.modifiers.new("col", "COLLISION"); k.settings.thickness_outer = gap; k.settings.cloth_friction = 30
    md = o.modifiers.new("cloth", "CLOTH"); cs = md.settings; cc = md.collision_settings
    cs.quality = 6; cs.mass = .3; cs.tension_stiffness, cs.compression_stiffness, cs.shear_stiffness = stiff; cs.bending_stiffness = bend
    cs.use_pressure = pressure > 0; cs.uniform_pressure_force = pressure
    cc.collision_quality = 3; cc.distance_min = gap; cc.use_self_collision = True; cc.self_distance_min = .006; cc.self_friction = 30
    md.point_cache.frame_start = 1; md.point_cache.frame_end = frames
    for f in range(1, frames + 1): S.frame_set(f)
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier="cloth"); S.frame_set(1); apply(o, "SUBSURF", levels=1)

def wander(seed, size, n=384):
    """smooth random fields, unit variance, for the size of feature asked"""
    rng = np.random.default_rng(seed); f = np.hypot(np.fft.fftfreq(n, size / n)[:, None], np.fft.rfftfreq(n, size / n)[None])
    def field(scale): a = np.fft.irfft2(np.fft.rfft2(rng.normal(size=(n, n))) * np.exp(-(f * scale) ** 2), s=(n, n)); return a / a.std()
    return field

def creases(push, size, wave=.09, slope=.45, steps=130, seed=0):
    """Crumples a sheet of size x size metres: pressed together along `push` (strength 0..1, angle), it buckles into folds that merge and is then scaled to `slope`.
    h' = -B lap^2 h - div(push (push . grad h)) + div(|grad h|^2 grad h), solved by FFT. Returns the height as a function of the flat place."""
    n = 384; X, Y = np.meshgrid(np.arange(n) * size / n, np.arange(n) * size / n); m, a = push(X, Y, wander(seed, size)); m = np.clip(m, 0, 1); c, s = np.cos(a) * m, np.sin(a) * m
    ky, kx = 2j * np.pi * np.fft.fftfreq(n, size / n)[:, None], 2j * np.pi * np.fft.rfftfreq(n, size / n)[None]; k2 = -(kx * kx + ky * ky).real
    B = (wave / (2 * np.pi)) ** 2 / 2; dt = 2.4 * B; lin = 1 / (1 + dt * (B * k2 * k2 + .6 * k2 + .16 / wave ** 2)); f, inv = np.fft.rfft2, lambda q: np.fft.irfft2(q, s=(n, n))
    h = f(np.random.default_rng(seed).normal(size=(n, n))) * np.exp(-k2 * (wave / 9) ** 2) * wave * .02
    for _ in range(steps):
        hx, hy = inv(kx * h), inv(ky * h); q = hx * c + hy * s; t = np.minimum(hx * hx + hy * hy, 3) + .35 * (1 - m) - .6
        h = (h - dt * (kx * f(q * np.cos(a) - t * hx) + ky * f(q * np.sin(a) - t * hy))) * lin
    h = inv(h) * slope; assert np.isfinite(h).all(), "the folds blew up"
    def at(x, y): u, v = np.mod(np.asarray(x) / size * n, n), np.mod(np.asarray(y) / size * n, n); i, j = u.astype(int) % n, v.astype(int) % n; p, q = u % 1, v % 1; i2, j2 = (i + 1) % n, (j + 1) % n; return (h[j, i] * (1 - p) + h[j, i2] * p) * (1 - q) + (h[j2, i] * (1 - p) + h[j2, i2] * p) * q
    return at

def crumple(o, height):
    """pushes the cloth out along its normals by height(px, py, ps)"""
    me = o.data; n = len(me.vertices); g = lambda k: (lambda a: (me.attributes[k].data.foreach_get("value", a), a)[1])(np.empty(n, np.float32))
    co, no = np.empty(n * 3, np.float32), np.empty(n * 3, np.float32); me.vertices.foreach_get("co", co); me.vertices.foreach_get("normal", no)
    me.vertices.foreach_set("co", (co.reshape(-1, 3) + no.reshape(-1, 3) * height(g("px"), g("py"), g("ps"))[:, None]).ravel().astype(np.float32)); me.update()
def trim(o, dead):
    """drops the faces dead(px, py, ps) says nobody can see"""
    bm = bmesh.new(); bm.from_mesh(o.data); L = [bm.verts.layers.float[k] for k in ("px", "py", "ps")]
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if dead(*(sum(v[k] for v in f.verts) / len(f.verts) for k in L))], context="FACES"); bm.to_mesh(o.data); bm.free()
ramp = lambda a, lo, hi: (lambda t: t * t * (3 - 2 * t))(np.clip((np.asarray(a) - lo) / (hi - lo), 0, 1))

# ---------------------------------------------------------------- architecture
X0, X1, Y0, Y1 = -4.5, 4.5, -3.5, 3.5
T = .25
box("floor", (X0 - .02, X1 + .02), (Y0 - .02, Y1 + .02), (-.12, 0), "floor", bevel=0, scale=1.9)
box("wall_back_l", (X0 - T, .55), (Y0 - T, Y0), (-.45, CEIL_BACK + .06), "plaster", bevel=0, scale=2.2)
box("wall_back_r", (1.65, X1 + T), (Y0 - T, Y0), (-.45, CEIL_BACK + .06), "plaster", bevel=0, scale=2.2)
box("wall_back_t", (.55, 1.65), (Y0 - T, Y0), (2.2, CEIL_BACK + .06), "plaster", bevel=0, scale=2.2)
# entrance door (closed) with reveal
box("entry_door", (.59, 1.61), (Y0 - .14, Y0 - .08), (-.06, 2.17), "walnut", scale=1.4, grain=2)
for a, b in (((.55, .59), (0, 2.2)), ((1.61, 1.65), (0, 2.2))): box("entry_jamb", a, (Y0 - .2, Y0 + .01), b, "oak", scale=1.2, grain=2)
box("entry_head", (.55, 1.65), (Y0 - .2, Y0 + .01), (2.16, 2.2), "oak", scale=1.2, grain=0)
box("entry_sill", (.55, 1.65), (Y0 - .2, Y0 + .012), (-.06, .006), "oak", scale=1.2, grain=0)
rod("entry_handle", (1.475, Y0 - .028, .74), (1.475, Y0 - .028, 1.36), .011, "brass", "shell", 20)
for z in (.82, 1.28): rod("entry_post", (1.475, Y0 - .082, z), (1.475, Y0 - .028, z), .007, "brass", "shell", 14)
LK = Matrix.Translation((1.475, Y0 - .08, 1.46)) @ Matrix.Rotation(math.pi, 4, "Z") @ Matrix.Rotation(math.pi / 2, 4, "X")
lathe("entry_lock", [(.024, 0), (.025, .002), (.0235, .004), (.011, .0045), (.0105, .009), (.001, .0092)], (0, 0, 0), "brass", "shell", 36).matrix_world = LK
rbox("entry_key", .0022, .009, .0085, .0096, "black", r=.0008, e=.0001, group="shell", rot=LK)
# side walls: solid part + glazed corners, sloped tops hidden above the ceiling
def sidewall(name, x, y0, y1, m="plaster"):
    xr = (x - T, x) if x < 0 else (x, x + T)
    pts = [(y0, -.45), (y1, -.45), (y1, ceil(y1) + .06), (y0, ceil(y0) + .06)]
    me = bpy.data.meshes.new(name); bm = bmesh.new()
    a = [bm.verts.new((xr[0], y, z)) for y, z in pts]; b = [bm.verts.new((xr[1], y, z)) for y, z in pts]
    bm.faces.new(a); bm.faces.new(b[::-1])
    for i in range(4): bm.faces.new((a[i], a[(i + 1) % 4], b[(i + 1) % 4], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    return finish(bpy.data.objects.new(name, me), m, "shell", 2.2)
GL, GR = 1.6, 1.6  # glazing starts at this y on left / right
sidewall("wall_left", X0, Y0, GL); sidewall("wall_right", X1, Y0, GR)
box("switch", (1.80, 1.882), (Y0 - .002, Y0 + .009), (1.06, 1.142), "enamel", bevel=.003, seg=2)
box("switch_key", (1.813, 1.869), (Y0 + .005, Y0 + .0125), (1.073, 1.129), "enamel", bevel=.0015)
for (a, b) in (((X0, .55), (Y0, Y0 + .015)), ((1.65, X1), (Y0, Y0 + .015)), ((X0, X0 + .015), (Y0, GL)), ((X1 - .015, X1), (Y0, GR))):
    box("skirt", a, b, (0, .07), "oak", bevel=.002, scale=1.2)
# timber ceiling: slats running to the view, continuing outside as the overhang soffit
ang = math.atan2(CEIL_FRONT - CEIL_BACK, 7)
OY = 5.4  # overhang edge
R = Matrix.Translation((0, Y0, CEIL_BACK)) @ Matrix.Rotation(ang, 4, "X")
L = (OY - Y0) / math.cos(ang)
def sl(name, x, y, z, m, **k): return box(name, x, y, z, m, rot=R, **k)
SKY = .62  # skylight slot runs from the back wall to this local y
sl("ceil_base", (X0 - .9, X1 + .9), (SKY, L), (.05, .10), "walnut", bevel=0, scale=1.6, grain=1)
n = 72; w = (X1 - X0 + 1.8) / n
for i in range(n):
    x = X0 - .9 + i * w; sl(f"slat{i}", (x + .012, x + w - .012), (SKY, L - .02), (.012, .055), "oak", bevel=.003, scale=1.8, grain=1)
sl("roof", (X0 - .95, X1 + .95), (SKY, L + .05), (.10, .30), "roof", bevel=.01)
sl("roof_back", (X0 - .95, X1 + .95), (-.6, -.0), (.0, .30), "roof", bevel=.01)
for x in ((X0 - .95, X0), (X1, X1 + .95)): sl("roof_side", x, (-.01, SKY + .01), (.0, .30), "roof", bevel=0)
sl("sky_reveal", (X0, X1), (SKY - .02, SKY), (.0, .30), "plaster", bevel=0)
sl("sky_glass", (X0, X1), (0, SKY - .02), (.27, .28), "black", group="glass", bevel=0)
for x in (-3.0, -1.5, 0, 1.5, 3.0): sl("sky_bar", (x - .02, x + .02), (0, SKY - .02), (.22, .30), "black", bevel=0)
for x in (-3.0, 0.0, 3.0): sl("beam", (x - .055, x + .055), (-.02, L - .25), (-.17, .03), "oak", scale=1.6, grain=1)
# front glazing
DOOR = (.1, 1.6)  # sliding opening in x
mull = [X0, -3.0, -1.45, DOOR[0], DOOR[1], 3.05, X1]
gh = ceil(Y1)
for x in mull: box("mullion", (x - .03, x + .03), (Y1 - .05, Y1 + .05), (0, gh + .05), "black", bevel=.003)
for x in (X0, X1):
    for y in (GL, 2.55): box("mullion_s", (x - .03, x + .03), (y - .03, y + .03), (0, ceil(y) + .05), "black", bevel=.003)
for a in ((X0, DOOR[0]), (DOOR[1], X1)): box("sill", a, (Y1 - .05, Y1 + .05), (0, .05), "black", bevel=.003)
box("threshold", DOOR, (Y1 - .06, Y1 + .06), (-.01, .006), "black", bevel=0)
for x in (X0, X1): box("sill_s", (x - .04, x + .04), (GL, Y1), (0, .05), "black", bevel=.003)
def pane(name, x, y, z): return box(name, x, y, z, "black", group="glass", bevel=0)
for a, b in zip(mull, mull[1:]):
    if a != DOOR[0]: pane("pane", (a + .03, b - .03), (Y1 - .006, Y1 + .006), (.05, gh))
for x in (X0, X1):
    pane("pane", (x - .006, x + .006), (GL + .03, 2.52), (.05, ceil(2.0)))
    pane("pane", (x - .006, x + .006), (2.58, Y1 - .05), (.05, ceil(3.0)))
# sliding door leaf: runtime slides it left behind the fixed pane
box("door_frame_l", (DOOR[0] + .03, DOOR[0] + .075), (Y1 - .10, Y1 - .06), (.01, gh - .02), "black", group="door", bevel=.003)
box("door_frame_r", (DOOR[1] - .075, DOOR[1] - .03), (Y1 - .10, Y1 - .06), (.01, gh - .02), "black", group="door", bevel=.003)
box("door_frame_b", (DOOR[0] + .075, DOOR[1] - .075), (Y1 - .10, Y1 - .06), (.01, .06), "black", group="door", bevel=.003)
box("door_handle", (DOOR[1] - .066, DOOR[1] - .038), (Y1 - .135, Y1 - .10), (.85, 1.35), "brass", group="door", bevel=.004)
box("door_glass", (DOOR[0] + .075, DOOR[1] - .075), (Y1 - .084, Y1 - .076), (.06, gh - .02), "black", group="doorglass", bevel=0)
# curtains, stacked at the glazing ends
RAIL = ceil(3.3) - .012
def curtain(name, x0, x1, y, seed):
    """linen gathered on a rail: even pinches at the top loosen into folds of every width on the way down, some swallow their neighbour"""
    rg = random.Random(seed); folds, nz, ns = 15, 32, 9; h = RAIL - .004 - .012; V, F, U = [], [], []
    size = [rg.uniform(.55, 1.5) for _ in range(folds)]; at = [sum(size[:i]) / sum(size) for i in range(folds + 1)]
    deep = [(1 if i % 2 else -1) * rg.uniform(.042, .080) for i in range(folds + 1)]; curl = [rg.uniform(.55, 1.3) for _ in range(folds)]; fade = [1] * (folds + 1)
    for i in rg.sample(range(2, folds - 2), 3): fade[i] = rg.uniform(-.1, .35)
    for k in range(nz + 1):
        t = k / nz; loose = min(1, t / .55); loose = loose * loose * (3 - 2 * loose); row = []
        for i in range(folds + 1):
            q = (1 - loose) * i / folds + loose * at[i]; w = .010 * noise.noise(Vector((i * 1.7, t * 1.8, seed))) * loose
            d = ((1 - loose) * (.026 if i % 2 else -.026) + loose * deep[i]) * (1 + (fade[i] - 1) * t) * (1 + .22 * noise.noise(Vector((i * 2.3, t * 2.4, seed + 9))))
            row.append((x0 + (x1 - x0) * (.5 + (q - .5) * (.94 + .08 * t)) + w, y + d + .012 * loose * noise.noise(Vector((i * .4, t * 1.2, seed + 4)))))
        u = 0; last = None
        for i in range(folds):
            (ax, ay), (bx, by) = row[i], row[i + 1]; c = curl[i] * loose
            for j in range(ns + (i == folds - 1)):
                e = j / ns; X, Y = ax + (bx - ax) * (e - c * math.sin(2 * math.pi * e) / (2 * math.pi)), ay + (by - ay) * (.5 - .5 * math.cos(math.pi * e)); u += math.hypot(X - last[0], Y - last[1]) if last else 0; last = (X, Y)
                V.append((X, Y, .012 + h * (1 - t))); U.append((u / .6, h * (1 - t) / .6))
    n = folds * ns + 1
    for k in range(nz):
        for i in range(n - 1): a = k * n + i; F.append((a, a + n, a + n + 1, a + 1))
    me = bpy.data.meshes.new(name); me.from_pydata(V, [], F); o = bpy.data.objects.new(name, me)
    for f in me.polygons: f.use_smooth = True
    finish(o, "curtain", "i_curtain", .6)
    for l in me.loops: me.uv_layers["UVMap"].data[l.index].uv = U[l.vertex_index]
    md = o.modifiers.new("s", "SOLIDIFY"); md.thickness = .004
curtain("curtain_l", -4.43, -3.82, 3.30, 1); curtain("curtain_r", 3.82, 4.43, 3.30, 4)
box("curtain_rail", (X0, X1), (3.285, 3.315), (RAIL, RAIL + .026), "black", bevel=.003)

# ---------------------------------------------------------------- terrace
DX0, DX1, DY1 = -6.6, 6.6, 8.2
PX0, PX1, PY0, PY1 = 2.3, 6.0, 5.6, 7.8
nb = 34; bw = (DY1 - Y1 - .05) / nb
dr = random.Random(12); k0 = k1 = ((),) * 4
for i in range(nb):
    y0 = Y1 + .06 + i * bw; y1 = y0 + bw; yc = (y0 + y1) / 2; B = ((y0 + .004, y1 - .004), (-.05, 0), 0, dr)
    if PY0 - .12 < yc < PY1 + .12: k0 = planks((DX0, PX0 - .16), *B, k0); k1 = planks((PX1 + .16, DX1), *B, k1)
    else: k0 = planks((DX0, DX1), *B, k0)
box("deck_sub", (DX0 + .04, PX0 - .16), (Y1 + .07, DY1 - .04), (-.6, -.06), "black", bevel=0)
box("deck_sub", (PX0 - .16, DX1 - .04), (Y1 + .07, PY0 - .13), (-.6, -.06), "black", bevel=0)
for i in range(4):  # skirt of boards round the edge
    z = (-.55 + i * .1355, -.55 + (i + 1) * .1355 - .005); k0 = planks((DX0, DX1), (DY1 - .03, DY1), z, 0, dr, k0)
    for x in (DX0, DX1 - .03): planks((x, x + .03), (Y1 + .06, DY1 - .03), z, 1, dr)
    for x in ((DX0, X0 - T - .03), (X1 + T + .03, DX1)): plank(x, (Y1 + .03, Y1 + .06), z, 0, dr)
# reflecting pool
ring("pool_rim", PX1 - PX0 + .32, PY1 - PY0 + .32, .16, -.55, .015, "stone", "shell", .009, Matrix.Translation(((PX0 + PX1) / 2, (PY0 + PY1) / 2, 0)), 2.0, 2)
box("pool_floor", (PX0, PX1), (PY0, PY1), (-.6, -.42), "pooltile", bevel=0)
# steps
for k in range(3):
    cuts = [-1.1, *sorted((dr.uniform(-.35, .05) + .12 * k, dr.uniform(.75, 1.15) - .12 * k)), 1.9]
    for a, b in zip(cuts, cuts[1:]): stone("step", (a + .0015, b - .0015), (DY1 + .36 * k, DY1 + .36 * (k + 1)), (-.75, -.15 * (k + 1)), "stone", "shell", .014, .003, 2.0, .3)
# flanking dry-stone walls keep visitors on the meadow side
def drywall(x0, x1, y):
    """courses of uneven blocks under flat cope stones; the inner end is laid flush beside the deck"""
    rg = random.Random(int(x0 * 10)); z = -.62; H = [rg.uniform(.8, 1.2) for _ in range(4)]; STONES = ("stone", "stone", "stone_tan", "stone_slate")
    box("rock", (x0 + .04, x1 - .04), (y - .15, y + .15), (-.6, .36), "stone", group="ext", bevel=0, scale=2)  # backs the joints a few cm in, so where worn corners meet they read as shallow pockets, not holes
    for row in range(5):
        cope = row == 4; h = .085 if cope else H[row] / sum(H); x = x0
        while x < x1 - .02:
            w = rg.uniform(.5, .95) if cope else rg.uniform(.22, .62); w = x1 - x if x1 - x - w < .2 else w; d = .235 if cope else rg.uniform(.185, .215); near = min(abs(x), abs(x + w)) < 8.6
            turn = Matrix.Translation((x + w / 2, y, z)) @ Matrix.Rotation(rg.uniform(-.02, .02), 4, "Z") @ Matrix.Rotation(rg.uniform(-.012, .012), 4, "Y") @ Matrix.Translation((-x - w / 2, -y, -z))
            stone("rock", (x + .003, x + w - .003), (y - d, y + d), (z, z + h + rg.uniform(-.012, .004)), rg.choice(STONES), "ext", rg.uniform(.014, .02) if cope else rg.uniform(.020, .045), .011, 2.0, .18 if near else .3, near, turn); x += w
        z += h
drywall(-14.5, -6.66, 3.6); drywall(6.66, 14.5, 3.6)
box("plinth", (X0 - T - .02, X1 + T + .02), (Y0 - T - .02, Y1 - .02), (-.6, -.13), "stone", group="ext", bevel=0, scale=2)
for a, b in ((X0 - T - .03, X0 - .03), (X1 + .03, X1 + T + .03)): stone("ledge", (a, b), (GL - .02, Y1 + .05), (-.14, -.045), "stone", "shell", .010, .002, 2.0, .3)  # what the side glass stands behind

# ---------------------------------------------------------------- desk
DKX, DKY = (-3.95, -1.75), (2.02, 2.86)
rbox("desk_top", DKX[1] - DKX[0], DKY[1] - DKY[0], .715, .755, "walnut", r=.045, e=.009, rot=Matrix.Translation((sum(DKX) / 2, sum(DKY) / 2, 0)), scale=1.5)
for x in (DKX[0] + .12, DKX[1] - .16):
    box("desk_leg", (x, x + .04), (DKY[0] + .06, DKY[0] + .10), (0, .715), "black", group="furn")
    box("desk_leg", (x, x + .04), (DKY[1] - .10, DKY[1] - .06), (0, .715), "black", group="furn")
    box("desk_leg", (x, x + .04), (DKY[0] + .06, DKY[1] - .06), (0, .03), "black", group="furn")
box("desk_drawer", (DKX[1] - .75, DKX[1] - .2), (DKY[0] + .05, DKY[1] - .1), (.62, .715), "walnut", group="furn", scale=1.5, grain=0)
box("desk_pull", (DKX[1] - .56, DKX[1] - .39), (DKY[0] + .035, DKY[0] + .05), (.66, .672), "brass", group="furn", bevel=.002)
DT = .755
rbox("mat", 1.0, .38, DT, DT + .003, "throw", r=.018, e=.0012, rot=Matrix.Translation((-2.85, 2.27, 0)))
# ultrawide monitor
mc = (-2.85, 2.66)
MR, MZ = 1.25, DT + .345  # panel curvature, panel centre height
def bent(name, w, h, y0, y1, e, m, n=48):
    pf = [((y0 + y1) / 2 + x, z) for x, z in rr(y1 - y0, h, e, 4)]; q = len(pf); V = []
    for i in range(n + 1):
        a = (i / n - .5) * w / MR; V += [(mc[0] + (MR + y) * math.sin(a), mc[1] + (MR + y) * math.cos(a) - MR, MZ + z) for y, z in pf]
    F = [(i * q + j, i * q + (j + 1) % q, (i + 1) * q + (j + 1) % q, (i + 1) * q + j) for i in range(n) for j in range(q)] + [tuple(range(q)), tuple(n * q + j for j in range(q))[::-1]]
    return mesh(name, V, F, m, "furn")
bent("mon", .816, .366, 0, .012, .0055, "screenbody"); bent("mon_back", .62, .24, .010, .034, .011, "alu")
screen("screen_monitor", .804, .3495, (mc[0], mc[1] - .0008, MZ), (0, 0, 0), R=MR)
rbox("mon_neck", .062, .02, DT + .006, MZ + .02, "alu", r=.0095, e=.002, rot=Matrix.Translation((mc[0], mc[1] + .05, 0)))
rbox("mon_hub", .10, .10, 0, .028, "alu", r=.02, e=.005, rot=Matrix.Translation((mc[0], mc[1] + .062, MZ)) @ Matrix.Rotation(math.pi / 2, 4, "X"))
rbox("mon_foot", .27, .19, DT, DT + .008, "alu", r=.06, e=.003, rot=Matrix.Translation((mc[0], mc[1] + .03, 0)))
rbox("mon_bar", .46, .022, MZ + .187, MZ + .203, "screenbody", r=.008, e=.004, rot=Matrix.Translation((mc[0], mc[1] - .004, 0)))
box("led", (mc[0] - .21, mc[0] + .21), (mc[1] - .012, mc[1] - .004), (MZ + .1855, MZ + .1872), "led", group="furn", bevel=0)
tube("mon_cable", [(mc[0], mc[1] + .07, MZ - .06), (mc[0], mc[1] + .095, MZ - .15), (mc[0] + .01, mc[1] + .10, DT + .08), (mc[0] + .03, mc[1] + .13, DT + .02), (mc[0] + .04, mc[1] + .21, DT - .02), (mc[0] + .04, mc[1] + .215, DT - .25)], .0032, "black", "furn", 8)
# mechanical keyboard: 1400 x 600 px legends at 0.24 mm per pixel
KB = Matrix.Translation((-2.87, 2.265, DT + .003))
rbox("kb", .352, .158, 0, .012, "alu", r=.012, e=.004, rot=KB)
keyboard(.00024, .0115, .0075, lambda k, r: M["capc"] if k == "esc" or k == "return" else M["capb"] if len(k) > 1 or (r == 4 and k != "_") else M["capa"], "furn", KB, .0018, .0016)
def dome(name, a, b, h, m, rot, n=30):
    """computer mouse: a superellipse footprint under a hump that leans back, with a groove between its buttons"""
    V, F = [], []
    for i in range(n + 1):
        for j in range(n + 1):
            u, v = math.sin((i / n - .5) * math.pi), math.sin((j / n - .5) * math.pi); s = (1 - abs(u) ** 2.3) ** .5 * (1 - abs(v) ** 2.5) ** .5
            V.append((u * a * (1 - .36 * v * v) ** .5 * (1 - .05 * s), v * b * (1 - .30 * u * u) ** .5, .0012 + h * s * (1 - .22 * (v + .15)) - (.0011 if i == n // 2 and v > .12 else 0)))
    F = [(i * (n + 1) + j, (i + 1) * (n + 1) + j, (i + 1) * (n + 1) + j + 1, i * (n + 1) + j + 1) for i in range(n) for j in range(n)]
    return mesh(name, V, F, m, "furn", rot=rot)
MO = Matrix.Translation((-2.56, 2.265, DT + .003)) @ Matrix.Rotation(.10, 4, "Z")
dome("mouse", .031, .056, .034, "mouse", MO)
rod("mouse_wheel", (-.0032, .030, .0230), (.0032, .030, .0230), .0065, "capc", "furn", 18, rot=MO)
# mug, pens, notes
mg = (-3.22, 2.63, DT)
lathe("mug", [(.026, 0), (.034, .003), (.0395, .012), (.041, .05), (.0405, .086), (.0392, .089), (.0372, .086), (.0368, .070)], mg, "ceramic", seg=56, smooth=True, step=.008)  # its floor well under the coffee, or the two flicker through each other
co = lathe("mug_coffee", [(.001, .079), (.0374, .079)], mg, "coffee", seg=56)  # rim tucked into the wall
if co.data.polygons[0].normal.z < 0: co.data.flip_normals()  # an open disc has no inside to face away from
tube("mug_handle", [(mg[0] - .038 - .030 * math.sin(a), mg[1], DT + .046 + .027 * math.cos(a)) for a in (math.pi * i / 14 for i in range(15))], .0052, "ceramic", "props", 12)
pc = (-3.50, 2.72, DT)
lathe("pencup", [(.034, 0), (.036, .002), (.036, .094), (.0335, .096), (.0335, .006)], pc, "black", seg=40)
for i, (a, l, mt) in enumerate(((.3, .165, "capc"), (1.7, .158, "oak"), (2.9, .17, "note"), (4.1, .15, "black"), (5.3, .162, "capa"))):
    rod("pen", (pc[0] + .012 * math.cos(a), pc[1] + .012 * math.sin(a), DT + .004), (pc[0] + .036 * math.cos(a), pc[1] + .036 * math.sin(a), DT + l), .0036, mt, "props", 8)
rbox("notes", .076, .076, DT, DT + .011, "note", r=.001, e=.0004, group="props", rot=Matrix.Translation((-2.30, 2.66, 0)) @ Matrix.Rotation(.3, 4, "Z"))
# laptop (LinkedIn Apply Assistant)
LR = Matrix.Translation((-2.05, 2.36, DT)) @ Matrix.Rotation(-.22, 4, "Z")
UP = Matrix.Rotation(math.pi / 2, 4, "X")  # lays a slab's footprint upright, its top towards the viewer
def lp(name, w, d, z0, z1, m, x=0, y=0, extra=Matrix(), **k): return rbox(name, w, d, z0, z1, m, group="i_laptop", rot=LR @ extra @ Matrix.Translation((x, y, 0)), **k)
lp("lap_base", .33, .238, .0016, .0150, "alu", r=.015, e=.0042)
lp("lap_well", .290, .122, .0146, .01508, "keys", y=.040, r=.006, e=.0002)
lp("lap_gap", .118, .074, .0146, .01506, "keys", y=-.067, r=.0075, e=.0001)
lp("lap_pad", .1165, .0725, .0146, .01525, "pad", y=-.067, r=.007, e=.0002)
for s in (-1, 1): lp("lap_grille", .009, .116, .0146, .01505, "screenbody", x=s * .1545, y=.040, r=.004, e=.0001)
lp("lap_notch", .052, .006, .0120, .01515, "screenbody", y=-.1172, r=.0025, e=.0006)
for sx in (-1, 1):
    for sy in (-1, 1): lp("lap_foot", .022, .022, 0, .003, "black", x=sx * .135, y=sy * .092, r=.0108, e=.001, n=3, k=1)
keyboard(.0002, .0150, .0011, lambda k, r: M["keys"], "i_laptop", LR @ Matrix.Translation((0, .04, 0)), .0021, .0003)
rod("lap_hinge", (-.125, .1165, .0125), (.125, .1165, .0125), .0056, "black", "i_laptop", 16, rot=LR)
hinge = Matrix.Translation((0, .1175, .0150)) @ Matrix.Rotation(math.radians(-16), 4, "X")
lp("lap_lid", .33, .222, -.0062, 0, "alu", extra=hinge @ Matrix.Translation((0, 0, .114)) @ UP, r=.015, e=.0024)
lp("lap_bezel", .322, .214, -.0004, .0005, "screenbody", extra=hinge @ Matrix.Translation((0, 0, .114)) @ UP, r=.011, e=.0004)
lp("lap_logo", .034, .034, -.00645, -.006, "chrome", extra=hinge @ Matrix.Translation((0, 0, .114)) @ UP, r=.0169, e=.0002)
lp("lap_cam", .0034, .0034, .0004, .0008, "cone", extra=hinge @ Matrix.Translation((0, 0, .2166)) @ UP, r=.0016, e=.0001)
so = screen("screen_laptop", .310, .1986, (0, 0, 0), (0, 0, 0), r=.006); so.matrix_world = LR @ hinge @ Matrix.Translation((0, -.0008, .1135))
# phone (Chatify) on a small stand
PS = Matrix.Translation((-3.62, 2.36, DT)) @ Matrix.Rotation(.45, 4, "Z")
PM = PS @ Matrix.Rotation(math.radians(-24), 4, "X")
PU = PM @ Matrix.Translation((0, 0, .0885)) @ UP
rbox("phone_frame", .0745, .1545, -.0082, -.0004, "chrome", r=.0118, e=.0026, group="i_phone", rot=PU)
rbox("phone_glass", .0722, .1522, -.0010, .0002, "screenbody", r=.0108, e=.0006, group="i_phone", rot=PU)
rbox("phone_cam", .034, .036, -.0104, -.0078, "screenbody", r=.009, e=.0012, group="i_phone", rot=PU @ Matrix.Translation((.014, .052, 0)))
for s, y, l in ((1, .030, .020), (-1, .036, .012), (-1, .018, .012)): rbox("phone_btn", .0016, l, -.0060, -.0030, "chrome", r=.0006, e=.0004, group="i_phone", rot=PU @ Matrix.Translation((s * .0374, y, 0)))
rbox("phone_stand", .078, .085, 0, .008, "walnut", r=.016, e=.003, group="i_phone", rot=PS @ Matrix.Translation((0, .030, 0)), scale=.6)
rbox("phone_lip", .060, .010, .006, .019, "walnut", r=.0045, e=.003, group="i_phone", rot=PS @ Matrix.Translation((0, -.007, 0)), scale=.6)
tube("phone_back", [(0, .030, .006), (0, .038, .05), (0, .058, .10), (0, .066, .118)], .0055, "brass", "i_phone", 14, rot=PS)
so = screen("screen_phone", .0692, .1472, (0, 0, 0), (0, 0, 0), r=.0094); so.matrix_world = PM @ Matrix.Translation((0, -.0006, .0885))
asset("binder_notebook", (-2.36, 2.18, DT), 12, 1.0, "i_notebook", pick=lambda n: "closed" in n, recenter=True)
# the clamp bites the left end of the desk, square to it, its screw wound down to the underside. The arm swings round its post (LC as modelled, LP here) so the head leans in over the desk
# and the room sees the arm side-on; the model's head aims 21 degrees off its arm, so this is the one edge where both work
LC, LP = Vector((-3.704, 2.8725, 0)), Vector((DKX[0] - .0125, 2.38, 0)); dl = asset("desk_lamp_arm_01", (-3.6814, 2.8499, DT + .0017), 225, 1.0, "i_lamp", decimate=.5)
turn = lambda a: Matrix.Translation(LP) @ Matrix.Rotation(math.radians(a), 4, "Z") @ Matrix.Translation(-LC)
shift(dl, lambda lo, hi: hi[2] < DT + .0085, lambda p: turn(45) @ p); shift(dl, lambda lo, hi: hi[2] < DT - .018 and hi[1] - lo[1] < .018, lambda p: p - Vector((0, 0, .0215)))
shift(dl, lambda lo, hi: hi[2] >= DT + .0085, lambda p: turn(35) @ p)
P = np.array([dl.matrix_world @ v.co for v in dl.data.vertices]); k = sorted({i for p in dl.data.polygons if p.material_index == dl.data.materials.find("desk_lamp_arm_01_light") for i in p.vertices})
B = P[k]; c = B.mean(0); a = np.linalg.svd(B - c)[2][0]; a = a if a[2] < 0 else -a  # the bulb's long axis, out through the shade's mouth
D = np.delete(P, k, 0) - c; D = D[np.linalg.norm(D, axis=1) < .2]; t = D @ a; rim = D[t > t.max() - .004]  # the shade round the bulb, and the ring of its mouth
S["desk_lamp"] = (c + a * (((B - c) @ a).max() + .015)).tolist()  # light.py's lamp sits just past the bulb, so the bulb never blocks it
S["desk_lamp_aim"] = a.tolist(); S["desk_lamp_cone"] = 2 * math.atan2(np.linalg.norm(rim - np.outer(rim @ a, a), axis=1).max(), t.max())  # the cone the mouth lets out from the bulb
asset("potted_plant_04", (-1.93, 2.70, DT), 40, .75, "props")
asset("modern_arm_chair_01", (-2.85, 1.42, 0), 172, 1.0, "furn")

# ---------------------------------------------------------------- bed
BX, BY = (-3.95, -2.15), (-3.38, -1.28)
bb = box("bed_base", (BX[0] - .12, BX[1] + .12), (BY[0], BY[1] + .12), (.10, .22), "walnut", group="furn", bevel=.006, scale=1.5, grain=1)
box("bed_plinth", (BX[0] + .1, BX[1] - .1), (BY[0], BY[1] - .12), (0, .10), "black", group="furn", bevel=0)
box("headboard", (-4.45, -1.2), (Y0 + .0, Y0 + .06), (.22, 1.05), "walnut", group="furn", bevel=.006, scale=1.5, grain=0)
def headpad(x0, x1, z0, z1, y, d, n=18):
    """upholstered panel: fullest in the middle, pulled in hard at its seams"""
    e = [math.sin((i / n - .5) * math.pi) for i in range(n + 1)]; w = x1 - x0; h = z1 - z0
    f = lambda u, v: (1 - abs(u) ** 14) ** .4 * (1 - abs(v) ** 12) ** .4 * (.80 + .20 * math.cos(u * 1.5) * math.cos(v * 1.5)) + .03 * noise.noise(Vector((x0 * 9 + u * 1.6, v * 1.6, 0)))
    V = [((x0 + x1) / 2 + u * w / 2, y + max(0, d * f(u, v)), (z0 + z1) / 2 + v * h / 2) for u in e for v in e]
    o = mesh("headpad", V, [(i * (n + 1) + j, (i + 1) * (n + 1) + j, (i + 1) * (n + 1) + j + 1, i * (n + 1) + j + 1) for i in range(n) for j in range(n)], "taupe", "furn", .5)
    o.data.flip_normals()  # an open sheet comes out of mesh() facing away from its bulge, into the wall
    return o
for i in range(4): headpad(-4.40 + i * .80, -4.40 + i * .80 + .785, .34, 1.0, Y0 + .058, .056)
matt = box("mattress", BX, BY, (.22, .43), "linen", group="furn", bevel=.05, seg=4, scale=.5)
fl = box("simfloor", (-6, 0), (-5, 1), (-.1, .0), "linen", group="tmp", bevel=0); hb = box("simhead", (-4.6, -1.2), (Y0 - .1, Y0 + .11), (0, 1.0), "linen", group="tmp", bevel=0)
# duvet, turned down at the head. The fold runs askew, as a hand left it
DW, HEM, FOLD, FLAP, TURN = 2.36, -1.06, 1.58, .40, .045; DL = FOLD + math.pi * TURN + FLAP
def quilt(x, d, s):
    R = .42; u, v = max(0, 1 - min(x, DW - x) / R), max(0, 1 - d / R); x += R * u * (1 - (1 - v * v / 2) ** .5) * (1 if x < DW / 2 else -1); d += R * v * (1 - (1 - u * u / 2) ** .5)  # round corners at the foot
    fold = FOLD + .14 * (x / DW - .5); r = TURN - s * .012; X = (BX[0] + BX[1]) / 2 + x - DW / 2; e = d - fold
    if e < 0: y, z = HEM - d, .50 + s * .012
    elif e < math.pi * TURN: y, z = HEM - fold - r * math.sin(e / TURN), .50 + TURN - r * math.cos(e / TURN)
    else: y, z = HEM - fold + e - math.pi * TURN, .50 + 2 * TURN - s * .012
    return (X, y, z + .02 * noise.noise(Vector((X * 2.5, y * 2.5, 3))) + .008 * noise.noise(Vector((X * 6, y * 6, 7))))
duv = sheet("duvet", DW, DL, 60, 54, quilt, "linen", "furn"); settle(duv, [matt, fl, bb, hb], 45, pressure=3)
def tug(X, Y, N):
    """folds hang down the sides and the foot, wander on top, and run across the flap"""
    side = np.maximum(ramp(X, .34, .16), ramp(X, DW - .34, DW - .16)); foot = ramp(Y, .30, .10); a = .25 + .55 * N(.9)
    return np.clip(.50 + .42 * N(.42), .12, 1) * (1 - .25 * side), np.where(foot > side, a * .25, np.where(side > .5, math.pi / 2 + a * .25, a + ramp(Y, FOLD - .1, FOLD + .1) * .6))
folds = creases(tug, 2.5, wave=.105, slope=.50, seed=3, steps=150)
crumple(duv, lambda x, d, s: np.where(s > 0, ramp(d, FOLD - FLAP + .02, FOLD - FLAP - .05), ramp(d, FOLD + .03, FOLD + .10)) * np.abs(s) * (folds(x, d) * 1.15 + .004))
trim(duv, lambda x, d, s: .12 < x < DW - .12 and (s < -.5 and .12 < d < FOLD - .1 or s > .5 and (FOLD - FLAP + .24 < d < FOLD - .1 or FOLD + .2 < d < DL - .08)))
# throw across the foot, askew, its ends left as a fringe
TW, TL, FR = 2.44, .66, .06; TM = Matrix.Translation((-2.99, -1.58, .56)) @ Matrix.Rotation(math.radians(-8), 4, "Z")
def toss(x, y, s): x, y = x - TW / 2, y - TL / 2; return TM @ Vector((x, y * (1 + .12 * math.sin(x * 1.7 + 1)), .03 * noise.noise(Vector((x * 2, y * 3, 5)))))
thr = sheet("throwbl", TW, TL, 104, 28, toss, "throw", "furn", .35, filled=False); settle(thr, [matt, fl, bb, duv], 55, stiff=(20, 20, 6), bend=.25, gap=.007)
folds = creases(lambda X, Y, N: (np.clip(.55 + .40 * N(.5), .1, 1), math.pi / 2 + .45 * N(.7)), 2.6, wave=.085, slope=.55, seed=8)
crumple(thr, lambda x, y, s: np.maximum(folds(x, y), -.002) + .003)
def fringe(o, w, cut, r=.0021):
    """the last `cut` metres at both ends become twisted strands that hang as the cloth did"""
    me = o.data; px, py = ([d.value for d in me.attributes[k].data] for k in ("px", "py")); rows = {}; rg = random.Random(4); strands = []
    for v in me.vertices:
        e = min(px[v.index], w - px[v.index])
        if e < cut + 1e-4: rows.setdefault((px[v.index] < w / 2, round(py[v.index], 4)), []).append((-e, v.co.copy()))
    trim(o, lambda x, y, s: min(x, w - x) < cut)
    for pts in rows.values():
        P = [p for _, p in sorted(pts, key=lambda t: t[0])]; P = P[:max(3, round(len(P) * rg.uniform(.75, 1)))]
        for i in range(1, len(P)): P[i] = P[i] + Vector((rg.uniform(-1, 1) * .0022 * i, rg.uniform(-1, 1) * .0022 * i, 0))
        strands.append(tube("fringe", P, [r] * (len(P) - 1) + [r * .4], "throw", "furn", 5))
    bpy.ops.object.select_all(action="DESELECT")
    for o in strands: o.select_set(True)
    bpy.context.view_layer.objects.active = strands[0]; bpy.ops.object.join()
fringe(thr, TW, FR); apply(thr, "SOLIDIFY", thickness=.011, offset=-1, use_rim_only=True)
def pillow(name, w, h, x, y, z, tilt, turn, roll, m, colliders, seed, fill=14, group="furn", scale=.5, n=(26, 20)):
    """a sewn case, blown up and dropped in place; the cloth gathers along its seams"""
    at = Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(turn), 4, "Z") @ Matrix.Rotation(math.radians(tilt), 4, "X") @ Matrix.Rotation(math.radians(roll), 4, "Z")
    def flat(x, y, s): u, v = x / w * 2 - 1, y / h * 2 - 1; r = 1 - .07 * (u * u * v * v); return at @ Vector(((x - w / 2) * r, (y - h / 2) * r, s * .02 * (1 - u * u) * (1 - v * v) + .004 * s))
    def pull(X, Y, N): ex, ey = np.minimum(X, w - X), np.minimum(Y, h - Y); e = np.minimum(ex, ey); return np.clip(ramp(e, .20, .03) * .9 + .30 * N(.25), 0, 1) * (e > 0), np.where(ex < ey, math.pi / 2, 0) + .35 * N(.3)
    o = sheet(name, w, h, *n, flat, m, group, scale); settle(o, colliders, 40, pressure=fill, bend=.6, gap=.005)
    c = creases(pull, max(w, h) + .1, wave=.05, slope=.15, seed=seed, steps=170); crumple(o, lambda x, y, s: c(x + (s < 0) * .31, y) * np.abs(s)); return o
bed = [matt, hb, duv]
for a in (("pillow0", .74, .48, -3.50, -3.17, .68, 62, 3, 0, "linen", bed, 1), ("pillow1", .74, .48, -2.62, -3.16, .67, 58, -4, 2, "linen", bed, 2)): bed = bed + [pillow(*a)]
bed = bed + [pillow("cush0", .48, .48, -3.34, -2.96, .68, 58, 8, 4, "teddy", bed, 5, 17, "soft", n=(20, 20))]  # the site grows the rug's pile on lightmapped teddy, so this one stays out
bed = bed + [pillow("cush1", .56, .34, -2.80, -2.93, .62, 55, -9, -3, "throw", bed, 6, 17, scale=.35, n=(22, 14))]
for o, k in ((duv, .5), (thr, .55), *((o, .5) for o in bed[3:])): apply(o, "DECIMATE", ratio=k)
asset("side_table_01", (-1.62, -3.12, 0), 0, .88, "furn")
asset("ceramic_vase_01", (-1.74, -3.20, .484), 0, .62, "props")
asset("modern_ceiling_lamp_01", (-1.62, -3.10, 1.10), 0, .62, "i_pend0", rename="pend_bed")
# it hangs from a brass arm on the wall: above it is only the skylight
PB = 2.12; shift(bpy.data.objects["pend_bed"], lambda lo, hi: lo[2] > 1.5035, None); rod("cord", (-1.62, -3.10, 1.497), (-1.62, -3.10, PB), .0040, "black", "i_pend0", 10)
tube("pend_arm", curve([(-1.62, Y0 + .01, 1.98), (-1.62, Y0 + .10, 1.99), (-1.62, Y0 + .26, 2.10), (-1.62, Y0 + .37, 2.145), (-1.62, Y0 + .405, 2.135), (-1.62, Y0 + .40, PB - .012)], .02), .0065, "brass", "props", 14)
lathe("pend_plate", [(.048, 0), (.049, .002), (.048, .006), (.040, .009), (.014, .011), (.0125, .020), (.001, .021)], (0, 0, 0), "brass", "props", 48).matrix_world = Matrix.Translation((-1.62, Y0, 1.98)) @ Matrix.Rotation(-math.pi / 2, 4, "X")

# ---------------------------------------------------------------- left wall: cabinet, frames
asset("modern_wooden_cabinet", (-4.20, .18, 0), 90, 1.0, "furn")
CT = .68
asset("potted_plant_02", (-4.2, 1.02, CT), 30, .72, "props", decimate=.6)
asset("Camera_01", (4.27, -1.05, .92 + .013), 250, 1.0, "props", decimate=.5)
asset("wooden_bowl_01", (-4.2, -.36, CT), 0, 1.0, "props", decimate=.5)
# record player. Local x runs along the wall, local y into it
TT = Matrix.Translation((-4.19, .40, CT)) @ Matrix.Rotation(math.pi / 2, 4, "Z")
rbox("tt_plinth", .44, .345, .014, .064, "walnut", r=.022, e=.006, group="props", rot=TT, scale=.8)
for sx in (-1, 1):
    for sy in (-1, 1): lathe("tt_foot", [(.016, 0), (.02, .003), (.02, .012), (.014, .016)], TT @ Vector((sx * .18, sy * .13, 0)), "black", seg=24)
PC = TT @ Vector((-.045, 0, 0))
lathe("tt_well", [(.152, .0635), (.152, .0655), (.149, .0655), (.149, .064)], PC, "brass", seg=72)
lathe("tt_platter", [(.10, .064), (.143, .065), (.146, .068), (.146, .077), (.144, .079), (.001, .079)], PC, "alu", "i_platter", 72)
lathe("tt_vinyl", [(.147, .0795), (.1478, .0804), (.147, .0812), (.139, .0810), (.1385, .0806), (.056, .0806), (.0555, .0810), (.051, .0810)], PC, "vinyl", "i_platter", 96)
lathe("tt_label", [(.0505, .0808), (.0505, .0812), (.0035, .0812), (.003, .0885), (.001, .0890)], PC, "label", "i_platter", 64)
AP = Vector((.165, .11, .064))
lathe("arm_base", [(.030, 0), (.031, .003), (.031, .010), (.024, .013), (.015, .015), (.0145, .032), (.012, .036), (.001, .037)], TT @ AP, "brass", "i_arm", 40)
tube("arm", [AP + Vector(p) for p in ((0, .052, .0285), (0, 0, .0285), (0, -.08, .0295), (0, -.15, .0270), (-.004, -.185, .0235), (-.010, -.205, .0215))], .0042, "chrome", "i_arm", 12, rot=TT)
rod("arm_weight", AP + Vector((0, .040, .0285)), AP + Vector((0, .072, .0285)), .0125, "black", "i_arm", 28, rot=TT)
rbox("arm_head", .016, .030, .0140, .0240, "black", r=.004, e=.0015, group="i_arm", rot=TT @ Matrix.Translation(AP + Vector((-.014, -.217, 0))) @ Matrix.Rotation(-.42, 4, "Z"))
rbox("arm_rest", .010, .016, .060, .088, "black", r=.004, e=.0015, group="props", rot=TT @ Matrix.Translation((.165, -.02, 0)))
lathe("tt_knob", [(.013, 0), (.014, .002), (.0135, .014), (.011, .016), (.001, .016)], TT @ Vector((.185, -.135, .064)), "brass", seg=32)
for k, y in enumerate((-.055, .775)):
    SP = Matrix.Translation((-4.21, y, CT)) @ Matrix.Rotation(math.pi / 2, 4, "Z")
    rbox("spk", .155, .18, 0, .25, "walnut", r=.012, e=.004, group="props", rot=SP, scale=.8)
    rbox("spk_front", .145, .24, -.001, .003, "cone", r=.008, e=.001, group="props", rot=SP @ Matrix.Translation((0, -.0905, .125)) @ UP)
    W = SP @ Matrix.Translation((0, -.0935, .088)) @ UP
    for nm, prof, mt, g in (("spk_ring", [(.060, 0), (.0605, .004), (.054, .0045), (.053, 0)], "black", "props"), ("spk_cone", [(.053, .003), (.049, .0045), (.046, .002), (.022, -.016), (.021, -.013), (.013, -.008), (.001, -.0065)], "cone", "i_cones")):
        lathe(nm, prof, (0, 0, 0), mt, g, 48).matrix_world = W
    lathe("spk_tw", [(.026, 0), (.0265, .003), (.018, .002), (.013, .004), (.006, .0065), (.001, .007)], (0, 0, 0), "black", "props", 36).matrix_world = SP @ Matrix.Translation((0, -.0935, .188)) @ UP
tube("spk_wire", [(-4.36, -.055, CT + .05), (-4.42, -.03, CT + .012), (-4.43, .1, CT + .004), (-4.42, .25, CT + .004), (-4.38, .30, CT + .03)], .0022, "black", "props", 8)
asset("ceramic_vase_03", (-4.22, -.62, CT), 20, .9, "props", decimate=.3)
asset("brass_vase_04", (-4.14, -.80, CT), 60, 1.0, "props")
for i, y in enumerate((-.62, .18, .98)):
    box("frame_back", (X0 + .002, X0 + .012), (y - .31, y + .31), (1.08, 1.90), "black", group="furn", bevel=0)
    ring("frame", .63, .83, .022, .002, .034, "walnut", "furn", .0035, Matrix(((0, 0, 1, X0), (1, 0, 0, y), (0, 1, 0, 1.49), (0, 0, 0, 1))), .7, 2)
    screen(f"art_{i}", .586, .786, (X0 + .0140, y, 1.49), (0, 0, math.radians(90)))
    box("art_glass", (X0 + .0265, X0 + .0275), (y - .293, y + .293), (1.097, 1.883), "black", group="glass", bevel=0)

# ---------------------------------------------------------------- right wall: shelf wall
SX = (4.14, 4.5); SY = (-3.3, .35)
lev = [.06, .50, .92, 1.34, 1.78, 2.22]
for z in lev: box("shelf", SX, SY, (z - .02, z + .012), "walnut", group="furn", bevel=.003, scale=1.5, grain=1)
ups = [SY[0], SY[0] + 1.22, SY[0] + 2.43, SY[1]]
for y in ups: box("upright", SX, (y - .016, y + .016), (0, 2.23), "walnut", group="furn", bevel=.003, scale=1.5, grain=2)
box("shelf_back", (4.485, 4.5), SY, (0, 2.23), "walnut", group="furn", bevel=0, scale=1.5, grain=2)
rng = random.Random(5); dealt = set()
def book(M4, t, h, d, flat=False):
    """spine rounded, facing local -x; printed at runtime (material "spines", one cell of a 2 x 16 sheet, cell colour = BOOKC). A book lying flat turns its title over, so it reads from the room"""
    b = min(.007, t * .26); arc = [(b * (1 - math.sin(a)), t * .5 - t * .5 * math.cos(a)) for a in (math.pi * i / 6 for i in range(7))]
    out = arc + [(d, t), (d, 0)]; n = len(out)
    V = [(x, y, zz) for zz in (0, h) for x, y in out]; F = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)] + [tuple(range(n))[::-1], tuple(range(n, 2 * n))]
    if len(dealt) == 32: dealt.clear()
    k = rng.randrange(2) + 2 * rng.randrange(16)
    while k in dealt: k = (k + 1) % 32  # dealt, not drawn: no title twice in one bay
    dealt.add(k); c, r = k % 2, k // 2
    mesh("book", V, F[6:], BOOKS[(r * 2 + c) % 9], "furn", 1.0, M4)
    box("pages", (b + .003, d + .002), (.0035, t - .0035), (.003, h + .0005), "page", group="furn", bevel=0, rot=M4)
    sv = [(x, y, zz) for zz in (0, h) for x, y in arc]; sf = [(i + 1, i, 7 + i, 8 + i) for i in range(6)]
    me = bpy.data.meshes.new("spine"); me.from_pydata(sv, [], sf); o = bpy.data.objects.new("spine", me); finish(o, "spines", "furn")
    for p in me.polygons: p.use_smooth = True
    for l in me.loops:
        i, top = l.vertex_index % 7, l.vertex_index >= 7
        me.uv_layers["UVMap"].data[l.index].uv = ((c + (top == flat)) / 2, 1 - (r + (6 - i if flat else i) / 6) / 16)
    o.matrix_world = M4
for li, z in enumerate(lev[:-1]):
    for bi in range(3):
        dealt.clear()
        y, yend = ups[bi] + .03, ups[bi + 1] - .03; fill = rng.choice((.42, .6, .85, .3)); y1 = y + (yend - y) * fill
        if (li, bi) in ((2, 1), (3, 2), (1, 2)): continue
        h = .25
        while y < y1:
            t = rng.uniform(.018, .046); h = rng.uniform(.20, .33); d = rng.uniform(.15, .23)
            if y + t > y1: break
            book(Matrix.Translation((4.47 - d, y, z + .013)), t, h, d); y += t + .0015
        gap = yend - y
        if gap > .16 and rng.random() < .7:  # one leans on the row
            q = rng.uniform(.16, .26); t, h2, d = .026, rng.uniform(.20, min(.27, h)), .17
            book(Matrix.Translation((4.47 - d, y + h2 * math.sin(q), z + .013)) @ Matrix.Rotation(q, 4, "X"), t, h2, d); gap -= h2 * math.sin(q) + .04
        if gap > .38:  # a few lie flat
            zz = z + .013; yy = yend - rng.uniform(.02, .06)
            for _ in range(rng.randint(2, 4)):
                t, h2, d = rng.uniform(.02, .04), rng.uniform(.21, .28), rng.uniform(.15, .20)
                book(Matrix.Translation((4.455 - d, yy - rng.uniform(0, .02), zz)) @ Matrix.Rotation(math.pi / 2, 4, "X"), t, h2, d, True); zz += t + .0008
asset("book_encyclopedia_set_01", (4.32, -.55, lev[1] + .013), 270, 1.0, "props", decimate=.18, recenter=True)
asset("chess_set", (4.30, -1.45, lev[2] + .013), 12, .58, "props", decimate=.35)
asset("tea_set_01", (4.31, -.25, lev[3] + .013), 90, .70, "props", pick=lambda n: "teapot" in n or "cup_small" in n or "sugar" in n, decimate=.4, recenter=True)
lathe("vase_a", [(.04, 0), (.075, .03), (.085, .10), (.06, .19), (.03, .235), (.036, .25), (.03, .25), (.024, .235)], (4.3, -2.66, lev[4] + .013), "pot", seg=64, smooth=True, step=.012)
lathe("vase_b", [(.05, 0), (.10, .05), (.11, .09), (.07, .13), (.075, .14), (.068, .14), (.062, .125)], (4.3, -2.56, lev[3] + .013), "pot", seg=72, smooth=True, step=.010)
asset("wicker_basket_01", (4.32, -2.65, lev[0] + .013), 90, .85, "props", decimate=.5)
# pedestal + sneaker (PLASHOE)
rbox("pedestal", .40, .40, 0, .97, "plaster", r=.018, e=.008, rot=Matrix.Translation((3.92, .92, 0)), scale=1.2)
lathe("ped_gap", [(.155, .968), (.155, .976), (.001, .976)], (3.92, .92, 0), "black", seg=64)
lathe("ped_disc", [(.164, .976), (.166, .978), (.166, .985), (.163, .988), (.10, .988), (.04, .988), (.001, .988)], (3.92, .92, 0), "brass", seg=72)
asset("shoe", (3.92, .92, 1.05), 25, 1.3, "i_shoe", rename="shoe", recenter=True)

# ---------------------------------------------------------------- lounge
def disc(name, r, loc, h, m, group, scale):
    me = bpy.data.meshes.new(name); bm = bmesh.new(); seg = 96; rings = []
    for k, (rr, z) in enumerate(((0.001, h), (r * .33, h), (r * .66, h), (r * .97, h), (r, h * .55), (r * .985, 0))):
        rings.append([bm.verts.new((rr * math.cos(t), rr * math.sin(t), z + (.003 * noise.noise(Vector((rr * 5 * math.cos(t), rr * 5 * math.sin(t), 1))) if z == h else 0))) for t in (2 * math.pi * i / seg for i in range(seg))])
    for a, b in zip(rings, rings[1:]):
        for i in range(seg): bm.faces.new((a[i], b[i], b[(i + 1) % seg], a[(i + 1) % seg]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces: f.smooth = True
    bm.to_mesh(me); bm.free(); o = bpy.data.objects.new(name, me); finish(o, m, group, scale); o.location = loc; return o
disc("rug", 1.45, (2.75, 1.75, .002), .022, "teddy", "furn", .55)
asset("mid_century_lounge_chair", (3.05, 1.02, .02), 158, 1.0, "furn")
asset("coffee_table_round_01", (2.35, 2.42, .022), 20, .72, "furn")
TT = .022 + .49 * .72
# quiz buzzer (Clutch)
bz = Vector((2.42, 2.30, TT))
lathe("buzz_base", [(.088, 0), (.094, .003), (.0965, .010), (.0965, .030), (.0945, .036), (.089, .0405), (.080, .0425), (.067, .0425), (.0655, .041), (.065, .034)], bz, "screenbody", "i_buzzer", 96)
lathe("buzz_chrome", [(.0675, .041), (.0675, .0455), (.0650, .0460), (.0638, .044), (.0638, .036)], bz, "chrome", "i_buzzer", 96)
lathe("buzz_top", [(.0625, 0), (.0625, .012)] + [(.0625 * math.cos(a), .012 + .046 * math.sin(a)) for a in (math.pi / 2 * i / 12 for i in range(1, 12))] + [(.001, .058)], bz + Vector((0, 0, .036)), mat("buzzred", (.80, .22, .02), .16), "i_buzzer_top", 96)
sau = asset("tea_set_01", (2.15, 2.62, TT), 100, .75, "props", pick=lambda n: "saucer_circular_03" in n, recenter=True, rename="saucer")
asset("tea_set_01", (2.15, 2.62, max(v.z for v in (sau.matrix_world @ v.co for v in sau.data.vertices) if math.hypot(v.x - 2.15, v.y - 2.62) < .024)), 140, .75, "props", pick=lambda n: "cup_small_01" in n, decimate=.6, recenter=True, rename="cup")
asset("modern_ceiling_lamp_01", (2.75, 1.9, 1.66), 0, 1.0, "i_pend1", rename="pend_lounge")
PL = ceil(1.9) + .010; pl = bpy.data.objects["pend_lounge"]; shift(pl, lambda lo, hi: 2.311 < lo[2] < 2.78, None); shift(pl, lambda lo, hi: lo[2] > 2.78, lambda p: p + Vector((0, 0, PL - 2.8334))); rod("cord", (2.75, 1.9, 2.30), (2.75, 1.9, PL - .03), .0048, "black", "i_pend1", 10)
# big plant by the glass
lathe("bigpot", [(.15, 0), (.19, .02), (.235, .40), (.235, .43), (.215, .43), (.21, .36), (.20, .35)], (4.0, 2.72, .0), "pot", "furn", 96, .8, smooth=True)
asset("potted_plant_02", (4.0, 2.72, .345), 80, 1.03, "props", pick=lambda n: "dirt" in n, recenter=True, rename="bigsoil")
asset("pachira_aquatica_01", (4.0, 2.72, .36), 40, .95, "props", pick=lambda n: n.endswith("_d"), recenter=True, decimate=.55)
asset("potted_plant_01", (-1.0, -3.05, 0), 70, .95, "props", decimate=.2)
# intercom (Contact) by the entrance
IC = Matrix.Translation((.36, Y0, 1.47)) @ Matrix.Rotation(math.pi, 4, "Z") @ UP
rbox("intercom_plate", .132, .232, 0, .006, "alu", r=.020, e=.002, group="i_intercom", rot=IC)
rbox("intercom", .126, .226, .004, .022, "screenbody", r=.018, e=.005, group="i_intercom", rot=IC)
screen("screen_intercom", .104, .138, (.36, Y0 + .0224, 1.495), (0, 0, math.pi), r=.008)
lathe("intercom_lens", [(.0075, .0215), (.0075, .0228), (.0052, .0232), (.0045, .0222), (.0012, .0220), (.0002, .0220)], (0, 0, 0), "chrome", "i_intercom", 32).matrix_world = IC @ Matrix.Translation((0, .104, 0))
lathe("intercom_btn", [(.0185, .0215), (.0185, .0265), (.0170, .0282), (.012, .0278), (.001, .0272)], (0, 0, 0), "brass", "i_intercom", 40).matrix_world = IC @ Matrix.Translation((0, -.074, 0))
for k in range(5):
    for s in (-1, 1): box("intercom_slot", (s * .038 - .008, s * .038 + .008), (-.0631 - k * .006, -.0609 - k * .006), (.0210, .02215), "cone", group="i_intercom", bevel=0, rot=IC)
# ukulele on the wall, real-time clock
asset("Ukulele_01", (2.55, Y0 + .045, 1.22), 180, 1.0, "i_uke", recenter=False, decimate=.8)
rod("uke_hook", (2.55, Y0, 1.645), (2.55, Y0 + .085, 1.665), .006, "brass", "props", 12)
for s in (-1, 1): rod("uke_hook", (2.55 + s * .0, Y0 + .012, 1.66), (2.55 + s * .030, Y0 + .075, 1.672), .005, "brass", "props", 12)
CK = Matrix.Translation((X1 - .001, .92, 2.06)) @ Matrix.Rotation(-math.pi / 2, 4, "Z") @ UP
CK_ = lambda nm, prof, mt, g="props", seg=96: setattr(lathe(nm, prof, (0, 0, 0), mt, g, seg), "matrix_world", CK)
CK_("clock_case", [(.168, 0), (.176, .004), (.178, .016), (.176, .030), (.172, .034), (.167, .033), (.1645, .022)], "walnut")
CK_("clock_face", [(.1645, .0224), (.12, .0224), (.06, .0224), (.001, .0224)], "face")
for i in range(60):
    big = i % 5 == 0; a = math.radians(i * 6); l = .022 if big else .009
    w = .00275 if big else .001; box("clock_tick", (-w, w), (.150 - l, .150), (.0222, .0234), "black", group="props", bevel=0, rot=CK @ Matrix.Rotation(a, 4, "Z"))
for g, w, l, b, zz, mt in (("i_hh", .009, .085, .018, .0255, "black"), ("i_mm", .0065, .128, .022, .0275, "black"), ("i_ss", .0026, .138, .036, .0296, "capc")):
    rbox(g, w, l + b, zz, zz + .0016, mt, r=w * .49, e=.0005, group=g, rot=CK @ Matrix.Translation((0, (l - b) / 2, 0)))
    if g == "i_ss": setattr(lathe("hub", [(.0085, .0245), (.0085, .0325), (.006, .034), (.001, .034)], (0, 0, 0), mt, g, 32), "matrix_world", CK)

# ---------------------------------------------------------------- terrace furniture
asset("outdoor_table_chair_set_01", (-3.9, 6.0, 0), 25, 1.0, "furn2")
asset("potted_plant_02", (-6.05, 4.2, 0), 0, 1.15, "props", decimate=.6)
asset("potted_plant_01", (-5.6, 4.0, 0), 160, .8, "props", decimate=.14)
asset("stone_fire_pit", (-5.0, 12.4, -.41), 0, 1.15, "ext")
SC = Vector((-2.2, 7.3, 1.16)); SD = Vector((.5, .55, .34)).normalized()
SM = Matrix.Translation(SC) @ SD.to_track_quat("Z", "Y").to_matrix().to_4x4()
for k in range(3):
    a = math.radians(95 + 120 * k); foot = Vector((-2.2 + .42 * math.cos(a), 7.3 + .42 * math.sin(a), 0)); top = Vector((-2.2 + .035 * math.cos(a), 7.3 + .035 * math.sin(a), 1.02))
    tube("scope_leg", [top.lerp(foot, i / 6) for i in range(7)], [.021 - .008 * i / 6 for i in range(7)], "walnut", "props", 12); rod("scope_tip", foot + (top - foot) * .05, foot, .0135, "brass", "props", 12)
    rod("scope_strut", (-2.2, 7.3, .52), top.lerp(foot, .45), .006, "brass", "props", 10)
lathe("scope_head", [(.045, 1.00), (.052, 1.005), (.052, 1.03), (.030, 1.04), (.022, 1.06), (.022, 1.10), (.034, 1.115), (.034, 1.135), (.001, 1.14)], (-2.2, 7.3, 0), "brass", seg=40)
def sp(nm, prof, mt): lathe(nm, prof, (0, 0, 0), mt, "i_scope", 48).matrix_world = SM
sp("scope_tube", [(.047, -.36), (.0485, -.355), *((.0485, z) for z in (-.3345, -.0615, -.0345, .0985, .1255, .3835, .40)), (.047, .405)], "enamel")  # rings beside the bands, so what is dark under them stays there
sp("scope_hood", [(.0560, .40), (.0575, .405), (.0575, .56), (.0555, .565), (.0535, .56), (.0535, .42)], "enamel"); sp("scope_lens", [(.053, .425), (.03, .432), (.001, .434)], "coffee")
for z in (-.36, .385, -.06, .10): sp("scope_band", [(.0485, z), (.0515, z + .002), (.0515, z + .022), (.0485, z + .024)], "brass")
sp("scope_focus", [(.048, -.362), (.028, -.372), (.028, -.47), (.030, -.472), (.030, -.50), (.018, -.502), (.018, -.56), (.0215, -.563), (.0215, -.59), (.012, -.588), (.001, -.584)], "brass")
rod("scope_saddle", SC + Vector((0, 0, -.06)), SC + Vector((0, 0, -.02)), .030, "brass", "i_scope", 24)
rod("scope_finder", SM @ Vector((0, .078, -.30)), SM @ Vector((0, .078, -.08)), .013, "brass", "i_scope", 20)
for z in (-.26, -.12): rod("scope_post", SM @ Vector((0, .045, z)), SM @ Vector((0, .07, z)), .006, "brass", "i_scope", 10)
CH = (3.6, 4.75); ct = ceil(4.75) - .02
rod("chime_cord", (*CH, ct), (*CH, 2.90), .003, "black", "props", 8)
lathe("chime_disc", [(.001, 2.915), (.06, 2.914), (.094, 2.910), (.097, 2.900), (.094, 2.890), (.06, 2.888), (.001, 2.888)], (*CH, 0), "walnut", "props", 48)
for i in range(6):
    a = 2 * math.pi * i / 6; x, y = CH[0] + .068 * math.cos(a), CH[1] + .068 * math.sin(a); l = .52 - .045 * i
    for s in (-1, 1): rod("chime_string", (x, y, 2.895), (x + s * .008, y, 2.82), .0011, "black", f"i_chime{i}", 6)
    lathe("chime", [(.0095, 2.82 - l), (.0112, 2.82 - l), (.0112, 2.82 - l / 2), (.0112, 2.82), (.0095, 2.82), (.0095, 2.82 - l / 2)], (x, y, 0), "brass", f"i_chime{i}", 20, step=.07)
rod("clap_string", (*CH, 2.89), (*CH, 2.26), .0012, "black", "i_clap", 6); lathe("clap", [(.001, 2.565), (.030, 2.563), (.033, 2.555), (.030, 2.547), (.001, 2.545)], (*CH, 0), "walnut", "i_clap", 32)
rbox("clap_sail", .055, .085, -.002, .002, "walnut", r=.010, e=.0015, group="i_clap", rot=Matrix.Translation((*CH, 2.215)) @ UP)
for i, (x, y, r, s) in enumerate(((-7.6, 8.9, 20, .55), (7.2, 9.0, 120, .6), (8.0, 8.4, 200, .45))):
    asset("rock_moss_set_01", (x, y, -.5 - .25 * s / .55), r, s, "ext", pick=lambda n, k=i: n.endswith(f"rock0{[4, 1, 5][k]}"), recenter=True, decimate=.45)

# ---------------------------------------------------------------- stepping stones to the tree, bench
PATH = curve([(.4, 9.6, 0), (-1.3, 14, 0), (-4.8, 20, 0), (-6.6, 26.0, 0)], .05)
rng = random.Random(21); gone = -.22
def steppingstone(c, r, k=26):
    """a worn slab: an uneven outline, crowned so rain runs off, its rim rolled over"""
    q = Vector((rng.uniform(-50, 50), rng.uniform(-50, 50), 0)); a0 = rng.random() * 7; tx, ty = rng.uniform(-.018, .018), rng.uniform(-.018, .018); V = []
    for p, z in ((.02, .015), (.4, .0125), (.72, .006), (.90, -.001), (.965, -.008), (1, -.022), (1.012, -.05), (.99, -.2)):
        for j in range(k):
            a = 2 * math.pi * j / k; u = Vector((math.cos(a), math.sin(a), 0)); w = r * (1 + .15 * noise.noise(u * .9 + q) + .07 * noise.noise(u * 2.4 - q)); x, y = u.x * w * p * 1.18, u.y * w * p * .92
            x, y = x * math.cos(a0) - y * math.sin(a0), x * math.sin(a0) + y * math.cos(a0); V.append((c.x + x, c.y + y, -.437 + z + x * tx + y * ty + .004 * noise.noise(Vector((x * 7, y * 7, 0)) + q)))
    n = len(V) // k; mesh("rock.s", V, [(i * k + j, (i + 1) * k + j, (i + 1) * k + (j + 1) % k, i * k + (j + 1) % k) for i in range(n - 1) for j in range(k)] + [tuple(range(k))], rng.choice(("stone", "stone", "stone_tan", "stone_slate")), "ext", 2.0)
for a, b in zip(PATH, PATH[1:]):
    gone += (b - a).length
    if gone > 0: side = (b - a).normalized(); steppingstone(a + Vector((side.y, -side.x, 0)) * rng.uniform(-.13, .13), rng.uniform(.33, .41)); gone -= rng.uniform(.88, 1.0)
BM = Matrix.Translation((-6.5, 27.6, -.46)) @ Matrix.Rotation(math.radians(14), 4, "Z")
box("rock.b", (-.85, .85), (-.23, .23), (.40, .48), "walnut", group="ext", bevel=.012, scale=1.6, grain=0, rot=BM)
for x in (-.62, .62): stone("rock.b", (x - .14, x + .14), (-.2, .2), (-.2, .40), "stone", r=.035, rough=.014, cell=.09, rot=BM)
# ---------------------------------------------------------------- LED strips (glow at night)
for z in lev[1:]: box("led", (SX[0] + .012, SX[0] + .026), (SY[0] + .03, SY[1] - .03), (z - .027, z - .0205), "led", group="furn", bevel=0)
box("led", (-4.4, -1.25), (Y0 + .012, Y0 + .03), (1.052, 1.06), "led", group="furn", bevel=0)
for k in range(3): box("led", (-1.0, 1.8), (DY1 + .36 * k + .004, DY1 + .36 * k + .012), (-.15 * k - .035, -.15 * k - .022), "led", group="furn", bevel=0)

for o in [o for o in S.collection.objects if o.get("g") == "tmp"]: bpy.data.objects.remove(o)
for o in S.collection.objects:
    for md in list(o.modifiers):
        if md.type == "COLLISION": o.modifiers.remove(md)
    for k in ("px", "py", "ps"):  # the cloth's flat places were only needed to fold it
        if o.type == "MESH" and k in o.data.attributes: o.data.attributes.remove(o.data.attributes[k])

bpy.ops.file.pack_all()
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "room.blend"), compress=True)
from collections import Counter
print("GROUPS", Counter(o.get("g") for o in S.collection.objects), "tris", sum(len(p.vertices) - 2 for o in S.collection.objects if o.type == "MESH" for p in o.data.polygons))
