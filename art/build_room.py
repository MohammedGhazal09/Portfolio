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

def finish(o, m, group, scale=1.0, grain=None, bevel=0.0):
    me = o.data
    if bevel:
        bm = bmesh.new(); bm.from_mesh(me)
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect="EDGES", profile=0.5)
        bm.to_mesh(me); bm.free()
        for p in me.polygons: p.use_smooth = True
    me.update(); boxuv(me, scale, grain)
    me.materials.clear(); me.materials.append(m if not isinstance(m, str) else M[m])
    link(o, group)
    if bevel:
        md = o.modifiers.new("wn", "WEIGHTED_NORMAL"); md.keep_sharp = False; md.weight = 100
    return o

def box(name, x, y, z, m, group="shell", bevel=0.004, scale=1.0, grain=None, rot=None):
    """x,y,z are (min,max) ranges."""
    me = bpy.data.meshes.new(name); bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = Vector((x[0] + (v.co.x + .5) * (x[1] - x[0]), y[0] + (v.co.y + .5) * (y[1] - y[0]), z[0] + (v.co.z + .5) * (z[1] - z[0])))
    bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me)
    finish(o, m, group, scale, grain, bevel)
    if rot: o.matrix_world = rot
    return o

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

def screen(name, w, h, loc, rot, m=None):
    """A UV 0..1 quad; runtime swaps in a live canvas."""
    me = bpy.data.meshes.new(name); me.from_pydata([(-w/2, 0, -h/2), (w/2, 0, -h/2), (w/2, 0, h/2), (-w/2, 0, h/2)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name="UVMap")
    for i, c in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]): uv.data[i].uv = c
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
    me = bpy.data.meshes.new(name); nx, nz = 120, 14; V, F = [], []; h = ceil(y) - .06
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
    finish(o, "linen", "soft", .6)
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
box("desk_top", DKX, DKY, (.715, .755), "walnut", group="furn", bevel=.006, scale=1.5, grain=0)
for x in (DKX[0] + .12, DKX[1] - .16):
    box("desk_leg", (x, x + .04), (DKY[0] + .06, DKY[0] + .10), (0, .715), "black", group="furn")
    box("desk_leg", (x, x + .04), (DKY[1] - .10, DKY[1] - .06), (0, .715), "black", group="furn")
    box("desk_leg", (x, x + .04), (DKY[0] + .06, DKY[1] - .06), (0, .03), "black", group="furn")
box("desk_drawer", (DKX[1] - .75, DKX[1] - .2), (DKY[0] + .05, DKY[1] - .1), (.62, .715), "walnut", group="furn", scale=1.5, grain=0)
box("desk_pull", (DKX[1] - .56, DKX[1] - .39), (DKY[0] + .035, DKY[0] + .05), (.66, .672), "brass", group="furn", bevel=.002)
DT = .755
box("mat", (-3.35, -2.35), (2.08, 2.46), (DT, DT + .003), "throw", group="furn", bevel=.001)
# ultrawide monitor
mc = (-2.85, 2.66)
box("mon", (mc[0] - .41, mc[0] + .41), (mc[1], mc[1] + .028), (DT + .13, DT + .50), "screenbody", group="furn", bevel=.006)
box("mon_neck", (mc[0] - .03, mc[0] + .03), (mc[1] + .03, mc[1] + .055), (DT + .01, DT + .34), "alu", group="furn")
box("mon_foot", (mc[0] - .13, mc[0] + .13), (mc[1] - .05, mc[1] + .12), (DT, DT + .01), "alu", group="furn")
screen("screen_monitor", .796, .346, (mc[0], mc[1] - .0012, DT + .317), (0, 0, 0))
box("kb", (-3.08, -2.66), (2.20, 2.33), (DT + .003, DT + .018), "alu", group="furn", bevel=.003)
for r in range(5):
    for c in range(15): box("key", (-3.07 + c * .0272, -3.07 + c * .0272 + .023), (2.306 - r * .0245, 2.306 - r * .0245 + .02), (DT + .018, DT + .0245), "keys", group="furn", bevel=.002)
