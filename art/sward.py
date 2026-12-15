"""The sward seen from above: what lies between the blades the visitor walks through -> src/room/assets/sward.webp (tileable, 1.5 m across).
Thousands of short blades, clover and straw over litter, rendered under an even sky, so the gaps between them are dark for a reason."""
import bpy, math, os, sys
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(__file__))
import light
ROOT = light.ROOT; OUT = os.path.abspath(f"{ROOT}/../src/room/assets/sward.webp")
TILE, RES = 1.5, 1024
rng = np.random.default_rng(11)
bpy.ops.wm.read_factory_settings(use_empty=True)
s = bpy.context.scene
pos, face, col = [], [], []
n0 = 0

def add(v, f, c):
    global n0
    pos.append(v); face.append(f + n0); col.append(np.repeat(c[None], len(v), 0)); n0 += len(v)

# ---- blades: arcs that lie down, the later ones higher and fresher
GREEN = np.array([[.085, .185, .030], [.130, .230, .036], [.060, .150, .034], [.175, .250, .045]]); STRAW = np.array([[.34, .27, .12], [.22, .16, .075]])
SEG = 5
def blade(x, y, z):
    a = rng.uniform(0, 2 * math.pi); L = rng.uniform(.05, .17); w = rng.uniform(.0016, .0042); curl = rng.uniform(-1.1, 1.1); lift = rng.uniform(.10, .75)
    t = np.linspace(0, 1, SEG + 1); ang = a + curl * t; step = L / SEG
    px = x + np.concatenate([[0], np.cumsum(np.cos(ang[:-1]) * step)]); py = y + np.concatenate([[0], np.cumsum(np.sin(ang[:-1]) * step)])
    pz = z + L * lift * np.sin(t * math.pi * .62) * .55; hw = w * (1 - t ** 2 * .95)
    v = np.empty(((SEG + 1) * 3, 3)); nx, ny = -np.sin(ang), np.cos(ang)
    for k, o in enumerate((-1, 0, 1)): v[k::3] = np.stack([px + nx * hw * o, py + ny * hw * o, pz - hw * .55 * (o == 0)], 1)
    f = np.array([[i * 3 + k, i * 3 + k + 1, i * 3 + k + 4, i * 3 + k + 3] for i in range(SEG) for k in (0, 1)])
    c = STRAW[rng.integers(2)] if rng.random() < .10 + .25 * (z < .012) else GREEN[rng.integers(4)]
    return v, f, c * rng.uniform(.75, 1.25)

def clover(x, y, z):
    a0 = rng.uniform(0, 6.3); r = rng.uniform(.006, .011); out = []
    for k in range(3):
        a = a0 + k * 2.094; c, q = np.array([x + math.cos(a) * r * .98, y + math.sin(a) * r * .98]), np.linspace(0, 2 * math.pi, 9)[:-1]
        rr = r * (1 - .16 * np.maximum(0, np.cos(q - a)) ** 8)
        out.append((np.vstack([[c[0], c[1], z + .0015], np.stack([c[0] + np.cos(q) * rr, c[1] + np.sin(q) * rr, np.full(8, z + .004)], 1)]), np.array([[0, 1 + i, 1 + (i + 1) % 8, 1 + (i + 1) % 8] for i in range(8)]), np.array([.060, .165, .036]) * rng.uniform(.8, 1.3)))
    return out

def wrapped(v, f, c, m=.2):
    """again on the other side when it hangs over the edge, so the picture tiles"""
    for dx in (-TILE, 0, TILE):
        for dy in (-TILE, 0, TILE):
            w = v + (dx, dy, 0)
            if w[:, 0].max() > -m and w[:, 0].min() < TILE + m and w[:, 1].max() > -m and w[:, 1].min() < TILE + m: add(w, f, c)

N = 15000
for i in range(N): wrapped(*blade(*rng.uniform(0, TILE, 2), .004 + .045 * i / N))
patches = rng.uniform(0, TILE, (9, 2))
for i in range(900):
    p = (patches[rng.integers(9)] + rng.normal(0, .10, 2)) % TILE
    for part in clover(*p, rng.uniform(.030, .060)): wrapped(*part)

