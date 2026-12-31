import test from 'node:test';
import assert from 'node:assert/strict';
import { trenchSectionFitSupported } from '../src/scene-v2-spatial-trench.ts';
import { parseNixieSpatialPlanV1 } from '@nixiejs/extension-sdk/scene-v2';
import { readFoxholeGeneratedModel } from './generated-models.ts';
import { readModelArtifact } from '../build/model-artifact-bounds.ts';
import assets from '../src/scene-v2-assets-node.ts';
import { renderSpatialTrench, renderSpatialTrenchDigSite } from '../src/scene-v2-spatial-trench.ts';
import { structuralModelClips, triangulateStructureRegion } from '../src/scene-v2-structural-clips.ts';
import { sceneV2TrenchLayers } from '../src/scene-v2-trench-pieces.ts';
import { trenchWallPieces, trenchRoofPolygon } from '../src/trench-connector-pieces.ts';
import geometry from '../src/trench-geometry.json' with { type: 'json' };
const entity = { entityId: 'trench', revision: 1, components: [] };
const data = (id: string) => ({ foxholeKey: id, startX: 10, startY: 20, startRotation: -.5, endX: 210, endY: 50, endRotation: .5, startZ: 5, endZ: 25, minLength: 80, maxLength: 256, minRadius: 0, maxRadius: 0, maxBuffer: 0, curveT: 1, blueprint: false });
test('angled concrete roof clips retain full panel width and ordered sides', () => {
    for (const length of [80, 256]) for (const a of [-Math.PI/4,0,Math.PI/4]) for (const b of [-Math.PI/4,0,Math.PI/4]) {
        const corners = trenchRoofPolygon({x:0,y:0,rotation:a},{x:length,y:0,rotation:b});
        assert.ok(corners.every(p => Math.abs(p.y) === geometry.roofBay.halfWidth));
        assert.ok(corners[0]!.x < corners[1]!.x && corners[3]!.x < corners[2]!.x);
    }
});
test('the floor slab is centered at maximum length on level and graded connectors', () => {
    for (const [id, asset] of Object.entries(assets)) {
        const parts = asset.model?.pathProfile?.parts;
        if (!parts?.floor || !parts.wallleft) continue;
        const { document } = readModelArtifact(readFoxholeGeneratedModel(id));
        const bounds = document.meshes[parts.floor.meshIndex].primitives.map((p: any) => document.accessors[p.attributes.POSITION]);
        const span = 32 * (Math.max(...bounds.map((b: any) => b.max[0])) - Math.min(...bounds.map((b: any) => b.min[0])));
        for (const endZ of [5, 25]) {
            const input = { ...data(id), startRotation: 0, endRotation: 0, endX: 266, endY: 20, endZ };
            const floor = renderSpatialTrench(entity, input, asset)!.nodes.find(n => n.id === 'trench-floor');
            assert.ok(floor?.kind === 'model-path' && floor.deformationAnchors);
            assert.ok(Math.abs(floor.deformationAnchors[0] + floor.deformationAnchors[1] - span) < 1e-5, id);
            assert.ok(floor.deformationAnchors[1] < span);
        }
    }
});
test('wall boards overlap at internal joints and stop at both sockets', () => {
    for (const id of ['trenchconnectort1','trenchconnectort2','trenchconnectort3']) {
        const layers = sceneV2TrenchLayers(assets[id]!);
        for (const length of [80, 160, 256]) {
            const pieces = trenchWallPieces(layers, {x:0,y:0,rotation:0}, {x:length,y:0,rotation:0});
            for (const side of [-1,1]) {
                const spans = pieces.filter(p => p.id.startsWith('wall:' + side + ':')).map(p => {
                    const xs = p.positions.filter((_,i) => i % 2 === 0);
                    return [Math.min(...xs),Math.max(...xs)] as const;
                }).sort((a,b) => a[0]-b[0]);
                assert.equal(spans.length, Math.ceil(length / 96), id);
                assert.ok(Math.abs(spans[0]![0]) < 1e-5 && Math.abs(spans.at(-1)![1]-length) < 1e-5);
                for (let i=1;i<spans.length;i++) assert.ok(spans[i]![0] < spans[i-1]![1], id);
            }
        }
    }
});
test('connector side berms run along both walls independently of the end caps', () => {
    for (const id of ['trenchconnectort1', 'trenchconnectort2', 'trenchconnectort3']) {
        const asset = assets[id]!, parts = asset.model!.pathProfile!.parts;
        const strip = parts['piece-trencht1shortdirtspline01'] ?? parts['piece-trencht3shortspline01']!;
        for (const length of [80, 256]) {
            const input = {...data(id), startRotation:0, endRotation:0, endX:10+length, endY:20,
                startAttachmentNodeId:'a',endAttachmentNodeId:'b'};
            const strips = (settings: Record<string,boolean>) => renderSpatialTrench(entity,input,asset,settings)!.nodes
                .flatMap(node=>node.kind==='model-path' && node.meshIndex===strip.meshIndex ? [node] : []);
            const sides = strips({});
            assert.equal(sides.length,2,id);
            assert.equal(strips({'foxhole.structure.hideDirt':true}).length,0);
            assert.equal(strips({'foxhole.structure.hideWalls':true}).length,2);
            for(const side of sides) {
                assert.equal(side.instances?.length,length===80?1:2);
                if(length===256) assert.ok(Math.abs(Math.abs(side.instances![1]!.distance-side.instances![0]!.distance)
                    -Math.hypot(length,20)/2)<1e-5);
            }
        }
    }
});
test('all trench tiers preserve rotated native pieces, connected end geometry and selected modifications', () => {
    for (const id of ['trenchconnectort1', 'trenchconnectort2', 'trenchconnectort3'])
        for (const length of [80, 160, 256])
            for (const mask of [0, 1, 2, 3]) {
                const asset = assets[id]!, input = { ...data(id), endX: 10 + length, endY: 20, startAttachmentNodeId: mask & 1 ? 'a' : undefined, endAttachmentNodeId: mask & 2 ? 'b' : undefined };
                const before = structuredClone(input), plan = renderSpatialTrench(entity, input, asset)!;
                parseNixieSpatialPlanV1(plan);
                assert.ok(plan.nodes.length <= 64);
                assert.deepEqual(input, before);
                const floor = plan.nodes.find(n => n.id === 'trench-floor');
                assert.ok(floor?.kind === 'model-path' && floor.clipPolygons?.[0]!.length! >= 8);
                const mods = Object.entries(asset.modifications).flatMap(([slotId, slot]) => Object.entries(slot.variants).filter(([, variant]) => !variant.isUpgrade).map(([variantId]) => ({ slotId, variantId })));
                for (const selection of mods) {
                    const modified = { ...entity, components: [{ ownerId: 'nixie.foxhole-planner', componentId: 'modification', version: 1, definitionAvailable: true, data: { selections: [selection] } }] };
                    const changed = renderSpatialTrench(modified, input, asset)!;
                    parseNixieSpatialPlanV1(changed);
                    assert.ok(changed.nodes.length > plan.nodes.length, selection.variantId);
                    if (selection.variantId === 'trenchroof') {
                        const parts = asset.model!.pathProfile!.parts;
                        const panel = changed.nodes.find(n => n.kind === 'model-path' && n.meshIndex === (parts.roofBay ?? parts['piece-trencht3roof01']!).meshIndex);
                        assert.ok(panel?.kind === 'model-path' && !panel.instances && panel.clipPolygons?.length === 1);
                        const upgraded = structuredClone(asset);
                        upgraded.model!.pathProfile!.parts.roofBay = {meshIndex:999,origin:[0,0,0]};
                        const next = renderSpatialTrench(modified,input,upgraded)!;
                        parseNixieSpatialPlanV1(next);
                        const bay = next.nodes.find(n => n.kind === 'model-path' && n.meshIndex === 999);
                        assert.ok(bay?.kind === 'model-path' && bay.deformationAnchors);
                        assert.equal('sectionAngles' in bay, trenchSectionFitSupported);
                        for (const node of next.nodes) {
                            if (node.kind !== 'model-path') continue;
                            const rib = Object.entries(parts).some(([key,part]) =>
                                key.startsWith('piece-trencht3rooftrim') && node.meshIndex === part.meshIndex);
                            assert.equal('sectionAngles' in node, trenchSectionFitSupported && (node === bay || rib));
                            if (trenchSectionFitSupported && rib) assert.deepEqual(Reflect.get(node,'sectionAngles'),[-.5,.5]);
                        }
                        const center = (bay.deformationAnchors[0]+bay.deformationAnchors[1])/2;
                        assert.ok(Math.abs(center/40-Math.round(center/40)) < 1e-6);
                        for (const [key, cm] of [['piece-trencht3roofend',8],['piece-trencht3rooftrim01',6],['piece-trencht3rooftrim01top',6]] as const) {
                            const trim = changed.nodes.find(n => n.kind === 'model-path' && n.meshIndex === parts[key]!.meshIndex);
                            if (key === 'piece-trencht3roofend') {
                                const caps = trim?.kind === 'model-path' ? trim.instances ?? [] : [];
                                assert.equal(caps.length, 2 - Number(Boolean(mask & 1)) - Number(Boolean(mask & 2)));
                                if (!caps.length) continue;
                            }
                            assert.ok(trim?.kind === 'model-path' && trim.instances?.every(i => i.offset?.[2] === cm * .32), key);
                        }
                        assert.ok(!changed.nodes.some(n => n.kind === 'model-path' && n.meshIndex === parts['piece-trencht3roofsurface']!.meshIndex));
                        const hidden = renderSpatialTrench(modified, input, asset, { 'foxhole.structure.hideRoofs': true });
                        assert.deepEqual(hidden, plan);
                    }
                }
            }
});
test('connector wire, posts and sandbag bodies follow the facing of straight trench side defenses', () => {
    for (const [id, asset] of Object.entries(assets)) {
        const parts = asset.model?.pathProfile?.parts;
        if (!parts?.wallleft || !parts.floor) continue;
        for (const [slotId, slot] of Object.entries(asset.modifications)) {
            for (const variantId of ['barbedwire', 'sandbags']) {
                if (!slot.variants[variantId]) continue;
                const modified = { ...entity, components: [{ ownerId: 'nixie.foxhole-planner', componentId: 'modification',
                    version: 1, definitionAvailable: true, data: { selections: [{slotId, variantId}] } }] };
                const input = { ...data(id), startRotation: 0, endRotation: 0, endY: 20 };
                const plan = renderSpatialTrench(modified, input, asset)!;
                const meshes = new Set(Object.entries(parts).filter(([key]) => key.includes(variantId) && !key.endsWith('end'))
                    .map(([,part]) => part.meshIndex));
                let count = 0;
                for (const node of plan.nodes) {
                    if (node.kind !== 'model-path' || !meshes.has(node.meshIndex)) continue;
                    for (const instance of node.instances ?? []) {
                        count++;
                        assert.ok(Math.cos(instance.rotation ?? 0) * Math.sign(slot.y) > .999);
                        assert.equal(Math.sign(instance.offset![1]), Math.sign(slot.y));
                    }
                }
                assert.ok(count, id + slotId + variantId);
            }
        }
    }
});
test('intersection floors and emplacement approaches publish convex clip unions for every connection mask', () => {
    for (const id of ['trenchintt1', 'trenchintt2', 'trenchintt3', 'trenchempt1', 'trenchempt2', 'trenchempt3'])
        for (let mask = 0; mask < 16; mask++) {
            const occupied = new Set(['back', 'front', 'left', 'right'].filter((_, i) => mask & (1 << i))), clips = structuralModelClips(assets[id]!, occupied);
            assert.ok(clips.some(clip => clip.nodeNames.includes('structure-layer-floor')), id);
            parseNixieSpatialPlanV1({ contractVersion: 1, supplementModel: true, nodes: [], modelClips: clips });
        }
    const region = [{ x: -3, y: -1 }, { x: -1, y: -1 }, { x: -1, y: -3 }, { x: 1, y: -3 }, { x: 1, y: -1 }, { x: 3, y: -1 }, { x: 3, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 3 }, { x: -1, y: 3 }, { x: -1, y: 1 }, { x: -3, y: 1 }];
    const area = triangulateStructureRegion(region).reduce((sum, [a, b, c]) => sum + Math.abs((b!.x - a!.x) * (c!.y - a!.y) - (b!.y - a!.y) * (c!.x - a!.x)) / 2, 0);
    assert.equal(area, 20);
});

