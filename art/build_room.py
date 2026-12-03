"""Builds the studio retreat in Blender (pip bpy), saves .cache/room.blend.
Blender axes: +Y is the meadow side. three.js (x, y, z) = blender (x, z, -y).
Run: .cache/bl/Scripts/python.exe art/build_room.py"""
import bpy, bmesh, math, os, random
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

def mat(name, color=(0.8, 0.8, 0.8), rough=0.6, metal=0.0, set=None, maps=("diff", "nor", "rough"),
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
        if "rough" in maps:
            t = tex(nt, f("_rough"), False, (-900, 0))
            sp = nt.nodes.new("ShaderNodeSeparateColor"); nt.links.new(t.outputs[0], sp.inputs[0])
            nt.links.new(sp.outputs["Green"], b.inputs["Roughness"])
        if "nor" in maps:
            t = tex(nt, f("_nor_gl"), False, (-900, -300))
            nm = nt.nodes.new("ShaderNodeNormalMap"); nm.inputs["Strength"].default_value = nstr
            nt.links.new(t.outputs[0], nm.inputs["Color"]); nt.links.new(nm.outputs[0], b.inputs["Normal"])
    return m

M = {
    "floor": mat("floor", set="herringbone_parquet", tint=(1.0, 0.92, 0.82)),
    "plaster": mat("plaster", (0.80, 0.755, 0.69), 0.9, set="white_plaster_02", maps=("nor",), nstr=0.45),
    "oak": mat("oak", rough=0.5, set="oak_veneer_01", maps=("diff",)),
    "walnut": mat("walnut", rough=0.42, set="oak_veneer_01", maps=("diff",), tint=(0.42, 0.29, 0.22)),
    "deck": mat("deck", set="wood_planks", maps=("diff", "nor"), rough=0.72, tint=(0.78, 0.73, 0.70)),
    "stone": mat("stone", set="stone_tiles_02", maps=("diff", "nor"), rough=0.85, tint=(1.0, 0.95, 0.88)),
    "linen": mat("linen", (0.83, 0.79, 0.73), 0.95, set="rough_linen", maps=("nor",), nstr=0.7),
    "taupe": mat("taupe", (0.36, 0.30, 0.245), 0.95, set="rough_linen", maps=("nor",), nstr=0.9),
    "throw": mat("throw", (0.23, 0.19, 0.30), 0.95, set="poly_wool_herringbone", maps=("nor",), nstr=1.0),
    "teddy": mat("teddy", rough=1.0, set="curly_teddy_natural", maps=("diff", "nor")),
    "black": mat("black", (0.018, 0.017, 0.016), 0.38, 0.6),
    "brass": mat("brass", (0.72, 0.52, 0.28), 0.28, 1.0),
    "screenbody": mat("screenbody", (0.03, 0.03, 0.033), 0.32, 0.3),
    "alu": mat("alu", (0.62, 0.62, 0.64), 0.33, 1.0),
    "keys": mat("keys", (0.05, 0.05, 0.055), 0.6),
    "page": mat("page", (0.82, 0.77, 0.66), 0.95),
    "pot": mat("pot", (0.60, 0.57, 0.53), 0.75, set="white_plaster_02", maps=("nor",), nstr=0.8),
    "soil": mat("soil", (0.045, 0.03, 0.02), 1.0),
    "pooltile": mat("pooltile", (0.03, 0.055, 0.06), 0.35),
    "led": mat("led", (0.9, 0.85, 0.75), 0.6),
    "roof": mat("roof", (0.06, 0.06, 0.063), 0.55, 0.4),
    "pad": mat("pad", (0.52, 0.52, 0.54), 0.26, 1.0),
    "chrome": mat("chrome", (0.86, 0.86, 0.87), 0.09, 1.0),
    "capa": mat("capa", (0.74, 0.69, 0.60), 0.55),
    "capb": mat("capb", (0.085, 0.08, 0.10), 0.55),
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

def lathe(name, prof, loc, m, group="props", seg=40, scale=.3):
    me = bpy.data.meshes.new(name); bm = bmesh.new(); rings = []
    for r, z in prof: rings.append([bm.verts.new((r * math.cos(t), r * math.sin(t), z)) for t in (2 * math.pi * i / seg for i in range(seg))])
    for a, b in zip(rings, rings[1:]):
        for i in range(seg): bm.faces.new((a[i], a[(i + 1) % seg], b[(i + 1) % seg], b[i]))
    bm.faces.new(rings[0]); bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces: f.smooth = len(f.verts) == 4
    bm.to_mesh(me); bm.free(); o = bpy.data.objects.new(name, me); finish(o, m, group, scale); o.location = loc
    return o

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

def cloth(name, size, res, loc, colliders, m, frames=70, scale=.5, thick=.02, seed=0, stiff=8, group="soft", rotz=0):
    me = bpy.data.meshes.new(name); bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=res[0], y_segments=res[1], size=.5)
    for v in bm.verts:
        v.co.x *= size[0]; v.co.y *= size[1]
        v.co.z += .05 * noise.noise(Vector((v.co.x * 2.2 + seed, v.co.y * 2.2, seed))) + .02 * noise.noise(Vector((v.co.x * 6, v.co.y * 6, seed)))
    bm.to_mesh(me); bm.free()
    boxuv(me, scale)
    o = bpy.data.objects.new(name, me); link(o, group); me.materials.append(M[m]); o.location = loc; o.rotation_euler = (0, 0, rotz)
    for c in colliders:
        if not any(k.type == "COLLISION" for k in c.modifiers):
            k = c.modifiers.new("col", "COLLISION"); k.settings.thickness_outer = .012; k.settings.cloth_friction = 40
    md = o.modifiers.new("cloth", "CLOTH"); cs = md.settings
    cs.quality = 7; cs.mass = .35; cs.tension_stiffness = 20; cs.compression_stiffness = 12; cs.shear_stiffness = 6; cs.bending_stiffness = stiff * .1
    cs.air_damping = 2; md.collision_settings.distance_min = .012; md.collision_settings.use_self_collision = True; md.collision_settings.self_distance_min = .008
    md.point_cache.frame_start = 1; md.point_cache.frame_end = frames
    for f in range(1, frames + 1): S.frame_set(f)
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier="cloth")
    md = o.modifiers.new("s", "SOLIDIFY"); md.thickness = thick; md.offset = 0; bpy.ops.object.modifier_apply(modifier="s")
    sm = o.modifiers.new("sm", "SMOOTH"); sm.iterations = 2; bpy.ops.object.modifier_apply(modifier="sm")
    for p in o.data.polygons: p.use_smooth = True
    S.frame_set(1)
    return o

