import { Vector3 } from 'three';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';
import { writeFileSync } from 'node:fs';

// The game supplies convex vertex clouds without topology. Resolve supporting
// planes once during export, never by running QuickHull for each placed rock.
export function obstacleFaces(vertices) {
 const points = [];
 for (let i=0; i<vertices.length; i+=3) points.push(new Vector3(...vertices.slice(i,i+3)));
 const faces = new ConvexHull().setFromPoints(points).faces;
 if (!faces.length) throw Error('Invalid convex obstacle');
 const indices = [];
 for (const face of faces) {
  let edge = face.edge;
  do {
   indices.push(points.indexOf(edge.head().point));
   edge = edge.next;
  } while (edge !== face.edge);
 }
 return indices;
}

export function writeObstacleFaces(profiles) {
 const rows = Object.entries(profiles).map(([name,bodies]) =>
  '  '+JSON.stringify(name)+': '+JSON.stringify(bodies.map(obstacleFaces)));
 writeFileSync(new URL('../runtime/obstacle-faces.json',import.meta.url), '{\n'+rows.join(',\n')+'\n}\n');
}