box("mouse", (-2.60, -2.54), (2.21, 2.32), (DT + .003, DT + .033), "keys", group="furn", bevel=.014)
# laptop (LinkedIn Apply Assistant)
LR = Matrix.Translation((-2.05, 2.36, DT)) @ Matrix.Rotation(-.22, 4, "Z")
def lp(name, x, y, z, m, extra=Matrix(), **k): return box(name, x, y, z, m, group="i_laptop", rot=LR @ extra, **k)
lp("lap_base", (-.165, .165), (-.12, .12), (0, .014), "alu", bevel=.004)
lp("lap_kb", (-.14, .14), (-.02, .10), (.0141, .0146), "keys", bevel=0)
lp("lap_pad", (-.055, .055), (-.105, -.03), (.0141, .0144), "screenbody", bevel=0)
hinge = Matrix.Translation((0, .12, .012)) @ Matrix.Rotation(math.radians(-16), 4, "X")
lp("lap_lid", (-.165, .165), (0, .007), (0, .225), "alu", extra=hinge, bevel=.003)
so = screen("screen_laptop", .312, .200, (0, 0, 0), (0, 0, 0)); so.matrix_world = LR @ hinge @ Matrix.Translation((0, -.0012, .115))
# phone (Chatify) on a small stand
PS = Matrix.Translation((-3.62, 2.36, DT)) @ Matrix.Rotation(.45, 4, "Z")
PM = PS @ Matrix.Rotation(math.radians(-24), 4, "X")
box("phone_body", (-.037, .037), (0, .008), (.012, .165), "screenbody", group="i_phone", bevel=.004, rot=PM)
box("phone_stand", (-.03, .03), (.0, .07), (0, .010), "walnut", group="i_phone", bevel=.003, rot=PS, scale=.6)
so = screen("screen_phone", .069, .146, (0, 0, 0), (0, 0, 0)); so.matrix_world = PM @ Matrix.Translation((0, -.0008, .0885))
asset("binder_notebook", (-2.36, 2.18, DT), 12, 1.0, "i_notebook", pick=lambda n: "closed" in n, recenter=True)
asset("desk_lamp_arm_01", (-3.72, 2.74, DT + .085), 150, 1.0, "i_lamp", decimate=.5)
asset("potted_plant_04", (-1.93, 2.70, DT), 40, .75, "props")
asset("modern_arm_chair_01", (-2.85, 1.42, 0), 172, 1.0, "furn2")

# ---------------------------------------------------------------- bed
BX, BY = (-3.95, -2.15), (-3.38, -1.28)
bb = box("bed_base", (BX[0] - .12, BX[1] + .12), (BY[0], BY[1] + .12), (.10, .22), "walnut", group="furn", bevel=.006, scale=1.5, grain=1)
box("bed_plinth", (BX[0] + .1, BX[1] - .1), (BY[0], BY[1] - .12), (0, .10), "black", group="furn", bevel=0)
box("headboard", (-4.45, -1.2), (Y0 + .0, Y0 + .06), (.22, 1.05), "walnut", group="furn", bevel=.006, scale=1.5, grain=0)
for i in range(4): box("headpad", (-4.40 + i * .80, -4.40 + i * .80 + .77), (Y0 + .06, Y0 + .11), (.34, 1.0), "taupe", group="furn", bevel=.028, scale=.5)
matt = box("mattress", BX, BY, (.22, .43), "linen", group="furn", bevel=.045, scale=.5)
fl = box("simfloor", (-6, 0), (-5, 1), (-.1, .0), "linen", group="tmp", bevel=0)
duv = cloth("duvet", (2.34, 1.75), (96, 72), (-3.05, -1.98, .62), [matt, fl, bb], "linen", frames=80, thick=.045, seed=3)
cloth("throwbl", (2.5, .72), (100, 30), (-3.05, -1.62, .78), [matt, fl, duv, bb], "throw", frames=70, thick=.012, seed=11, stiff=3, scale=.35)
for i, (x, y, r) in enumerate(((-3.48, -3.10, .05), (-2.60, -3.10, -.06))): pillow(f"pillow{i}", .74, .48, .19, (x, y, .56), (math.radians(28), 0, r), "linen")
for i, (x, y, r) in enumerate(((-3.30, -2.86, .1), (-2.82, -2.88, -.14))): pillow(f"cush{i}", .50, .46, .18, (x, y, .60), (math.radians(44), 0, r), "throw" if i else "teddy")
asset("side_table_01", (-1.62, -3.12, 0), 0, .88, "furn2")
asset("ceramic_vase_01", (-1.74, -3.20, .484), 0, .62, "props")
asset("modern_ceiling_lamp_01", (-1.62, -3.10, 1.10), 0, .62, "lamps", rename="pend_bed")
box("cord", (-1.625, -1.615), (-3.105, -3.095), (1.60, 2.80), "black", group="furn", bevel=0)