def pillow(name, w, d, h, loc, rot, m, group="soft"):
    me = bpy.data.meshes.new(name); bm = bmesh.new(); n = 36
    def pt(i, j, s):
        u, v = i / n * 2 - 1, j / n * 2 - 1
        prof = max(0, (1 - abs(u) ** 2.6)) ** .55 * max(0, (1 - abs(v) ** 2.6)) ** .55
        pin = 1 - .10 * (u * u * v * v)
        bow = 1 - .06 * (1 - u * u) * abs(v) ** 6
        x, y = u * w / 2 * pin * (1 - .05 * (1 - v * v) * abs(u) ** 6), v * d / 2 * pin * bow
        z = s * prof * h / 2 * (1 + .12 * noise.noise(Vector((u * 2.1 + loc[0] * 3, v * 2.1, s)))) + .006 * noise.noise(Vector((u * 7, v * 7, loc[0])))
        return (x, y, z)
    for s in (1, -1):
        g = [[bm.verts.new(pt(i, j, s)) for j in range(n + 1)] for i in range(n + 1)]
        for i in range(n):
            for j in range(n):
                f = (g[i][j], g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]); bm.faces.new(f if s > 0 else f[::-1])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    for f in bm.faces: f.smooth = True
    bm.to_mesh(me); bm.free(); o = bpy.data.objects.new(name, me); finish(o, m, group, .5); o.location = loc; o.rotation_euler = rot
    return o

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
box("entry_handle", (1.46, 1.49), (Y0 - .08, Y0 - .03), (.75, 1.35), "brass")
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
def curtain(name, x0, x1, y, seed):
    me = bpy.data.meshes.new(name); nx, nz = 150, 26; V, F = [], []; h = ceil(y) - .06
    for k in range(nz + 1):
        t = k / nz
        for i in range(nx + 1):
            u = i / nx
            amp = .055 * (.75 + .25 * noise.noise(Vector((u * 3, seed, 0)))) * (.8 + .35 * t)
            V.append((x0 + (x1 - x0) * (u + .012 * noise.noise(Vector((u * 5, t * 2, seed)))), y + amp * math.sin(u * 2 * math.pi * 9 + seed + .6 * noise.noise(Vector((u * 4, t * 1.5, seed)))), h * (1 - t) + .02))
    for k in range(nz):
        for i in range(nx): a = k * (nx + 1) + i; F.append((a, a + nx + 1, a + nx + 2, a + 1))
    me.from_pydata(V, [], F); o = bpy.data.objects.new(name, me)
    for p in me.polygons: p.use_smooth = True
    finish(o, "linen", "i_curtain", .6)
    uv = me.uv_layers["UVMap"]
    for l in me.loops:
        i = l.vertex_index; uv.data[l.index].uv = ((i % (nx + 1)) / nx * 4, (i // (nx + 1)) / nz * 5)
    md = o.modifiers.new("s", "SOLIDIFY"); md.thickness = .006
    return o
curtain("curtain_l", -4.42, -3.92, 3.30, 1.0); curtain("curtain_r", 3.92, 4.42, 3.30, 4.0)
box("curtain_rail", (X0, X1), (3.28, 3.32), (gh - .07, gh - .045), "black", bevel=.003)

# ---------------------------------------------------------------- terrace
DX0, DX1, DY1 = -6.6, 6.6, 8.2
PX0, PX1, PY0, PY1 = 2.3, 6.0, 5.6, 7.8
nb = 34; bw = (DY1 - Y1 - .05) / nb
def deckrun(x0, x1, y0, y1): box("deck", (x0, x1), (y0 + .004, y1 - .004), (-.05, 0), "deck", bevel=.004, scale=2.4, grain=None)
for i in range(nb):
    y0 = Y1 + .06 + i * bw; y1 = y0 + bw; yc = (y0 + y1) / 2
    if PY0 - .12 < yc < PY1 + .12: deckrun(DX0, PX0 - .16, y0, y1); deckrun(PX1 + .16, DX1, y0, y1)
    else: deckrun(DX0, DX1, y0, y1)
box("deck_sub", (DX0 + .02, PX0 - .16), (Y1, DY1 - .02), (-.6, -.06), "black", bevel=0)
box("deck_sub", (PX0 - .16, DX1 - .02), (Y1, PY0 - .13), (-.6, -.06), "black", bevel=0)
box("deck_fascia", (DX0, DX1), (DY1 - .03, DY1), (-.55, -.005), "deck", scale=2.4)
for x in (DX0, DX1 - .03): box("deck_fascia", (x, x + .03), (Y1, DY1), (-.55, -.005), "deck", scale=2.4)
# reflecting pool
for a, b in (((PX0 - .16, PX1 + .16), (PY0 - .14, PY0)), ((PX0 - .16, PX1 + .16), (PY1, PY1 + .14)), ((PX0 - .16, PX0), (PY0, PY1)), ((PX1, PX1 + .16), (PY0, PY1))):
    box("pool_rim", a, b, (-.55, .015), "stone", bevel=.008, scale=2.0)
box("pool_floor", (PX0, PX1), (PY0, PY1), (-.6, -.42), "pooltile", bevel=0)
# steps
for k in range(3): box("step", (-1.1, 1.9), (DY1 + .36 * k, DY1 + .36 * (k + 1)), (-.75, -.15 * (k + 1)), "stone", bevel=.01, scale=2.0)
# flanking dry-stone walls keep visitors on the meadow side
def drywall(x0, x1, y):
    rng = random.Random(int(x0 * 10)); z = -.6
    for row in range(5):
        h = rng.uniform(.19, .25); x = x0 - rng.random() * .3
        while x < x1:
            w = rng.uniform(.28, .62); d = rng.uniform(.17, .22)
            box("rock", (x, min(x + w, x1 + .1)), (y - d, y + d), (z, z + h - .012), "stone", group="ext", bevel=.028, scale=rng.uniform(1.4, 2.4))
            x += w + .012
        z += h
drywall(-14.5, -6.75, 3.6); drywall(6.75, 14.5, 3.6)
box("plinth", (X0 - T - .02, X1 + T + .02), (Y0 - T - .02, Y1 - .02), (-.6, -.13), "stone", group="ext", bevel=0, scale=2)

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
def dome(name, a, b, h, m, rot, n=22):
    """computer mouse: a superellipse footprint under a hump that leans back"""
    V, F = [], []
    for i in range(n + 1):
        for j in range(n + 1):
            u, v = math.sin((i / n - .5) * math.pi), math.sin((j / n - .5) * math.pi); s = (1 - abs(u) ** 3) ** .42 * (1 - abs(v) ** 2.8) ** .42
            V.append((u * a * (1 - .12 * v * v) , v * b, h * s * (1 - .22 * (v + .15)) ))
    F = [(i * (n + 1) + j, (i + 1) * (n + 1) + j, (i + 1) * (n + 1) + j + 1, i * (n + 1) + j + 1) for i in range(n) for j in range(n)]
    return mesh(name, V, F, m, "furn", rot=rot)
MO = Matrix.Translation((-2.56, 2.265, DT + .003)) @ Matrix.Rotation(.10, 4, "Z")
dome("mouse", .031, .056, .034, "capb", MO)
rod("mouse_wheel", (-.0032, .030, .0230), (.0032, .030, .0230), .0065, "capc", "furn", 18, rot=MO)
# mug, pens, notes
mg = (-3.22, 2.63, DT)
lathe("mug", [(.026, 0), (.034, .003), (.0395, .012), (.041, .05), (.0405, .086), (.0392, .089), (.0372, .086), (.037, .078)], mg, "ceramic", seg=48)
lathe("mug_coffee", [(.001, .0786), (.0366, .0785), (.0368, .0782)], mg, "coffee", seg=48)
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
    for sy in (-1, 1): lp("lap_foot", .022, .022, 0, .003, "black", x=sx * .135, y=sy * .092, r=.0108, e=.001)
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
asset("desk_lamp_arm_01", (-3.72, 2.74, DT + .085), 150, 1.0, "i_lamp", decimate=.5)
asset("potted_plant_04", (-1.93, 2.70, DT), 40, .75, "props")
asset("modern_arm_chair_01", (-2.85, 1.42, 0), 172, 1.0, "furn2")

# ---------------------------------------------------------------- bed
BX, BY = (-3.95, -2.15), (-3.38, -1.28)
bb = box("bed_base", (BX[0] - .12, BX[1] + .12), (BY[0], BY[1] + .12), (.10, .22), "walnut", group="furn", bevel=.006, scale=1.5, grain=1)
box("bed_plinth", (BX[0] + .1, BX[1] - .1), (BY[0], BY[1] - .12), (0, .10), "black", group="furn", bevel=0)
box("headboard", (-4.45, -1.2), (Y0 + .0, Y0 + .06), (.22, 1.05), "walnut", group="furn", bevel=.006, scale=1.5, grain=0)
for i in range(4): box("headpad", (-4.40 + i * .80, -4.40 + i * .80 + .77), (Y0 + .06, Y0 + .11), (.34, 1.0), "taupe", group="furn", bevel=.03, seg=4, scale=.5)
matt = box("mattress", BX, BY, (.22, .43), "linen", group="furn", bevel=.05, seg=4, scale=.5)
fl = box("simfloor", (-6, 0), (-5, 1), (-.1, .0), "linen", group="tmp", bevel=0)
duv = cloth("duvet", (2.34, 1.75), (96, 72), (-3.05, -1.98, .62), [matt, fl, bb], "linen", frames=80, thick=.045, seed=3)
cloth("throwbl", (2.5, .72), (100, 30), (-3.05, -1.62, .78), [matt, fl, duv, bb], "throw", frames=70, thick=.012, seed=11, stiff=3, scale=.35)
for i, (x, y, r) in enumerate(((-3.48, -3.10, .05), (-2.60, -3.10, -.06))): pillow(f"pillow{i}", .74, .48, .19, (x, y, .56), (math.radians(28), 0, r), "linen")
for i, (x, y, r) in enumerate(((-3.30, -2.86, .1), (-2.82, -2.88, -.14))): pillow(f"cush{i}", .50, .46, .18, (x, y, .60), (math.radians(44), 0, r), "throw" if i else "teddy")
asset("side_table_01", (-1.62, -3.12, 0), 0, .88, "furn2")
asset("ceramic_vase_01", (-1.74, -3.20, .484), 0, .62, "props")
asset("modern_ceiling_lamp_01", (-1.62, -3.10, 1.10), 0, .62, "i_pend0", rename="pend_bed")
rod("cord", (-1.62, -3.10, 1.60), (-1.62, -3.10, 2.80), .0045, "black", "i_pend0", 8)

# ---------------------------------------------------------------- left wall: cabinet, frames
asset("modern_wooden_cabinet", (-4.20, .18, 0), 90, 1.0, "furn2")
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
    for a, b in (((y - .315, y - .293), (1.075, 1.905)), ((y + .293, y + .315), (1.075, 1.905)), ((y - .293, y + .293), (1.075, 1.097)), ((y - .293, y + .293), (1.883, 1.905))): box("frame", (X0 + .002, X0 + .034), a, b, "walnut", group="furn", bevel=.0045, seg=2, scale=.7)
    screen(f"art_{i}", .586, .786, (X0 + .0140, y, 1.49), (0, 0, math.radians(90)))
    box("art_glass", (X0 + .0265, X0 + .0275), (y - .293, y + .293), (1.097, 1.883), "black", group="glass", bevel=0)

# ---------------------------------------------------------------- right wall: shelf wall
SX = (4.14, 4.5); SY = (-3.3, .35)
lev = [.06, .50, .92, 1.34, 1.78, 2.22]
for z in lev: box("shelf", SX, SY, (z - .02, z + .012), "walnut", group="furn", bevel=.003, scale=1.5, grain=1)
ups = [SY[0], SY[0] + 1.22, SY[0] + 2.43, SY[1]]
for y in ups: box("upright", SX, (y - .016, y + .016), (0, 2.23), "walnut", group="furn", bevel=.003, scale=1.5, grain=2)
box("shelf_back", (4.485, 4.5), SY, (0, 2.23), "walnut", group="furn", bevel=0, scale=1.5, grain=2)
rng = random.Random(5)
def book(M4, t, h, d):
    """spine rounded, facing local -x; printed at runtime (material "spines", one cell of a 2 x 16 sheet, cell colour = BOOKC)"""
    b = min(.007, t * .26); arc = [(b * (1 - math.sin(a)), t * .5 - t * .5 * math.cos(a)) for a in (math.pi * i / 6 for i in range(7))]
    out = arc + [(d, t), (d, 0)]; n = len(out)
    V = [(x, y, zz) for zz in (0, h) for x, y in out]; F = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)] + [tuple(range(n))[::-1], tuple(range(n, 2 * n))]
    c, r = rng.randrange(2), rng.randrange(16)
    mesh("book", V, F[6:], BOOKS[(r * 2 + c) % 9], "furn", 1.0, M4)
    box("pages", (b + .003, d + .002), (.0035, t - .0035), (.003, h + .0005), "page", group="furn", bevel=0, rot=M4)
    sv = [(x, y, zz) for zz in (0, h) for x, y in arc]; sf = [(i + 1, i, 7 + i, 8 + i) for i in range(6)]
    me = bpy.data.meshes.new("spine"); me.from_pydata(sv, [], sf); o = bpy.data.objects.new("spine", me); finish(o, "spines", "furn")
    for p in me.polygons: p.use_smooth = True
    for l in me.loops:
        i, top = l.vertex_index % 7, l.vertex_index >= 7
        me.uv_layers["UVMap"].data[l.index].uv = ((c + (0 if top else 1)) / 2, 1 - (r + i / 6) / 16)
    o.matrix_world = M4
