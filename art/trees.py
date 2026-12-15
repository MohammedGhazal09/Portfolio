"""Hero jacaranda (reduced from 3.9M tris) -> .cache/tree.blend (trunk, and leaves that cast the baked shadow).
  impostors: trees.webp, pictures of distant trees.   bloom: the crown itself, src/room/assets/bloom.bin (where the clusters sit), bloom.webp and bloom_lit.webp (what they look like, how light falls on them)."""
import bpy, os, sys, math
import numpy as np
from mathutils import Vector, Matrix
from mathutils.kdtree import KDTree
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
    # distant trees as flat pictures that can still be lit from anywhere: each is lit from five sides here, and what comes back is stored as
    #   R, B: how much more light it returns from the right than from the left, from above than from the side.  G: how much of the sky reaches it.  A: cover, 1 on bark, .8 on leaves
    from PIL import Image
    OUT = os.path.abspath(f"{ROOT}/../src/room/assets"); S = 512; COLS = 5
    # model, turned by, cut off below: a crown without its trunk makes a bush
    CELLS = [("tree_small_02", 0, 0), ("tree_small_02", 115, 0), ("island_tree_01", 0, 0), ("island_tree_01", 100, 0), ("island_tree_02", 0, 0), ("island_tree_02", 110, 0), ("spruce", 1, 0), ("spruce", 2, 0), ("island_tree_02", 215, 1.6), ("jacaranda_tree", 0, 0)]
    def spruce(seed):
        """12 m of it: whorls of drooping boughs, each hung with sprays of needles"""
        r = np.random.default_rng(seed); V, F, M = [], [], []; H = 12.0
        def tri(a, b, c, m): i = len(V); V.extend((tuple(a), tuple(b), tuple(c))); F.append((i, i + 1, i + 2)); M.append(m)
        def rod(a, b, ra, rb, n=5):
            d = (b - a) / np.linalg.norm(b - a); u = np.cross(d, (.3, .5, .8)); u /= np.linalg.norm(u); w = np.cross(d, u)
            ring = lambda c, q: [c + (u * math.cos(t) + w * math.sin(t)) * q for t in np.arange(n) * 2 * math.pi / n]; A, B = ring(a, ra), ring(b, rb)
            for k in range(n): tri(A[k], A[(k + 1) % n], B[k], 0); tri(A[(k + 1) % n], B[(k + 1) % n], B[k], 0)
        rod(np.zeros(3), np.array((0, 0, H * .97)), .17, .01, 8); z = H * .07
        while z < H * .985:
            t = z / H; reach = 2.3 * (1 - t) ** .86 * min(1, .55 + t * 4) * r.uniform(.8, 1.08) + .05; n = int(r.integers(5, 9)); turn = r.random() * 6.28
            for k in range(n):
                a = turn + k * 2 * math.pi / n + r.normal() * .22; L = reach * r.uniform(.62, 1.12) * (.35 if r.random() < .06 else 1); out = np.array((math.cos(a), math.sin(a), 0)); side = np.array((-out[1], out[0], 0))
                rise = .42 * t - .30; z0 = z + r.normal() * .08
                at = lambda q: out * L * q + np.array((0, 0, z0 + L * (rise * q - .30 * q * (1 - q) * 2 + .22 * q ** 3)))
                rod(at(0), at(.8), .022 * (1 - t) + .006, .004, 3)
                for q in np.arange(.12, 1.02, .16 / max(L, .5)):
                    c = at(q); w = L * .34 * (1 - q * .72) * min(1, q * 4) + .07 * (1 - t)
                    for s in (-1, 1):
                        for e in range(1, max(2, int(w / .10)) + 1):
                            b = c + (side * s * .92 + out * .45) * w * e / max(1, int(w / .10)); b[2] -= .10 * w * e * .4
                            for _ in range(5):
                                d = out * r.uniform(.1, .9) + side * s * r.uniform(-.1, .9) + np.array((0, 0, r.uniform(-1.0, .25))); d /= np.linalg.norm(d); l = r.uniform(.14, .27) * (1 - .6 * t); g = np.cross(d, r.normal(size=3)); g *= .030 / np.linalg.norm(g)
                                tri(b - g, b + g, b + d * l, 1)
            z += .40 * (1 - t * .62) * r.uniform(.75, 1.25)
        me = bpy.data.meshes.new("spruce"); me.from_pydata(V, [], F)
        for nm in ("bark", "leaves"): me.materials.append(bpy.data.materials.new(nm)); me.materials[-1].use_nodes = True
        me.polygons.foreach_set("material_index", M); o = bpy.data.objects.new("spruce", me); bpy.context.scene.collection.objects.link(o); return o
    sheet = np.zeros((2 * S, COLS * S, 4), np.float32)
    for i, (k, turn, cut) in enumerate(CELLS):
        if "only" in sys.argv and str(i) not in sys.argv: continue
        if k == "spruce": bpy.ops.wm.read_factory_settings(use_empty=True); o = spruce(turn)
        else: o = load(k); o.data.transform(Matrix.Rotation(math.radians(turn), 4, "Z"))
        s = bpy.context.scene; light.cycles(96); s.cycles.max_bounces = 4; s.render.use_persistent_data = True; light._clear()
        tint = []
        for m in o.data.materials:
            nt = m.node_tree; old = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"); leaf = "leaves" in m.name; src = old.inputs["Base Color"].links
            # its picture as light and dark only, round a mean of .4
            dif = nt.nodes.new("ShaderNodeBsdfDiffuse"); dif.inputs[0].default_value = (.4, .4, .4, 1); col = None
            if src:
                img = next(n for n in nt.nodes if n.type == "TEX_IMAGE" and n.image and "diff" in n.image.name).image; px = np.empty(img.size[0] * img.size[1] * 4, np.float32); img.pixels.foreach_get(px)
                lin = np.where(px <= .04045, px / 12.92, ((px + .055) / 1.055) ** 2.4).reshape(-1, 4)[:, :3]; mean = float((lin @ [.2126, .7152, .0722]).mean()); tint.append((m.name, lin.mean(0).round(3).tolist()))
                bw = nt.nodes.new("ShaderNodeRGBToBW"); mu = nt.nodes.new("ShaderNodeMath"); mu.operation = "MULTIPLY"; mu.inputs[1].default_value = .4 / mean; nt.links.new(src[0].from_socket, bw.inputs[0]); nt.links.new(bw.outputs[0], mu.inputs[0]); col = mu.outputs[0]; nt.links.new(col, dif.inputs[0])
            sh = dif
            if leaf:
                tr = nt.nodes.new("ShaderNodeBsdfTranslucent"); tr.inputs[0].default_value = (.4, .4, .4, 1); sh = nt.nodes.new("ShaderNodeMixShader"); sh.inputs[0].default_value = .3
                if col: nt.links.new(col, tr.inputs[0])
                nt.links.new(dif.outputs[0], sh.inputs[1]); nt.links.new(tr.outputs[0], sh.inputs[2])
            mk = nt.nodes.new("ShaderNodeEmission"); mk.name = "mask"; mk.inputs[0].default_value = (0, 0, 0, 1) if leaf else (1, 1, 1, 1)
            out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"); out.name = "out"; sh.name = "lit"; nt.links.new(sh.outputs[0], out.inputs[0])
        c = [Vector(v) for v in o.bound_box]; mn = Vector([min(p[a] for p in c) for a in range(3)]); mx = Vector([max(p[a] for p in c) for a in range(3)])
        base = max(mn.z, cut); h = max(mx.z - base, mx.x - mn.x) * 1.02
        g = bpy.data.meshes.new("g"); g.from_pydata([(-300, -300, base), (300, -300, base), (300, 300, base), (-300, 300, base)], [], [(0, 1, 2, 3)]); go = bpy.data.objects.new("g", g); s.collection.objects.link(go); go.visible_camera = False
        gm = bpy.data.materials.new("gm"); gm.use_nodes = True; gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (.12, .12, .12, 1); g.materials.append(gm)
        cam = bpy.data.cameras.new("c"); co = bpy.data.objects.new("c", cam); s.collection.objects.link(co); s.camera = co
        cam.type = "ORTHO"; cam.ortho_scale = h; co.location = ((mn.x + mx.x) / 2, mn.y - 60, base + h / 2 - .01 * h); co.rotation_euler = (math.pi / 2, 0, 0); cam.clip_end = 500
        w = bpy.data.worlds.new("W"); s.world = w; w.use_nodes = True; bg = w.node_tree.nodes["Background"]; bg.inputs[0].default_value = (1, 1, 1, 1)
        s.render.film_transparent = True; s.render.resolution_x = s.render.resolution_y = 2 * S; s.view_settings.view_transform = "Raw"; s.render.image_settings.file_format = "OPEN_EXR"; s.render.image_settings.color_mode = "RGBA"
        def shoot(sky, sun):
            light._clear(); bg.inputs[1].default_value = sky
            if sun: light._light("SUN", (0, 0, 5), math.pi, (1, 1, 1), .06, Vector(sun).normalized().to_track_quat("Z", "Y").to_euler())
            s.render.filepath = f"{ROOT}/_imp.exr"; bpy.ops.render.render(write_still=True)
            im = bpy.data.images.load(f"{ROOT}/_imp.exr"); b = np.empty(4 * S * S * 4, np.float32); im.pixels.foreach_get(b); bpy.data.images.remove(im); b = b.reshape(2 * S, 2 * S, 4)[::-1]
            return b[..., 0], b[..., 3]
        sky, cover = shoot(1, None); sky = sky / .4; R, L, T, N, B = (shoot(0, d)[0] / .4 for d in ((1, 0, .25), (-1, 0, .25), (0, 0, 1), (0, -1, .25), (0, 1, .25)))
        for m in o.data.materials: m.node_tree.links.new(m.node_tree.nodes["mask"].outputs[0], m.node_tree.nodes["out"].inputs[0])
        bark = shoot(0, None)[0]
        def small(q): return q.reshape(S, 2, S, 2).mean((1, 3))  # everything is still weighted by cover here
        sky, R, L, T, N, B, bark, cover = map(small, (sky, R, L, T, N, B, bark, cover)); cv = np.maximum(cover, 1e-3); side = (R + L + N + B) / 4; m = cover > .5
        x, y = (R - L) / 2 / np.maximum(side, .02 * cv), (T - side) / np.maximum(side, .02 * cv) * .5
        print("IMP", i, k, round(h, 2), "sky", (sky / cv)[m].mean().round(3), "from a side", (side / cv)[m].mean().round(3), "R L T front back", [float((q / cv)[m].mean().round(3)) for q in (R, L, T, N, B)], "p5 p95 x", np.percentile(x[m], (5, 95)).round(2), "y", np.percentile(y[m], (5, 95)).round(2), tint, flush=True)
        rgb = np.clip(np.stack([x * .5 + .5, np.sqrt(sky / cv / np.percentile((sky / cv)[m], 97)), y * .5 + .5], 2), 0, 1); known = cover >= .25
        for _ in range(24):
            acc = np.zeros_like(rgb); nn = np.zeros(known.shape, np.float32)
            for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)): q = np.roll(known, (dy, dx), (0, 1)); acc += np.roll(rgb, (dy, dx), (0, 1)) * q[..., None]; nn += q
            new = ~known & (nn > 0); rgb[new] = acc[new] / nn[new][:, None]; known |= new
        rgb[~known] = (.5, .6, .5)
        r0, c0 = divmod(i, COLS); sheet[r0 * S:(r0 + 1) * S, c0 * S:(c0 + 1) * S] = np.dstack([rgb, cover * (.8 + .2 * np.clip(bark / cv, 0, 1))])
    np.save(f"{ROOT}/_sheet.npy", sheet)
    Image.fromarray((sheet * 255 + .5).astype(np.uint8), "RGBA").save(f"{OUT}/trees.webp", quality=66, method=6, exact=True); print("trees.webp", os.path.getsize(f"{OUT}/trees.webp") // 1024, "KB")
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
    # the outermost first: from any side they hide the rest, which then costs nothing to draw
    o_ = np.argsort(-sky); p, sun, sky, nrm = p[o_], sun[o_], sky[o_], nrm[o_]
    P = np.stack([p[:, 0], p[:, 2], -p[:, 1]], 1); NR = np.stack([nrm[:, 0], nrm[:, 2], -nrm[:, 1]], 1)  # three.js axes
    mn, mx = P.min(0), P.max(0); size = .26 + .18 * rng.random(len(P)) ** 1.5
    rnd = rng.integers(0, 256, len(P)); kind = rng.integers(0, 8, len(P))
    u16 = np.c_[np.round((P - mn) / (mx - mn) * 65535), np.round(size * 65535)].astype("<u2")
    i8 = np.c_[np.round(NR * 127), rng.integers(-127, 128, len(P))].astype("i1"); u8 = np.c_[sun * 255, np.clip(sky * 1.25, 0, 1) * 255, rnd, kind].astype("u1")
    open(f"{OUT}/bloom.bin", "wb").write(np.r_[mn, mx].astype("<f4").tobytes() + u16.tobytes() + i8.tobytes() + u8.tobytes())
    print("BLOOM", len(c), "leaves ->", len(P), "clusters", mn, mx, "sun", sun.mean(), "sky", sky.mean(), os.path.getsize(f"{OUT}/bloom.bin") // 1024, "KB", flush=True)
    # ---- what: loose panicles of trumpet flowers on bare twigs, a few feathery leaves. Each picture is lit from five sides, like the distant trees
    bpy.ops.wm.read_factory_settings(use_empty=True); s = bpy.context.scene; mix = lambda a, b, t: tuple(x + (y - x) * t for x, y in zip(a, b))
    V, F, C, TH = [], [], [], []  # corners, faces, colour, thin (petals and leaves let light through)
    def put(vs, fs, cs, thin):
        b = len(V); V.extend(tuple(v) for v in vs); F.extend(tuple(i + b for i in f) for f in fs); C.extend(cs); TH.extend([thin] * len(fs))
    def frame(at, d):
        d = Vector(d).normalized(); return Matrix.Translation(Vector(at)) @ d.to_track_quat("Z", "Y").to_matrix().to_4x4()
    def flower(M, size, r2, bud=False):
        """a trumpet 5 cm long: pale throat, violet bell, five spreading lobes"""
        m, kk = 14, 7; hue = r2.random(); rim = mix((.30, .20, .70), (.38, .23, .74), hue); deep = mix((.16, .10, .46), (.22, .12, .50), hue); vs, cs = [], []
        for i in range(kk):
            t = i / (kk - 1)
            for j in range(m):
                a = 2 * math.pi * j / m; lobe = max(0, t - .6) / .4; w = .5 + .5 * math.cos(5 * a)
                rr = .05 * math.sin(math.pi * min(1, t * .9 + .08)) if bud else .035 + .12 * t ** .75 + lobe ** 1.4 * (.05 + .13 * w)
                q = (rr * math.cos(a), rr * math.sin(a), t * (.42 if bud else .62) - (0 if bud else lobe ** 2 * .08 * w)); vs.append(M @ (Vector(q) * size))
                cs.append(mix(deep, rim, t ** .8) if t < .8 or bud else mix(rim, (.56, .50, .86), (t - .8) * 2.2 * w))
        put(vs, [(i * m + j, i * m + (j + 1) % m, (i + 1) * m + (j + 1) % m, (i + 1) * m + j) for i in range(kk - 1) for j in range(m)], cs, True)
    def stem(pts, r0, r1, col=(.17, .13, .10)):
        """a twig through the points, thinner towards the end"""
        n = 5; vs = []
        for k, q in enumerate(pts):
            d = (pts[min(k + 1, len(pts) - 1)] - pts[max(k - 1, 0)]).normalized(); u = d.cross(Vector((.3, .5, .8))).normalized(); w = d.cross(u); rr = r0 + (r1 - r0) * k / (len(pts) - 1)
            vs += [q + (u * math.cos(a) + w * math.sin(a)) * rr for a in np.arange(n) * 2 * math.pi / n]
        put(vs, [(k * n + j, k * n + (j + 1) % n, (k + 1) * n + (j + 1) % n, (k + 1) * n + j) for k in range(len(pts) - 1) for j in range(n)], [col] * len(vs), False)
    def panicle(r2, base, axis, length, many):
        """a pyramid of side branches up a nodding stalk, flowers nodding outwards, buds at the tips"""
        axis = Vector(axis).normalized(); side = axis.cross(Vector((0, 1, 0))).normalized(); bend = r2.uniform(-.25, .25)
        at = lambda t: Vector(base) + axis * length * t + side * bend * length * t * t
        stem([at(t) for t in np.linspace(0, 1, 6)], .011, .004)
        nb = int(r2.integers(7, 12)); spin = r2.random() * 6.28
        for i in range(nb):
            t = .10 + .82 * (i + r2.uniform(-.3, .3)) / nb; phi = spin + i * 2.4 + r2.normal() * .3; o = at(t)
            out = (side * math.cos(phi) + Vector((0, 1, 0)).cross(axis).normalized() * math.sin(phi)).normalized()
            lb = (.20 * (1 - t) ** .9 + .05) * r2.uniform(.7, 1.2) * length; d = (out * .9 + axis * .55).normalized()
            pts = [o + d * lb * q + axis * .10 * lb * q * q for q in np.linspace(0, 1, 4)]; stem(pts, .005, .0025)
            for f in range(int(3 + many * (1 - .6 * t) * r2.uniform(.7, 1.2))):
                q = 1 - .7 * r2.random() ** 1.5; p0 = pts[0].lerp(pts[-1], q); fd = (out * .75 - axis * .55 + Vector(r2.normal(size=3)) * .35).normalized()
                if r2.random() < .15: continue  # gaps: the sky shows through
                flower(frame(p0 + fd * .02, fd), .27 * r2.uniform(.82, 1.12), r2, r2.random() < .12 + .5 * t)
            flower(frame(pts[-1], d), .26, r2, True)
        for b in range(4): flower(frame(at(1) + Vector(r2.normal(size=3)) * .03, axis + Vector(r2.normal(size=3)) * .4), .24, r2, True)
    def frond(r2, base, d, size):
        """a feathery bipinnate leaf: pinnae in pairs, slender leaflets in two staggered rows, the whole leaf drooping"""
        d = Vector(d).normalized(); side = d.cross(Vector((0, 1, 0))).normalized(); up = side.cross(d)
        stem([Vector(base) + (d * t - up * .25 * t * t) * size for t in np.linspace(0, 1, 5)], .004, .002, (.16, .2, .06))
        for i in range(12):
            t = .12 + i * .072; o = Vector(base) + (d * t - up * .25 * t * t) * size; L = .23 * math.sin(math.pi * (.1 + .8 * i / 11)) * size
            for sgn in (-1, 1):
                pd = (side * sgn * .9 + d * .45 - up * .25).normalized(); n = int(L / .022)
                for k in range(n):
                    for e, half in ((-1, 0), (1, .5)):
                        q = o + pd * ((k + half) * .022 + .01) - up * .25 * (k / max(n, 1)) ** 2 * L; nn = pd.cross(up).normalized() * e * sgn
                        l = .055 * r2.uniform(.8, 1.2) * (1 - .4 * k / max(n, 1)); w = .009 * r2.uniform(.85, 1.15); tip = q + (nn * .9 + pd * .35).normalized() * l
                        put([q, q + (tip - q) * .45 + pd * w, tip, q + (tip - q) * .45 - pd * w], [(0, 1, 2, 3)], [mix((.05, .10, .015), (.12, .17, .03), r2.random())] * 4, True)
    CELLS = [(1, 60, 0), (1, 75, 0), (1, 45, 1), (2, 40, 0), (1, 55, 0), (2, 35, 1), (1, 65, 2), (3, 22, 1)]  # panicles, flowers on the longest branch, leaves
    def cell(k):
        V.clear(); F.clear(); C.clear(); TH.clear(); r2 = np.random.default_rng(70 + k); n, many, leaves = CELLS[k]
        for j in range(n):
            lean = (r2.uniform(-.35, .35) + (j - (n - 1) / 2) * .55, 0, 1); length = r2.uniform(1.0, 1.2) / (1 + .25 * (n - 1))
            panicle(r2, (r2.uniform(-.12, .12) + (j - (n - 1) / 2) * .25, r2.uniform(-.1, .1), -.72), lean, length, many / 8)
        for j in range(leaves): frond(r2, (r2.uniform(-.1, .1), .05, -.62), (r2.choice((-1, 1)) * r2.uniform(.7, 1), r2.uniform(-.3, .3), r2.uniform(.3, .75)), r2.uniform(.45, .58))
        me = bpy.data.meshes.new("c"); me.from_pydata(V, [], F); me.color_attributes.new("c", "FLOAT_COLOR", "POINT").data.foreach_set("color", np.array([(*q, 1) for q in C], np.float32).ravel())
        for q, th in zip(me.polygons, TH): q.use_smooth = True; q.material_index = int(th)
        for th in (0, 1):
            m = bpy.data.materials.new("m"); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear(); at_ = nt.nodes.new("ShaderNodeAttribute"); at_.attribute_name = "c"
            dif = nt.nodes.new("ShaderNodeBsdfDiffuse"); dif.inputs[0].default_value = (.45, .45, .45, 1); sh = dif
            if th: tr = nt.nodes.new("ShaderNodeBsdfTranslucent"); tr.inputs[0].default_value = (.45, .45, .45, 1); sh = nt.nodes.new("ShaderNodeMixShader"); sh.inputs[0].default_value = .35; nt.links.new(dif.outputs[0], sh.inputs[1]); nt.links.new(tr.outputs[0], sh.inputs[2])
            em = nt.nodes.new("ShaderNodeEmission"); nt.links.new(at_.outputs[0], em.inputs[0]); out = nt.nodes.new("ShaderNodeOutputMaterial"); sh.name = "lit"; em.name = "alb"; out.name = "out"; nt.links.new(sh.outputs[0], out.inputs[0]); me.materials.append(m)
        o = bpy.data.objects.new("c", me); s.collection.objects.link(o); print("CELL", k, len(F), "faces", flush=True); return o
    light.cycles(64); s.cycles.max_bounces = 4; light._clear(); w = bpy.data.worlds.new("W"); s.world = w; w.use_nodes = True; bg = w.node_tree.nodes["Background"]; bg.inputs[0].default_value = (1, 1, 1, 1)
    cam = bpy.data.cameras.new("c"); co = bpy.data.objects.new("c", cam); s.collection.objects.link(co); s.camera = co; cam.type = "ORTHO"; cam.ortho_scale = 1.6; co.location = (0, -10, 0); co.rotation_euler = (math.pi / 2, 0, 0)
    s.render.film_transparent = True; s.render.resolution_x = s.render.resolution_y = 1024; s.view_settings.view_transform = "Raw"; s.render.image_settings.file_format = "OPEN_EXR"; s.render.image_settings.color_mode = "RGBA"
    def shoot(sky, sun):
        light._clear(); bg.inputs[1].default_value = sky
        if sun: light._light("SUN", (0, 0, 5), math.pi, (1, 1, 1), .06, Vector(sun).normalized().to_track_quat("Z", "Y").to_euler())
        s.render.filepath = f"{ROOT}/_bloom.exr"; bpy.ops.render.render(write_still=True)
        im = bpy.data.images.load(f"{ROOT}/_bloom.exr"); b = np.empty(1024 * 1024 * 4, np.float32); im.pixels.foreach_get(b); bpy.data.images.remove(im); b = b.reshape(1024, 1024, 4)[::-1]
        return b.reshape(512, 2, 512, 2, 4).mean((1, 3))
    alb_ = np.zeros((1024, 2048, 4), np.float32); lit_ = np.zeros((512, 1024, 3), np.float32)
    def bleed(a, m, n):
        for _ in range(n):
            acc = np.zeros_like(a); nn = np.zeros(m.shape, np.float32)
            for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)): q = np.roll(m, (dy, dx), (0, 1)); acc += np.roll(a, (dy, dx), (0, 1)) * q[..., None]; nn += q
            new = ~m & (nn > 0); a[new] = acc[new] / nn[new][:, None]; m |= new
        return a
    for k in range(8):
        o = cell(k); sky = shoot(1, None); cover = sky[..., 3]; cv = np.maximum(cover, 1e-3); R, L, T, N, B = (shoot(0, d)[..., 0] / .45 for d in ((1, 0, .25), (-1, 0, .25), (0, 0, 1), (0, -1, .25), (0, 1, .25)))
        for m in o.data.materials: m.node_tree.links.new(m.node_tree.nodes["alb"].outputs[0], m.node_tree.nodes["out"].inputs[0])
        alb = shoot(0, None)[..., :3] / cv[..., None]; sky = sky[..., 0] / .45 / cv; side = (R + L + N + B) / 4 / cv; m = cover > .5
        x, y = (R - L) / 2 / cv / np.maximum(side, .02), (T / cv - side) / np.maximum(side, .02) * .5
        print("BLOOM CELL", k, "sky", sky[m].mean().round(3), "side", side[m].mean().round(3), "R L T front back", [float((q / cv)[m].mean().round(3)) for q in (R, L, T, N, B)], "x", np.percentile(x[m], (5, 95)).round(2), "y", np.percentile(y[m], (5, 95)).round(2), flush=True)
        rr, cc = divmod(k, 4); known = cover >= .25
        alb_[rr * 512:(rr + 1) * 512, cc * 512:(cc + 1) * 512] = np.dstack([bleed(np.sqrt(np.clip(alb, 0, 1)), known.copy(), 24), cover])
        l = bleed(np.clip(np.stack([x * .5 + .5, np.sqrt(np.clip(sky / 1.2, 0, 1)), y * .5 + .5], 2), 0, 1), known.copy(), 24)
        lit_[rr * 256:(rr + 1) * 256, cc * 256:(cc + 1) * 256] = l.reshape(256, 2, 256, 2, 3).mean((1, 3)); bpy.data.objects.remove(o)
    Image.fromarray((alb_ * 255 + .5).astype(np.uint8), "RGBA").save(f"{OUT}/bloom.webp", quality=80, method=6, exact=True)
    Image.fromarray((lit_ * 255 + .5).astype(np.uint8), "RGB").save(f"{OUT}/bloom_lit.webp", quality=82, method=6)
    print("bloom.webp", os.path.getsize(f"{OUT}/bloom.webp") // 1024, "KB, bloom_lit.webp", os.path.getsize(f"{OUT}/bloom_lit.webp") // 1024, "KB")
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
        target = {"jacaranda_tree_leaves": 105000, "jacaranda_tree_branches": 30000, "jacaranda_tree_trunk": 24000}[nm]
        bpy.context.view_layer.objects.active = p; d = p.modifiers.new("d", "DECIMATE"); d.ratio = min(1, target / t); bpy.ops.object.modifier_apply(modifier="d")
        p.name = nm; p.data.transform(Matrix.Scale(.56, 4)); p["g"] = "tree"; p.location = (-9, 30, -.6)
        while len(p.data.uv_layers) > 1: p.data.uv_layers.remove(p.data.uv_layers[-1])
        p.data.uv_layers[0].name = "UVMap"
        print("TREE", nm, t, len(p.data.polygons), flush=True)
    # thinning and decimating leave bits of twig in the air where what held them melted away, and bare tips past the last flowers that poke out of the crown as dark shards.
    # The wood as 12 cm cells (filled along every edge, so long thin triangles stay joined) grown out from the trunk a ring at a time: a cell stays if flowers of bloom.bin sit within 20 cm of it or of the cells grown out of it
    def corners(me): a = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get("co", a); return a.reshape(-1, 3)
    br = bpy.data.objects["jacaranda_tree_branches"].data; v = corners(br)
    e = np.empty(len(br.edges) * 2, np.int32); br.edges.foreach_get("vertices", e); a, b = v[e[0::2]], v[e[1::2]]
    m = np.maximum(1, np.ceil(np.linalg.norm(b - a, axis=1) / .04)).astype(int); k = np.repeat(np.arange(len(m)), m)
    along = a[k] + (b - a)[k] * ((np.arange(m.sum()) - np.repeat(np.cumsum(m) - m, m)) / np.repeat(m, m))[:, None]
    cells = set(map(tuple, np.unique(np.floor(np.r_[v, along] / .12).astype(np.int64), axis=0).tolist()))
    N26 = [(x, y, z) for x in (-1, 0, 1) for y in (-1, 0, 1) for z in (-1, 0, 1)]
    def around(cs): return {(x + p, y + q, z + r) for x, y, z in cs for p, q, r in N26}
    rings = [around(map(tuple, np.unique(np.floor(corners(bpy.data.objects["jacaranda_tree_trunk"].data) / .12).astype(np.int64), axis=0).tolist())) & cells]; seen = set(rings[0])
    while rings[-1]:
        nxt = around(rings[-1]) & cells; nxt -= seen; seen |= nxt; rings.append(nxt)
    raw = open(f"{ROOT}/../src/room/assets/bloom.bin", "rb").read(); box = np.frombuffer(raw, "<f4", 6); u = np.frombuffer(raw, "<u2", (len(raw) - 24) // 2, 24).reshape(-1, 4)[:, :3]
    P = box[:3] + (box[3:] - box[:3]) * u / 65535; kd = KDTree(len(P))
    for i, p in enumerate(np.c_[P[:, 0], -P[:, 2], P[:, 1]] - np.array([-9, 30, -.6])): kd.insert(p, i)  # three.js axes back to the tree's own
    kd.balance()
    need = {c for c in seen if kd.find([(x + .5) * .12 for x in c])[2] < .2} | rings[0]
    for i in range(len(rings) - 1, 0, -1): need |= around(rings[i] & need) & rings[i - 1]
    gone = np.array([c not in need for c in map(tuple, np.floor(v / .12).astype(np.int64).tolist())])
    print("TWIGS", int(gone.sum()), "of", len(v), "corners float or stick out bare past the flowers", flush=True)
    bm = bmesh.new(); bm.from_mesh(br); bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(gone)[0]], context="VERTS"); bm.to_mesh(br); bm.free()
    bpy.ops.file.pack_all(); bpy.ops.wm.save_as_mainfile(filepath=f"{ROOT}/tree.blend", compress=True)