# ---------------------------------------------------------------- left wall: cabinet, frames
asset("modern_wooden_cabinet", (-4.20, .18, 0), 90, 1.0, "furn2")
CT = .68
asset("potted_plant_02", (-4.2, 1.02, CT), 30, .72, "props", decimate=.6)
asset("Camera_01", (-4.12, .42, CT), 70, 1.0, "props", decimate=.5)
asset("wooden_bowl_01", (-4.2, -.10, CT), 0, 1.0, "props", decimate=.5)
asset("ceramic_vase_03", (-4.22, -.62, CT), 20, .9, "props", decimate=.3)
asset("brass_vase_04", (-4.14, -.80, CT), 60, 1.0, "props")
for i, y in enumerate((-.62, .18, .98)):
    box("frame", (X0 + .004, X0 + .03), (y - .31, y + .31), (1.08, 1.90), "black", group="furn", bevel=.004)
    screen(f"art_{i}", .58, .78, (X0 + .0312, y, 1.49), (0, 0, math.radians(90)))

# ---------------------------------------------------------------- right wall: shelf wall
SX = (4.14, 4.5); SY = (-3.3, .35)
lev = [.06, .50, .92, 1.34, 1.78, 2.22]
for z in lev: box("shelf", SX, SY, (z - .02, z + .012), "walnut", group="furn", bevel=.003, scale=1.5, grain=1)
ups = [SY[0], SY[0] + 1.22, SY[0] + 2.43, SY[1]]
for y in ups: box("upright", SX, (y - .016, y + .016), (0, 2.23), "walnut", group="furn", bevel=.003, scale=1.5, grain=2)
box("shelf_back", (4.485, 4.5), SY, (0, 2.23), "walnut", group="furn", bevel=0, scale=1.5, grain=2)
rng = random.Random(5)
for li, z in enumerate(lev[:-1]):
    for bi in range(3):
        y, yend = ups[bi] + .03, ups[bi + 1] - .03; fill = rng.choice((.42, .6, .85, .3)); y1 = y + (yend - y) * fill
        if (li, bi) in ((2, 1), (3, 2), (1, 2)): continue
        while y < y1:
            t = rng.uniform(.018, .046); h = rng.uniform(.20, .33); d = rng.uniform(.15, .23)
            if y + t > y1: break
            bk = rng.choice(BOOKS); x0 = 4.47 - d
            box("book", (x0, 4.47), (y, y + t), (z + .013, z + .013 + h), bk, group="furn", bevel=.0025)
            box("pages", (x0 + .004, 4.472), (y + .004, y + t - .004), (z + .016, z + .0135 + h), "page", group="furn", bevel=0)
            y += t + .0015