for li, z in enumerate(lev[:-1]):
    for bi in range(3):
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
                book(Matrix.Translation((4.455 - d, yy - rng.uniform(0, .02), zz)) @ Matrix.Rotation(math.pi / 2, 4, "X"), t, h2, d); zz += t + .0008
asset("book_encyclopedia_set_01", (4.32, -.55, lev[1] + .013), 270, 1.0, "props", decimate=.18, recenter=True)
asset("chess_set", (4.30, -1.45, lev[2] + .013), 12, .58, "props", decimate=.35)
asset("tea_set_01", (4.31, -.25, lev[3] + .013), 90, .70, "props", pick=lambda n: "teapot" in n or "cup_small" in n or "sugar" in n, decimate=.4, recenter=True)
lathe("vase_a", [(.04, 0), (.075, .03), (.085, .10), (.06, .19), (.03, .235), (.036, .25), (.03, .25), (.024, .235)], (4.3, -2.2, lev[4] + .013), "pot")
lathe("vase_b", [(.05, 0), (.10, .05), (.11, .09), (.07, .13), (.075, .14), (.068, .14)], (4.3, -2.75, lev[3] + .013), "pot")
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
asset("mid_century_lounge_chair", (3.05, 1.02, .02), 158, 1.0, "furn2")
asset("coffee_table_round_01", (2.35, 2.42, .022), 20, .72, "furn2")
TT = .022 + .49 * .72
# quiz buzzer (Clutch)
bz = Vector((2.42, 2.30, TT))
lathe("buzz_base", [(.088, 0), (.094, .003), (.0965, .010), (.0965, .030), (.0945, .036), (.089, .0405), (.080, .0425), (.067, .0425), (.0655, .041), (.065, .034)], bz, "screenbody", "i_buzzer", 96)
lathe("buzz_chrome", [(.0675, .041), (.0675, .0455), (.0650, .0460), (.0638, .044), (.0638, .036)], bz, "chrome", "i_buzzer", 96)
lathe("buzz_top", [(.0625, 0), (.0625, .012)] + [(.0625 * math.cos(a), .012 + .046 * math.sin(a)) for a in (math.pi / 2 * i / 12 for i in range(1, 12))] + [(.001, .058)], bz + Vector((0, 0, .036)), mat("buzzred", (.80, .22, .02), .16), "i_buzzer_top", 96)
asset("tea_set_01", (2.16, 2.60, TT), 100, .75, "props", pick=lambda n: "cup_small_01" in n or "saucer_circular_03" in n, decimate=.5, recenter=True)
asset("modern_ceiling_lamp_01", (2.75, 1.9, 1.66), 0, 1.0, "i_pend1", rename="pend_lounge")
rod("cord", (2.75, 1.9, 2.50), (2.75, 1.9, 3.3), .005, "black", "i_pend1", 8)
# big plant by the glass
lathe("bigpot", [(.15, 0), (.19, .02), (.235, .40), (.235, .43), (.215, .43), (.21, .36), (.002, .36)], (4.0, 2.72, .0), "pot", scale=.8)
lathe("bigsoil", [(.002, .375), (.212, .37)], (4.0, 2.72, 0), "soil")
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
    for s in (-1, 1): rbox("intercom_slot", .016, .0022, .0210, .02215, "cone", r=.0011, e=.0002, group="i_intercom", rot=IC @ Matrix.Translation((s * .038, -.062 - k * .006, 0)))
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
    rbox("clock_tick", .0055 if big else .002, l, .0226, .0236, "black", r=.0009, e=.0002, group="props", n=2, k=1, rot=CK @ Matrix.Rotation(a, 4, "Z") @ Matrix.Translation((0, .150 - l / 2, 0)))
