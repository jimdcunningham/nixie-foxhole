import { readFileSync, writeFileSync } from 'node:fs';
import { obstacleFaces } from './obstacle-faces.mjs';

// Native FKConvexElem exports clouds of vertices without triangle topology.
// Build the hull once for collision outlines and previews.
const profiles = JSON.parse(readFileSync(process.argv[2], 'utf8'));
for (const shapes of Object.values(profiles)) {
 for (const shape of shapes) {
  if (!shape.vegetation) delete shape.vegetation;
  if (shape.type === 'convex') shape.indices = obstacleFaces(shape.vertices.flat());
 }
}
const rows = Object.entries(profiles).map(([path, shapes]) =>
 '  ' + JSON.stringify(path) + ': ' + JSON.stringify(shapes));
writeFileSync(new URL('../runtime/tree-collision.json', import.meta.url), '{\n' + rows.join(',\n') + '\n}\n');