V, F, K = np.concatenate(pos), np.concatenate(face), np.concatenate(col)
me = bpy.data.meshes.new("sward"); me.from_pydata(V.tolist(), [], [tuple(dict.fromkeys(q)) for q in F.tolist()])
a = me.color_attributes.new("c", "FLOAT_COLOR", "POINT"); a.data.foreach_set("color", np.c_[K, np.ones(len(K))].astype(np.float32).ravel())
m = bpy.data.materials.new("sward"); m.use_nodes = True; nt = m.node_tree; b = nt.nodes["Principled BSDF"]; b.inputs["Roughness"].default_value = 1; b.inputs["Specular IOR Level"].default_value = 0
at = nt.nodes.new("ShaderNodeVertexColor"); at.layer_name = "c"; nt.links.new(at.outputs[0], b.inputs["Base Color"])
me.materials.append(m); s.collection.objects.link(bpy.data.objects.new("sward", me))

# ---- litter underneath
g = bpy.data.meshes.new("g"); R = 1.0; g.from_pydata([(-R, -R, 0), (TILE + R, -R, 0), (TILE + R, TILE + R, 0), (-R, TILE + R, 0)], [], [(0, 1, 2, 3)])
uv = g.uv_layers.new(); uv.data.foreach_set("uv", [c / TILE for v in ((-R, -R), (TILE + R, -R), (TILE + R, TILE + R), (-R, TILE + R)) for c in v])
gm = bpy.data.materials.new("g"); gm.use_nodes = True; nt = gm.node_tree; b = nt.nodes["Principled BSDF"]; b.inputs["Roughness"].default_value = 1; b.inputs["Specular IOR Level"].default_value = 0
im = nt.nodes.new("ShaderNodeTexImage"); im.image = bpy.data.images.load(f"{ROOT}/src/tex/leafy_grass/leafy_grass_diff_2k.jpg")
hs = nt.nodes.new("ShaderNodeHueSaturation"); hs.inputs["Saturation"].default_value = .7; hs.inputs["Value"].default_value = .30
nt.links.new(im.outputs[0], hs.inputs["Color"]); nt.links.new(hs.outputs[0], b.inputs["Base Color"])
g.materials.append(gm); s.collection.objects.link(bpy.data.objects.new("g", g))

light.cycles(256)
w = bpy.data.worlds.new("w"); s.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
# mostly sky, with a soft key so blades have a lit and a shaded side
k = bpy.data.lights.new("k", "SUN"); k.energy = 1.2; k.angle = .6; ko = bpy.data.objects.new("k", k); ko.rotation_euler = (math.radians(38), 0, math.radians(37)); s.collection.objects.link(ko)
cam = bpy.data.cameras.new("c"); co = bpy.data.objects.new("c", cam); s.collection.objects.link(co); s.camera = co
cam.type = "ORTHO"; cam.ortho_scale = TILE; co.location = (TILE / 2, TILE / 2, 3)
s.render.resolution_x = s.render.resolution_y = RES; s.render.resolution_percentage = 100
s.view_settings.view_transform = "Raw"; s.render.image_settings.file_format = "OPEN_EXR"; s.render.filepath = f"{ROOT}/_sward.exr"
bpy.ops.render.render(write_still=True)
r = bpy.data.images.load(f"{ROOT}/_sward.exr"); r.colorspace_settings.name = "Non-Color"
a = np.empty(RES * RES * 4, np.float32); r.pixels.foreach_get(a); a = a.reshape(RES, RES, 4)[::-1, :, :3]
print("mean", a.mean((0, 1)), "p1", np.percentile(a, 1, (0, 1)), "p99", np.percentile(a, 99, (0, 1)))
# sqrt of the light over 0.4, which the shader squares again
Image.fromarray((np.sqrt(np.clip(a / .4, 0, 1)) * 255 + .5).astype(np.uint8)).save(OUT, quality=80, method=6); print(OUT, os.path.getsize(OUT) // 1024, "KB")
