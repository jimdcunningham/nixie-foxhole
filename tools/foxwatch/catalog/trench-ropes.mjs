// node tools/foxwatch/catalog/trench-ropes.mjs
// Compatibility data for catalogs published before the dig-site rope profile.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { trenchRopeProfile } from '../scripts/spatial-connector-profiles.mjs';

const root = new URL('../../../packages/extensions/foxhole/public/foxhole/assets/', import.meta.url);
const bundle = JSON.parse(readFileSync(new URL('models/manifest.v1.json', root), 'utf8'));
const model = bundle.assets.trenchconnectorbuildsite;
const bytes = readFileSync(new URL(model.path, root));
if (createHash('sha256').update(bytes).digest('hex') !== model.sha256) throw Error('Stale dig-site mesh');
const document = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
const { leftRope, rightRope } = model.pathProfile.parts;
const ropes = [leftRope, rightRope].map(part => trenchRopeProfile(document, part.meshIndex));
writeFileSync(new URL('../../../extensions/foxhole-planner/src/trench-ropes.json', import.meta.url),
    JSON.stringify(ropes, null, 2) + '\n');
