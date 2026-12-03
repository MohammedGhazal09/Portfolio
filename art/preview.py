"""Quick Cycles stills of room.blend: preview.py day|night out_prefix"""
import bpy, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import light
bpy.ops.wm.open_mainfile(filepath=os.path.join(light.ROOT, "room.blend"))
mode, pre = sys.argv[1], sys.argv[2]
light.setup(mode); light.cycles(96)
s = bpy.context.scene
for o in s.objects:
    if o.get("g") in ("glass", "doorglass"): o.hide_render = True
me = bpy.data.meshes.new("g"); me.from_pydata([(-200, -200, -.5), (200, -200, -.5), (200, 300, -.5), (-200, 300, -.5)], [], [(0, 1, 2, 3)])
g = bpy.data.objects.new("g", me); m = bpy.data.materials.new("gm"); m.use_nodes = True
m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (.075, .12, .028, 1); me.materials.append(m); s.collection.objects.link(g)
for n in ("pend_bed", "pend_lounge"):  # globes must not block their own light
    if n in bpy.data.objects: bpy.data.objects[n].visible_shadow = False
s.render.resolution_x, s.render.resolution_y = 960, 540
s.view_settings.view_transform = "AgX"; s.view_settings.look = "AgX - Medium High Contrast"; s.view_settings.exposure = 0.3 if mode == "day" else 1.2
s.render.film_transparent = False
shots = {"a": ((1.1, -3.1, 1.65), (-.3, 3, 1.35), 18), "b": ((-1.2, .2, 1.6), (-3.4, 3.2, .9), 24), "c": ((-.4, 1.2, 1.6), (4.2, .2, 1.0), 20),
         "d": ((.6, 1.0, 1.65), (-3.4, -3, .7), 20), "e": ((-3, 15, 1.6), (.5, 3, 1.0), 24), "f": ((3.2, -1.2, 1.6), (-2, 2.2, 1.0), 20)}
for k in (sys.argv[3] if len(sys.argv) > 3 else "abcde"):
    light.camera(*shots[k]); s.render.filepath = os.path.join(light.ROOT, f"{pre}_{k}.png"); bpy.ops.render.render(write_still=True)
