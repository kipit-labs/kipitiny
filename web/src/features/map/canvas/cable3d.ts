import * as THREE from "three";
import { LANE } from "./build";
import { FLOOR } from "./models3d";

type Box = { x: number; y: number; w: number; h: number };

/**
 * A direct port's way in, laid on the floor like the flat map's line: from
 * under the globe, beside Traefik when it stands in the way, to the socket on
 * the app's right. The HTTP routes fly over it.
 */
export function cable(from: Box, to: Box, aside: boolean): THREE.CurvePath<THREE.Vector3> {
  const y = FLOOR + 3;
  const at = (x: number, z: number) => new THREE.Vector3(x, y, z);
  const [cx, cz] = [from.x + from.w / 2, from.y + from.h / 2];
  const x = to.x + to.w * 0.92;
  const z = to.y + to.h / 2;
  const lane = from.x + from.w + LANE;
  const around = aside && x < from.x + from.w ? [at(lane, cz), at(lane, to.y - LANE), at(x, to.y - LANE)] : [at(x, cz)];
  const pts = [new THREE.Vector3(cx, 20, cz), at(cx, cz), ...around, at(x, z), at(to.x + to.w * 0.8 + 4, z)];
  // Straight runs, their corners rounded.
  const path = new THREE.CurvePath<THREE.Vector3>();
  let prev = pts[0];
  for (let i = 1; i < pts.length; i++) {
    const [corner, next] = [pts[i], pts[i + 1]];
    if (!next) {
      path.add(new THREE.LineCurve3(prev, corner));
      break;
    }
    const r = Math.min(10, corner.distanceTo(pts[i - 1]) / 2, corner.distanceTo(next) / 2);
    const start = corner.clone().add(pts[i - 1].clone().sub(corner).setLength(r));
    const end = corner.clone().add(next.clone().sub(corner).setLength(r));
    path.add(new THREE.LineCurve3(prev, start));
    path.add(new THREE.QuadraticBezierCurve3(start, corner, end));
    prev = end;
  }
  return path;
}