test('native side strips never render again as rigid endpoint spans', () => {
    for (const id of ['trenchconnectort1','trenchconnectort2','trenchconnectort3']) {
        const asset=assets[id]!, plan=renderSpatialTrench(entity,data(id),asset)!;
        const baked=['wallleft','wallright','dirtsplineleft','dirtsplineright','visualsplineleft','visualsplineright','floorsplineconnector'];
        const indices=baked.flatMap(role=>asset.model!.pathProfile!.parts[role]?.meshIndices??[asset.model!.pathProfile!.parts[role]?.meshIndex]).filter(i=>i!==undefined);
        assert.ok(!plan.nodes.some(n=>n.kind==='model-path'&&indices.includes(n.meshIndex)),id);
        for(const role of ['wallback','wallfront']) {
            const part=asset.model!.pathProfile!.parts[role]!;
            assert.ok(plan.nodes.some(n=>n.kind==='model-path'&&n.meshIndex===part.meshIndex),id+': '+role);
        }
    }
});


test('attached trench ends hide dirt caps while preserving concrete seams and free ends', () => {
    for (const tier of [1, 2, 3]) {
        const id = 'trenchconnectort' + tier;
        const asset = assets[id]!;
        const profile = asset.model!.pathProfile!;
        for (const attachedEnd of ['back', 'front']) {
            const input = { ...data(id), ...(attachedEnd === 'back'
                ? { startAttachmentNodeId: 'neighbor' } : { endAttachmentNodeId: 'neighbor' }) };
            const plan = renderSpatialTrench(entity, input, asset)!;
            for (const end of ['back', 'front']) {
                const part = profile.parts['dirtcorner' + end + 'left']!;
                const indices = part.meshIndices ?? [part.meshIndex];
                const visible = plan.nodes.some(node => node.kind === 'model-path' && indices.includes(node.meshIndex));
                assert.equal(visible, tier === 3 || attachedEnd !== end, id + ' ' + end);
            }
        }
    }
});