for g, w, l, b, zz, mt in (("i_hh", .009, .085, .018, .0255, "black"), ("i_mm", .0065, .128, .022, .0275, "black"), ("i_ss", .0026, .138, .036, .0296, "capc")):
    rbox(g, w, l + b, zz, zz + .0016, mt, r=w * .49, e=.0005, group=g, rot=CK @ Matrix.Translation((0, (l - b) / 2, 0)))
    if g == "i_ss": setattr(lathe("hub", [(.0085, .0245), (.0085, .0325), (.006, .034), (.001, .034)], (0, 0, 0), mt, g, 32), "matrix_world", CK)

# ---------------------------------------------------------------- terrace furniture
asset("outdoor_table_chair_set_01", (-3.9, 6.0, 0), 25, 1.0, "furn2")
asset("potted_plant_02", (-6.05, 4.2, 0), 0, 1.15, "props", decimate=.6)
asset("potted_plant_01", (-5.6, 4.0, 0), 160, .8, "props", decimate=.14)
asset("stone_fire_pit", (-5.0, 12.4, -.36), 0, 1.15, "ext")
SC = Vector((-2.2, 7.3, 1.16)); SD = Vector((.5, .55, .34)).normalized()
SM = Matrix.Translation(SC) @ SD.to_track_quat("Z", "Y").to_matrix().to_4x4()
for k in range(3):
    a = math.radians(95 + 120 * k); foot = Vector((-2.2 + .42 * math.cos(a), 7.3 + .42 * math.sin(a), 0)); top = Vector((-2.2 + .035 * math.cos(a), 7.3 + .035 * math.sin(a), 1.02))
    tube("scope_leg", [top.lerp(foot, i / 6) for i in range(7)], [.021 - .008 * i / 6 for i in range(7)], "walnut", "props", 12); rod("scope_tip", foot + (top - foot) * .05, foot, .0135, "brass", "props", 12)
    rod("scope_strut", (-2.2, 7.3, .52), top.lerp(foot, .45), .006, "brass", "props", 10)
