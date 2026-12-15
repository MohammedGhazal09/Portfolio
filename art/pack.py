"""Turns the raw bake (.cache) into the small files the site ships (src/room/assets). Run after bake.py with plain CPython."""
import os, sys, subprocess
import bpy
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(__file__))
import light
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..")); C = f"{ROOT}/.cache"; OUT = f"{ROOT}/src/room/assets"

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

def save(a, path, **k): Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(path, method=6, exact=True, **k); print(path, os.path.getsize(path) // 1024, "KB", flush=True)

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
    """the atlases go to .cache/lm as lossless png, which pack_models.mjs encodes with the half-size copies"""
    os.makedirs(f"{C}/lm", exist_ok=True)
    for k in keys:
        raw = {m: np.load(f"{C}/bake_{k}_{m}.npy") for m in light.RANGE}
        mask = np.maximum(raw["day"], raw["night"]).max(2) > 1e-7
        for mode, a in raw.items():
            b = light.encode(denoise(bleed(a, mask, 12) if k != "ground" else a), mode)
            if k == "ground": save(b, f"{OUT}/{k}_{mode}.webp", quality=94)
            else: save(b, f"{C}/lm/{k}_{mode}.png")
    if set(keys) - {"ground"}: subprocess.run(["node", f"{ROOT}/art/pack_models.mjs", "light"], check=True)

def foliage():
    g = Image.open(next(p for p in (f"{C}/src/tex/leafy_grass/{f}" for f in os.listdir(f"{C}/src/tex/leafy_grass")) if "diff" in p)).convert("RGB").resize((1024, 1024), Image.LANCZOS)
    g.save(f"{OUT}/grass.webp", quality=80, method=6)

def models():
    """room and tree, each also as a lite file for phones"""
    subprocess.run(["node", f"{ROOT}/art/pack_models.mjs", "room", "tree"], check=True)

for f in sys.argv[1:] or ("lightmaps", "foliage", "models"): globals()[f]()