asset("book_encyclopedia_set_01", (4.32, -.55, lev[1] + .013), 270, 1.0, "props", decimate=.18, recenter=True)
asset("chess_set", (4.30, -1.45, lev[2] + .013), 12, .58, "props", decimate=.35)
asset("tea_set_01", (4.31, -.25, lev[3] + .013), 90, .70, "props", pick=lambda n: "teapot" in n or "cup_small" in n or "sugar" in n, decimate=.4, recenter=True)
lathe("vase_a", [(.04, 0), (.075, .03), (.085, .10), (.06, .19), (.03, .235), (.036, .25), (.03, .25), (.024, .235)], (4.3, -2.2, lev[4] + .013), "pot")
lathe("vase_b", [(.05, 0), (.10, .05), (.11, .09), (.07, .13), (.075, .14), (.068, .14)], (4.3, -2.75, lev[3] + .013), "pot")
asset("wicker_basket_01", (4.32, -2.65, lev[0] + .013), 90, .85, "props", decimate=.5)
# pedestal + sneaker (PLASHOE)
box("pedestal", (3.72, 4.12), (.72, 1.12), (0, .98), "plaster", group="furn", bevel=.006, scale=1.2)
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
lathe("buzz_base", [(.0905, 0), (.095, .004), (.095, .034), (.088, .042), (.066, .044), (.064, .040)], bz, "screenbody", "i_buzzer", 56)
lathe("buzz_top", [(.0625, 0), (.0625, .02), (.058, .036), (.044, .050), (.022, .058), (.002, .060)], bz + Vector((0, 0, .036)), mat("buzzred", (.80, .30, .03), .28), "i_buzzer_top", 56)
asset("tea_set_01", (2.16, 2.60, TT), 100, .75, "props", pick=lambda n: "cup_small_01" in n or "saucer_circular_03" in n, decimate=.5, recenter=True)
asset("modern_ceiling_lamp_01", (2.75, 1.9, 1.66), 0, 1.0, "lamps", rename="pend_lounge")
box("cord", (2.745, 2.755), (1.895, 1.905), (2.56, 3.3), "black", group="furn", bevel=0)
# big plant by the glass
lathe("bigpot", [(.15, 0), (.19, .02), (.235, .40), (.235, .43), (.215, .43), (.21, .36), (.002, .36)], (4.0, 2.72, .0), "pot", scale=.8)
lathe("bigsoil", [(.002, .375), (.212, .37)], (4.0, 2.72, 0), "soil")
asset("pachira_aquatica_01", (4.0, 2.72, .36), 40, .95, "props", pick=lambda n: n.endswith("_d"), recenter=True, decimate=.55)
asset("potted_plant_01", (-1.0, -3.05, 0), 70, .95, "props", decimate=.2)
# intercom (Contact) by the entrance
box("intercom", (.30, .42), (Y0, Y0 + .022), (1.36, 1.58), "screenbody", group="i_intercom", bevel=.006)
screen("screen_intercom", .098, .13, (.36, Y0 + .0232, 1.49), (0, 0, math.pi))
lathe("intercom_btn", [(.018, 0), (.018, .006), (.014, .008), (.002, .008)], (0, 0, 0), "brass", "i_intercom", 28).matrix_world = Matrix.Translation((.36, Y0 + .022, 1.40)) @ Matrix.Rotation(-math.pi / 2, 4, "X")

# ---------------------------------------------------------------- terrace furniture
asset("outdoor_table_chair_set_01", (-3.9, 6.0, 0), 25, 1.0, "furn2")
asset("potted_plant_02", (-6.05, 4.2, 0), 0, 1.15, "props", decimate=.6)
asset("potted_plant_01", (-5.6, 4.0, 0), 160, .8, "props", decimate=.14)
asset("stone_fire_pit", (-5.0, 12.4, -.36), 0, 1.15, "ext")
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