lathe("scope_head", [(.045, 1.00), (.052, 1.005), (.052, 1.03), (.030, 1.04), (.022, 1.06), (.022, 1.10), (.034, 1.115), (.034, 1.135), (.001, 1.14)], (-2.2, 7.3, 0), "brass", seg=40)
def sp(nm, prof, mt): lathe(nm, prof, (0, 0, 0), mt, "i_scope", 48).matrix_world = SM
sp("scope_tube", [(.047, -.36), (.0485, -.355), (.0485, -.1), (.0485, .15), (.0485, .40), (.047, .405)], "enamel")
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
    lathe("chime", [(.0095, 2.82 - l), (.0112, 2.82 - l), (.0112, 2.82 - l / 2), (.0112, 2.82), (.0095, 2.82), (.0095, 2.82 - l / 2)], (x, y, 0), "brass", f"i_chime{i}", 24)
rod("clap_string", (*CH, 2.89), (*CH, 2.26), .0012, "black", "i_clap", 6); lathe("clap", [(.001, 2.565), (.030, 2.563), (.033, 2.555), (.030, 2.547), (.001, 2.545)], (*CH, 0), "walnut", "i_clap", 32)
rbox("clap_sail", .055, .085, -.002, .002, "walnut", r=.010, e=.0015, group="i_clap", rot=Matrix.Translation((*CH, 2.215)) @ UP)
for i, (x, y, r, s) in enumerate(((-7.6, 8.9, 20, .55), (7.2, 9.0, 120, .6), (8.0, 8.4, 200, .45))):
    asset("rock_moss_set_01", (x, y, -.5), r, s, "ext", pick=lambda n, k=i: n.endswith(f"rock0{[4, 1, 5][k]}"), recenter=True, decimate=.35)

