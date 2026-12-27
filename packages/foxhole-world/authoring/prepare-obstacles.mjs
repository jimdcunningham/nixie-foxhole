// Generate after export-world. Input is the compact output root, then the
// Importer.dll and the installed War/Content/Paks directory.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { worldModelLayer } from './world-model-layers.mjs';
import { writeObstacleFaces } from './obstacle-faces.mjs';

const [root, importer, pak] = process.argv.slice(2);
const read = file => JSON.parse(readFileSync(join(root, file)));
const unpack = entry => JSON.parse(brotliDecompressSync(readFileSync(join(root, entry.path))));
const structural = /^(?:(?:CoverFull|CoverHalf|Damaged|Pillar(?:Full|Half)?)StoneWall|(?:Castle|Fortress|Dam|Base|Canal|Bulwark|Industrial|SouthernGarrison|Concrete|Wooden)Wall|CastlePillar|FortressPillar|SouthRocks|Watertower|FactoryBasicFacility|FishermansHut|GarrisonStationBase|Village[CW])/i;
const paths = new Set();
for (const region of Object.values(read('index.json').regions)) {
    const world = unpack(unpack(region.manifest).resources[region.id + '/world.json'].resource);
    for (const p of world.prototypes) {
        if (!p.path || p.catalogBinding) continue;
        const path = p.path.split('.')[0], name = path.split('/').at(-1);
        if (/roof|awning|lantern|stair|door|window|shutter|ivy|underwater|tent|gate|platform/i.test(name)) continue;
        if (structural.test(name) || ['rocks','building'].includes(worldModelLayer({ path, name, category: 'structures' }))) paths.add(path);
    }
}

// Unreal rotators are degrees in a left-handed frame. Keep each convex body
// separate and retain height so tilted rocks and buried hulls can be tested.
function corners({ Center: c, Rotation: r, X, Y, Z }) {
    const rad = Math.PI / 180;
    const [p, y, b] = [r.Pitch, r.Yaw, r.Roll].map(a => a * rad);
    const [sp, sy, sb] = [p, y, b].map(Math.sin), [cp, cy, cb] = [p, y, b].map(Math.cos);
    return Array.from({length:8}, (_, i) => {
        const x = (i & 1 ? X : -X)/2, v = (i & 2 ? Y : -Y)/2, z = (i & 4 ? Z : -Z)/2;
        const a = v*cb + z*sb, h = z*cb - v*sb, d = x*cp - h*sp;
        return { X:c.X + cy*d - sy*a, Y:c.Y + sy*d + cy*a, Z:c.Z + x*sp + h*cp };
    });
}
function convex({VertexData, Transform}) {
    if (!Transform) return VertexData;
    const { Rotation: { X:x, Y:y, Z:z, W:w }, Translation:t, Scale3D:s } = Transform;
    return VertexData.map(v => {
        const a=v.X*s.X, b=v.Y*s.Y, c=v.Z*s.Z;
        const i=2*(y*c-z*b), j=2*(z*a-x*c), k=2*(x*b-y*a);
        return {X:t.X+a+w*i+y*k-z*j, Y:t.Y+b+w*j+z*i-x*k, Z:t.Z+c+w*k+x*j-y*i};
    });
}
const dir = mkdtempSync(join(tmpdir(), 'foxwatch-collision-'));
try {
    const list = join(dir,'paths.txt'), raw = join(dir,'bodies.json');
    writeFileSync(list,[...paths].sort().join('\n'));
    execFileSync('dotnet', [importer, pak, 'map-collision', list, raw], {stdio:'inherit'});
    const result = {};
    for (const [path, bodies] of Object.entries(JSON.parse(readFileSync(raw)))) {
        const hulls = bodies.flatMap(body => [
            ...(body.BoxElems ?? []).map(corners), ...(body.ConvexElems ?? []).map(convex),
        ]).filter(points => points?.length >= 3).map(points => points.flatMap(({X,Y,Z}) =>
            [X,Y,Z].map(n => { if (!Number.isFinite(n)) throw Error(path); return Math.round(n); })));
        if (hulls.length) result[path] = hulls;
    }
    const entries = Object.entries(result);
    if (!entries.length) throw Error('No collision geometry found');
    writeObstacleFaces(result);
    writeFileSync(new URL('../runtime/obstacle-collision.json', import.meta.url),
        '{\n' + entries.map(([key, value]) => '  '+JSON.stringify(key)+': '+JSON.stringify(value)).join(',\n') + '\n}\n');
    console.log(entries.length, 'profiles for', paths.size, 'candidate meshes');
} finally { rmSync(dir,{recursive:true,force:true}); }
