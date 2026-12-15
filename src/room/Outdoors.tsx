import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import { Box3, Frustum, type Group, Matrix4, Vector3 } from "three";
import { Meadow } from "./Meadow";
import type { Quality } from "./quality";
import { Sky } from "./Sky";
import { warming } from "./world";

const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => new Box3(new Vector3(x0, y0, z0), new Vector3(x1, y1, z1));
/** The glass walls. They reach as far below the floor as above it: that is where the floor shows them. */
const WALLS = [box(-4.6, 4.6, -3.5, 3.5, -3.7, -3.3), box(-4.7, -4.3, -3.5, 3.5, -3.7, -1.2), box(4.3, 4.7, -3.5, 3.5, -3.7, -1.2)];
/** The slot in the roof, and its reflection. Only the sky shows through it. */
const ROOF = [box(-4.6, 4.6, 2.2, 4, 2.6, 3.7), box(-4.6, 4.6, -4, -2.2, 2.6, 3.7)];

const frustum = new Frustum();
const view = new Matrix4();

/** Two million blades of grass and the whole sky: left out while someone indoors looks at a wall. */
export const Outdoors = ({ q }: { q: Quality }) => {
  const sky = useRef<Group>(null);
  const meadow = useRef<Group>(null);
  // after the visitor has moved, before anything is drawn
  useFrame(({ camera }) => {
    frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const seen = (b: Box3) => frustum.intersectsBox(b);
    const { x, z } = camera.position;
    meadow.current!.visible = warming() || z < -3.3 || Math.abs(x) > 4.3 || WALLS.some(seen);
    sky.current!.visible = meadow.current!.visible || ROOF.some(seen);
  }, -1);
  return (
    <>
      <group ref={sky}>
        <Sky q={q} />
      </group>
      <group ref={meadow}>
        <Meadow q={q} />
      </group>
    </>
  );
};
