"""Shared Cycles lighting: light.setup("day"|"night") and light.camera(...)."""
import bpy, math, os
import numpy as np
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".cache"))
SUN = Vector((-0.55, 0.72, 0.43)).normalized()
RANGE = {"day": 4.0, "night": 1.5}

def encode(a, mode):
    """stored = cbrt(radiosity / RANGE). Past .6 of the range light rolls off by its brightest channel: clipping each channel turns warm lamp light grey-green"""
    R = RANGE[mode]; k = .6 * R; m = a.max(-1, keepdims=True)
    a = a * np.where(m > k, (k + (R - k) * -np.expm1(-(m - k) / (R - k))) / np.maximum(m, 1e-9), 1)
    return np.cbrt(np.clip(a / R, 0, 1))

def cycles(samples, denoise=True):
    s = bpy.context.scene; s.render.engine = "CYCLES"
    p = bpy.context.preferences.addons["cycles"].preferences; p.compute_device_type = "OPTIX"; p.refresh_devices()
    for d in p.devices: d.use = d.type == "OPTIX"
    s.cycles.device = "GPU"; s.cycles.samples = samples; s.cycles.use_denoising = denoise
    s.cycles.max_bounces = 10; s.cycles.diffuse_bounces = 8; s.cycles.sample_clamp_indirect = 8
    s.cycles.use_adaptive_sampling = False
    s.cycles.caustics_reflective = s.cycles.caustics_refractive = False

def _clear():
    for o in [o for o in bpy.data.objects if o.type == "LIGHT"]: bpy.data.objects.remove(o)

def _light(kind, loc, energy, color, size=.1, rot=None, sy=None, spread=None, angle=None):
    l = bpy.data.lights.new("L", kind); l.energy = energy; l.color = color
    if kind == "AREA":
        l.size = size
        if sy: l.shape = "RECTANGLE"; l.size_y = sy
        if spread: l.spread = spread
    elif kind == "SUN": l.angle = size
    elif kind == "SPOT": l.spot_size = angle; l.spot_blend = .8; l.shadow_soft_size = size
    else: l.shadow_soft_size = size
    o = bpy.data.objects.new("L", l); o.location = loc
    if rot is not None: o.rotation_euler = rot
    bpy.context.scene.collection.objects.link(o); return o

def setup(mode):
    s = bpy.context.scene; _clear()
    w = bpy.data.worlds.get("W") or bpy.data.worlds.new("W"); s.world = w; w.use_nodes = True
    nt = w.node_tree; nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld"); bg = nt.nodes.new("ShaderNodeBackground"); nt.links.new(bg.outputs[0], out.inputs[0])
    if mode == "day":
        tc = nt.nodes.new("ShaderNodeTexCoord"); mp = nt.nodes.new("ShaderNodeMapping"); en = nt.nodes.new("ShaderNodeTexEnvironment")
        en.image = bpy.data.images.load(os.path.join(ROOT, "src", "hdri", "kloofendal_48d_partly_cloudy_puresky.hdr"), check_existing=True)
        # map's sun azimuth (u=0.595) onto SUN's azimuth
        map_az = -(0.595 - .5) * 2 * math.pi; mp.inputs["Rotation"].default_value = (0, 0, map_az - math.atan2(SUN.y, SUN.x))
        nt.links.new(tc.outputs["Generated"], mp.inputs[0]); nt.links.new(mp.outputs[0], en.inputs[0])
        cl = nt.nodes.new("ShaderNodeVectorMath"); cl.operation = "MINIMUM"; cl.inputs[1].default_value = (4, 4, 4)
        wm = nt.nodes.new("ShaderNodeVectorMath"); wm.operation = "MULTIPLY"; wm.inputs[1].default_value = (1.06, 1.0, .93)
        nt.links.new(en.outputs[0], cl.inputs[0]); nt.links.new(cl.outputs[0], wm.inputs[0]); nt.links.new(wm.outputs[0], bg.inputs[0])
        bg.inputs[1].default_value = 1.9
        _light("SUN", (0, 0, 10), 8.5, (1, .80, .56), .009, SUN.to_track_quat("Z", "Y").to_euler())
    else:
        bg.inputs[0].default_value = (.035, .06, .13, 1); bg.inputs[1].default_value = .35
        _light("SUN", (0, 0, 10), .10, (.55, .70, 1), .02, Vector((.5, .55, .62)).normalized().to_track_quat("Z", "Y").to_euler())
        warm = (1, .62, .30); warm2 = (1, .70, .42)
        _light("POINT", (-1.62, -3.10, 1.37), 24, warm, .075)      # bedside globe
        _light("POINT", (2.75, 1.9, 2.09), 62, warm, .12)          # lounge globe
        _light("SPOT", tuple(s["desk_lamp"]), 26, warm2, .01, rot=Vector(s["desk_lamp_aim"]).to_track_quat("-Z", "Y").to_euler(), angle=s["desk_lamp_cone"])  # desk lamp: placed, aimed and coned by its bulb and shade (art/build_room.py)
        for z in (.48, .90, 1.32, 1.76, 2.20): _light("AREA", (4.17, -1.47, z - .004), 5.5, warm, .02, (0, 0, 0), sy=3.6)  # shelf strips
        _light("SPOT", (3.92, .92, 2.75), 60, warm2, .03, (0, 0, 0), angle=math.radians(34))  # sneaker spot
        for y in (-.62, .18, .98): _light("SPOT", (-4.05, y, 2.7), 22, warm2, .02, (0, math.radians(17), 0), angle=math.radians(46))  # art
        _light("AREA", (-2.9, -3.46, 1.07), 9, warm, .03, (math.radians(180), 0, 0), sy=.02).data.size = 3.0  # headboard wash
        for x in (-5.2, -1.6, 2.0, 5.6): _light("SPOT", (x, 4.6, 3.25), 60, warm, .03, (0, 0, 0), angle=math.radians(100))  # soffit
        for k in range(3): _light("AREA", (.4, 8.2 + .36 * k + .02, -.15 * k - .03), 3.2, warm, 2.6, (math.radians(-60), 0, 0), sy=.02)  # step strips
        _light("AREA", (4.17, -1.47, 2.36), 30, warm, .03, (math.radians(180), 0, 0), sy=3.5)  # cove above the shelves
        _light("AREA", (-4.1, -.2, .62), 12, warm, .03, (0, math.radians(90), 0), sy=2.2).data.use_shadow = True  # behind the cabinet
        _light("POINT", (-5.0, 12.4, .15), 60, (1, .42, .12), .22)  # fire
        _light("AREA", (4.15, 6.7, -.39), 10, (.35, .75, 1), 3.2, (math.radians(180), 0, 0), sy=1.8)  # pool glow

def camera(loc, look, lens=20):
    s = bpy.context.scene; c = bpy.data.cameras.new("C"); o = bpy.data.objects.new("C", c); s.collection.objects.link(o)
    o.location = loc; o.rotation_euler = (Vector(look) - Vector(loc)).to_track_quat("-Z", "Y").to_euler(); c.lens = lens; s.camera = o; return o