test('tier two decking stays anchored at midspan and fills both angled ends', () => {
    const layers = sceneV2TrenchLayers(assets.trenchconnectort2!);
    for (const length of [80, 127, 128, 129, 175, 176, 177, 256, 270.5]) {
        const pieces = trenchWallPieces(layers, { x: 0, y: 0, rotation: .6 }, { x: length, y: 0, rotation: -.6 }, true, true)
            .filter(p => p.id.startsWith('floorcover'));
        const middle = pieces.find(p => p.id === 'floorcover:0')!;
        const frame = layers.find(f => f.id === middle.textureUrl)!;
        const pivot = middle.positions[0]! - (frame.offsetX ?? 0) / 2 - (middle.uvs[0]! - frame.anchorX!) * frame.width! / 2;
        assert.ok(Math.abs(pivot - length / 2) < 1e-6, String(length));
        const xs = pieces.flatMap(p => p.positions.filter((_, i) => i % 2 === 0));
        assert.ok(Math.min(...xs) < 0 && Math.max(...xs) > length);
    }
});

test('dig-site posts stay upright and both swept ropes meet the rotated ties across grades', () => {
    const asset = assets.trenchconnectorbuildsite!, model = asset.model!;
    const { document } = readModelArtifact(readFoxholeGeneratedModel('trenchconnectorbuildsite'));
    for (const length of [80, 160, 256, 425]) for (const rise of [-38, 0, 38]) {
        const input = { ...data('trenchconnectorbuildsite'), startX: 0, startY: 0, startZ: 5, endX: length, endY: 0,
            endZ: 5 + rise, startRotation: rise ? -0.2 : 0, endRotation: rise ? 0.35 : 0 };
        const plan = renderSpatialTrenchDigSite(input, asset)!;
        parseNixieSpatialPlanV1(plan);
        const [start, end, ...ropes] = plan.nodes;
        assert.ok(start?.kind === 'model-path' && start.sourceOrigin?.[0] === -57.6);
        assert.ok(end?.kind === 'model-path' && end.sourceOrigin?.[0] === 57.6);
        assert.equal(start.instanceAlignment, 'upright');
        assert.equal(end.instanceAlignment, 'upright');
        assert.equal(start.instances?.[0]?.distance, 0);
        assert.ok(Math.abs(start.instances![0]!.rotation! - input.startRotation) < 1e-8);
        assert.equal(end.instances?.[0]?.distance, Math.hypot(length, rise));
        assert.ok(Math.abs(end.instances![0]!.rotation! - input.endRotation) < 1e-8);
        assert.equal(ropes.length, 2);
        for (const rope of ropes) {
            assert.ok(rope.kind === 'model-path' && !rope.instances);
            const primitive = document.meshes[rope.meshIndex].primitives[0];
            const { min, max } = document.accessors[primitive.attributes.POSITION];
            const height = (min[1] + max[1]) * 16 + model.offsetZ;
            const side = (min[2] + max[2]) * 16 + model.offsetY;
            const [x, y, z, u, v, w] = rope.points as [number, number, number, number, number, number];
            const heading = Math.atan2(v - y, u - x), pitch = Math.atan2(w - z, Math.hypot(u - x, v - y));
            // Project the exported rope centre back into Planner space, independently
            // of the path offset. Allow for the packed mesh's sub-millimetre rounding.
            for (const first of [true, false]) {
                const yaw = first ? input.startRotation : input.endRotation;
                const inset = (first ? min[0] : max[0]) * 32 + model.offsetX
                    - (first ? start : end).sourceOrigin![0];
                const tieX = (first ? 0 : length) + inset * Math.cos(yaw) - side * Math.sin(yaw);
                const tieY = inset * Math.sin(yaw) + side * Math.cos(yaw);
                const along = height * Math.sin(pitch);
                assert.ok(Math.abs((first ? x : u) - side * Math.sin(heading) - along * Math.cos(heading) - tieX) < 0.04);
                assert.ok(Math.abs((first ? y : v) + side * Math.cos(heading) - along * Math.sin(heading) - tieY) < 0.04);
                assert.ok(Math.abs((first ? z : w) + height * Math.cos(pitch) - (first ? input.startZ : input.endZ) - height) < 0.04);
            }
        }
    }
});

test('near-vertical dig-site previews use the catalog rope dimensions and retain both sides', () => {
    const asset = structuredClone(assets.trenchconnectorbuildsite!);
    const model = asset.model!;
    for (const role of ['leftRope', 'rightRope']) {
        model.pathProfile!.parts[role]!.rope = { height: 20 - model.offsetZ, halfLength: 50 };
    }
    const plan = renderSpatialTrenchDigSite({ ...data('trenchconnectorbuildsite'), startX: 0, startY: 0,
        endX: 80, endY: 0, startRotation: 0, endRotation: 0, startZ: 0, endZ: 220 }, asset)!;
    const pitch = Math.atan2(220, 80 - 2 * 7.6);
    for (const [i, side] of [-64, 64].entries()) {
        const rope = plan.nodes[i + 2]!;
        assert.ok(Math.abs(rope.points[0]! - side * Math.sin(pitch) - 7.6) < 1e-5);
        assert.ok(Math.abs(rope.points[1]! - side - 20) < 1e-5);
        assert.ok(Math.abs(rope.points[2]! + side * Math.cos(pitch) - 20) < 1e-5);
    }
});