# ---------------------------------------------------------------- stepping stones to the tree, bench
def cr(p, t):
    n = len(p) - 1; i = min(int(t * n), n - 1); u = t * n - i
    a, b, c, d = (Vector((*p[max(0, min(n, i + k))], 0)) for k in (-1, 0, 1, 2))
    return .5 * ((2 * b) + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u ** 3)
PATH = [(.4, 9.6), (-1.3, 14), (-4.8, 20), (-6.6, 26.0)]
rng = random.Random(21)
for i in range(22):
    c = cr(PATH, i / 21); c.x += rng.uniform(-.14, .14)
    me = bpy.data.meshes.new("stone"); bm = bmesh.new(); k = rng.randint(6, 8); rr = rng.uniform(.30, .42); a0 = rng.random() * 6
    top = []
    for j in range(k):
        a = a0 + j / k * 2 * math.pi; q = rr * rng.uniform(.82, 1.1); top.append((c.x + q * 1.15 * math.cos(a), c.y + q * math.sin(a)))
    v0 = [bm.verts.new((x, y, -.62)) for x, y in top]; v1 = [bm.verts.new((x, y, -.425 + rng.uniform(-.006, .006))) for x, y in top]
    bm.faces.new(v1); bm.faces.new(v0[::-1])
    for j in range(k): bm.faces.new((v0[j], v0[(j + 1) % k], v1[(j + 1) % k], v1[j]))
    bm.normal_update(); bm.to_mesh(me); bm.free()
    finish(bpy.data.objects.new("rock.s", me), "stone", "ext", 1.5, None, .022)
