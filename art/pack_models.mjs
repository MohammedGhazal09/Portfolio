// The last step for the models: textures sized by how close anyone gets to them, AVIF, meshopt.
// node art/pack_models.mjs [room tree light]
// Each texture is read once from the exported original and written once, so nothing is compressed twice.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTTextureAVIF } from "@gltf-transform/extensions";
import { compactPrimitive, dedup, listTextureInfoByMaterial, listTextureSlots, meshopt, prune, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import { statSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = new URL("..", import.meta.url);
const at = (path) => fileURLToPath(new URL(path, ROOT));
// the copy gltf-transform loads: two of them in one process break each other on Windows
const sharp = createRequire(import.meta.resolve("ndarray-pixels"))("sharp");
// what fills the screen. Walls are matte and lit by the map, so plaster bumps never need more than 1024
const LARGE = /^(herringbone|wood_planks|oak_veneer|mid_century|jacaranda.*bark|diffuseMidnight|normal$)/;
// seen from half a metre: the floor, the desk, the deck and the leather keep every grain
const HERO = /^(herringbone|wood_planks|oak_veneer|mid_century)/;
// what nobody sees from closer than a metre or two: shelves, the cabinet top, the terrace and the garden
const SMALL = /paper|book_enc|brass_|ceramic_|modern_ceiling|desk_lamp|side_table|wicker|_legs|_pillow|Camera_01|chess_set|tea_set|wooden_bowl|potted_plant_0[12]|pachira|outdoor_table|stone_fire_pit/;
// repeating surfaces: their cracks and weave are unknown to the bake. Whole models already have their shade baked in
const TILING = /^(herringbone|wood_planks|plain_rock|oak_veneer|white_plaster|rough_linen|poly_wool|curly_teddy|brown_leather)/;
const isData = (slots) => slots.some((s) => /metallicRoughness|occlusion/.test(s));

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });

const pack = async (name, lite) => {
  const doc = await io.read(at(`.cache/out/${name}.glb`));
  await doc.transform(dedup(), prune({ keepAttributes: true, keepSolidTextures: true }), weld());
  // plain materials never read their UVs; the screens, the art and the printed spines and labels get a canvas at run time
  for (const node of doc.getRoot().listNodes())
    for (const p of node.getMesh()?.listPrimitives() ?? []) {
      const m = p.getMaterial();
      if (m && !listTextureInfoByMaterial(m).length && !/^(screen|art_)/.test(node.getName()) && !/^(spines|label)/.test(m.getName())) p.setAttribute("TEXCOORD_0", null);
    }
  // the props and the door lose the triangles that move no surface by more than `error` metres, nor the light the colours carry by a level.
  // Small machines take a coarser cut; the parts people pick up are left whole
  const [error, weight] = lite ? [2e-3, 0.1] : [1e-3, 0.15];
  for (const p of doc.getRoot().listNodes().filter((n) => /^(vprops|door)$/.test(n.getName())).flatMap((n) => n.getMesh().listPrimitives())) {
    const col = p.getAttribute("COLOR_0"), idx = p.getIndices(), c = new Float32Array(col.getCount() * 4), e = [];
    for (let i = 0; i < col.getCount(); i++) c.set(col.getElement(i, e), i * 4);
    const [out] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(idx.getArray()), Float32Array.from(p.getAttribute("POSITION").getArray()), 3, c, 4, [weight, weight, weight, weight], null, 0, error, ["ErrorAbsolute"]);
    compactPrimitive(p.setIndices(idx.setArray(out)));
  }
  for (const m of doc.getRoot().listMaterials()) {
    const arm = m.getMetallicRoughnessTexture();
    if (arm && TILING.test(arm.getName()) && arm.getName().includes("_arm_")) m.setOcclusionTexture(arm);
  }
  doc.createExtension(EXTTextureAVIF).setRequired(true);
  await Promise.all(
    doc.getRoot().listTextures().map(async (t) => {
      const slots = listTextureSlots(t);
      const id = t.getName();
      const normal = slots.includes("normalTexture");
      const size = (SMALL.test(id) ? 512 : LARGE.test(id) && !isData(slots) ? 2048 : 1024) / (lite ? 2 : 1);
      const { width } = await sharp(t.getImage()).metadata();
      const image = await sharp(t.getImage())
        .resize({ width: Math.min(width, size), kernel: "lanczos3" })
        .avif({ quality: (isData(slots) ? 55 : HERO.test(id) ? 80 : normal ? (TILING.test(id) ? 66 : 72) : 64) - (lite ? 12 : 0), chromaSubsampling: "4:4:4", effort: 5 })
        .toBuffer();
      t.setImage(image).setMimeType("image/avif");
    }),
  );
  await doc.transform(prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: "high", quantizePosition: 16, quantizeTexcoord: 16, quantizeColor: 8 }));
  // the baked light travels in a second UV set and in vertex colours, which no material mentions
  const lit = (attr) => doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).filter((p) => p.getAttribute(attr)).length;
  if (!lit("COLOR_0") || (name === "room" && !lit("TEXCOORD_1"))) throw new Error(`${name}: baked light lost`);
  const out = at(`src/room/assets/${name}${lite ? "_lite" : ""}.glb`);
  await io.write(out, doc);
  console.log(out, (statSync(out).size / 1e6).toFixed(2), "MB, textures", (doc.getRoot().listTextures().reduce((n, t) => n + t.getImage().byteLength, 0) / 1e6).toFixed(2), "MB");
};
/**
 * The baked light, from pack.py's lossless atlases. Walls and ceilings (lm1) are wide smooth gradients where any lossy codec
 * leaves pink and green blotches; furniture (lm2) hides them under its own textures. Half size for small machines.
 */
const light = async (map) => {
  const src = sharp(at(`.cache/lm/${map}.png`));
  const { width } = await src.metadata();
  const out = [[at(`src/room/assets/${map}.webp`), src.clone().webp(map.startsWith("lm1") ? { nearLossless: true, quality: 60, effort: 6 } : { quality: 100, smartSubsample: true, effort: 6 })],
    [at(`src/room/assets/${map}_lite.webp`), src.clone().resize({ width: width / 2, kernel: "mitchell" }).webp({ quality: 95, smartSubsample: true, effort: 6 })]];
  for (const [path, img] of out) {
    await img.toFile(path);
    console.log(path, (statSync(path).size / 1e6).toFixed(2), "MB");
  }
};
for (const name of process.argv.length > 2 ? process.argv.slice(2) : ["room", "tree", "light"])
  if (name === "light") await Promise.all(["lm1_day", "lm1_night", "lm2_day", "lm2_night"].map(light));
  else for (const lite of [false, true]) await pack(name, lite);
