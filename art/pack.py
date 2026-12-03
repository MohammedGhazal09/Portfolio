"""Turns the raw bake (.cache) into the small files the site ships (src/room/assets). Run after bake.py with plain CPython."""
import os, sys, subprocess, shutil
import bpy
import numpy as np
from PIL import Image
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..")); C = f"{ROOT}/.cache"; OUT = f"{ROOT}/src/room/assets"
RANGE = {"day": 4.0, "night": 1.5}

def denoise(a):
    """Intel OIDN through Blender's compositor, in log space so dark night texels are treated like bright ones"""
    h, w = a.shape[:2]; px = np.ones((h, w, 4), np.float32); px[..., :3] = np.log1p(a * 50)
    im = bpy.data.images.new("in", w, h, float_buffer=True, alpha=False); im.colorspace_settings.name = "Non-Color"; im.pixels.foreach_set(px.ravel())
    p = f"{C}/_dn_in.exr"; im.filepath_raw = p; im.file_format = "OPEN_EXR"; im.save(); bpy.data.images.remove(im)
    s = bpy.context.scene; s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = w, h, 100
    ng = bpy.data.node_groups.new("dn", "CompositorNodeTree"); ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    img = ng.nodes.new("CompositorNodeImage"); img.image = bpy.data.images.load(p); img.image.colorspace_settings.name = "Non-Color"
    d = ng.nodes.new("CompositorNodeDenoise"); o = ng.nodes.new("NodeGroupOutput")
    ng.links.new(img.outputs[0], d.inputs[0]); ng.links.new(d.outputs[0], o.inputs[0]); s.compositing_node_group = ng
    s.render.use_compositing = True; s.view_settings.view_transform = "Raw"
    s.render.image_settings.file_format = "OPEN_EXR"; s.render.image_settings.color_depth = "32"; s.render.filepath = f"{C}/_dn_out.exr"
    bpy.ops.render.render(write_still=True)
    r = bpy.data.images.load(f"{C}/_dn_out.exr"); r.colorspace_settings.name = "Non-Color"
    b = np.empty(h * w * 4, np.float32); r.pixels.foreach_get(b); bpy.data.images.remove(r); bpy.data.node_groups.remove(ng)
    b = np.expm1(b.reshape(h, w, 4)[..., :3]) / 50
    print("denoise", a.shape, "mean", a.mean(), "->", b.mean(), "max abs", np.abs(a - b).max(), flush=True)
    return np.clip(b, 0, None)

def save(a, path, q): Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(path, quality=q, method=6, exact=True); print(path, os.path.getsize(path) // 1024, "KB", flush=True)

def bleed(a, mask, n):
    """grow covered pixels outwards so filtering and mip levels never pull in black"""
    a, mask = a.copy(), mask.copy()
    for _ in range(n):
        acc = np.zeros_like(a); cnt = np.zeros(mask.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            m = np.roll(mask, (dy, dx), (0, 1)); acc += np.roll(a, (dy, dx), (0, 1)) * m[..., None]; cnt += m
        new = ~mask & (cnt > 0); a[new] = acc[new] / cnt[new][:, None]; mask |= new
    return a

def lightmaps(keys=("lm1", "lm2", "ground")):
    for k in keys:
        raw = {m: np.load(f"{C}/bake_{k}_{m}.npy") for m in RANGE}
        mask = np.maximum(raw["day"], raw["night"]).max(2) > 1e-7
        for mode, a in raw.items():
            b = denoise(bleed(a, mask, 12) if k != "ground" else a)
            save(np.cbrt(np.clip(b / RANGE[mode], 0, 1)), f"{OUT}/{k}_{mode}.webp", 94 if k == "ground" else 99)

def foliage():
    g = Image.open(next(p for p in (f"{C}/src/tex/leafy_grass/{f}" for f in os.listdir(f"{C}/src/tex/leafy_grass")) if "diff" in p)).convert("RGB").resize((1024, 1024), Image.LANCZOS)
    g.save(f"{OUT}/grass.webp", quality=80, method=6)
    cols = []
    for k in range(4):
        im = bpy.data.images.load(f"{C}/imp_{k}.exr"); w, h = im.size; b = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(b); b = b.reshape(h, w, 4)[::-1]
        a = np.clip(b[..., 3:], 0, 1); rgb = np.where(a > 1e-3, b[..., :3] / np.maximum(a, 1e-3), 0)
        rgb = bleed(rgb, a[..., 0] >= .25, 24)
        x = np.concatenate([np.sqrt(np.clip(rgb / 2.3, 0, 1)), a], 2)
        cols.append(np.asarray(Image.fromarray((x * 255 + .5).astype(np.uint8), "RGBA").resize((512, 512), Image.LANCZOS)))
    Image.fromarray(np.concatenate(cols, 1), "RGBA").save(f"{OUT}/trees.webp", quality=88, method=6, exact=True); print("trees", os.path.getsize(f"{OUT}/trees.webp") // 1024, "KB")

# roughness maps and small props never fill the screen
SMALL = "{*_arm_*,*_rough_*,occlusion*,*paper*,Camera_*,chess_*,pachira_*,potted_plant_*,tea_set_*,brass_*,ceramic_*,wicker_*,wooden_bowl_*,book_*,modern_ceiling_*,outdoor_*_nor_*,side_table_*_nor_*,stone_fire_pit_nor_*}"

def models():
    npx = shutil.which("npx")
    def gt(*a): subprocess.run([npx, "gltf-transform", *a], check=True, cwd=ROOT, stdout=subprocess.DEVNULL)
    for n, size in (("room", 1024), ("tree", 1024)):
        src, t = f"{C}/out/{n}.glb", f"{C}/out/_{n}.glb"
        gt("dedup", src, t); gt("resize", t, t, "--width", str(size), "--height", str(size), "--pattern", "!(herringbone*)")  # the floor fills half the screen and keeps 2k
        gt("resize", t, t, "--width", "512", "--height", "512", "--pattern", SMALL)
        gt("webp", t, t, "--quality", "82"); gt("weld", t, t)
        gt("meshopt", t, f"{OUT}/{n}.glb", "--level", "medium", "--quantize-position", "16", "--quantize-texcoord", "16", "--quantize-normal", "10", "--quantize-color", "8")
        print(n, os.path.getsize(f"{OUT}/{n}.glb") / 1e6, "MB", flush=True)

for f in sys.argv[1:] or ("lightmaps", "foliage", "models"): globals()[f]()