BM = Matrix.Translation((-6.5, 27.6, -.46)) @ Matrix.Rotation(math.radians(14), 4, "Z")
box("rock.b", (-.85, .85), (-.23, .23), (.40, .48), "walnut", group="ext", bevel=.012, scale=1.6, grain=0, rot=BM)
for x in (-.62, .62): box("rock.b", (x - .13, x + .13), (-.2, .2), (-.1, .40), "stone", group="ext", bevel=.02, scale=1.2, rot=BM)
# ---------------------------------------------------------------- LED strips (glow at night)
for z in lev[1:]: box("led", (SX[0] + .012, SX[0] + .026), (SY[0] + .03, SY[1] - .03), (z - .027, z - .0205), "led", group="furn", bevel=0)
box("led", (-4.4, -1.25), (Y0 + .012, Y0 + .03), (1.052, 1.06), "led", group="furn", bevel=0)
for k in range(3): box("led", (-1.0, 1.8), (DY1 + .36 * k + .004, DY1 + .36 * k + .012), (-.15 * k - .035, -.15 * k - .022), "led", group="furn", bevel=0)

for o in [o for o in S.collection.objects if o.get("g") == "tmp"]: bpy.data.objects.remove(o)
for o in S.collection.objects:
    for md in list(o.modifiers):
        if md.type == "COLLISION": o.modifiers.remove(md)

bpy.ops.file.pack_all()
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, "room.blend"), compress=True)
from collections import Counter
print("GROUPS", Counter(o.get("g") for o in S.collection.objects), "tris", sum(len(p.vertices) - 2 for o in S.collection.objects if o.type == "MESH" for p in o.data.polygons))
