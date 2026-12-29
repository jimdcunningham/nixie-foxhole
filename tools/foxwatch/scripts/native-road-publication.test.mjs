import assert from 'node:assert/strict';
import { readFile,writeFile,mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import { foxholeManifestSchema } from '@nixiejs/foxhole-schema';
import { foxholeManifestSchema as plannerManifestSchema } from '../../../packages/extensions/foxhole/app/plugins/foxhole/nixie/manifest-schema.ts';
import { resolveFoxholeEntityStructureSockets } from '../../../extensions/foxhole-planner/src/effective-structure-sockets.ts';
import { refreshPlacement } from './partial-publication.mjs';
import { createFoxholeSceneV2AssetMetadata } from '../catalog/product-metadata.ts';
import { encodeFoxholeCatalogKeys, decodeFoxholeCatalogMetadata } from '../../../extensions/foxhole-planner/src/catalog-keys.mjs';
import { createSyntheticManifest } from './synthetic-manifest-fixture.mjs';

const source=await readFile(new URL('./publish-manifest.mjs',import.meta.url),'utf8');
const declarations=[...source.matchAll(/^(?:async )?function (\w+)\(/gm)];
function productionFunction(name) {
    const index=declarations.findIndex(match=>match[1]===name);
    assert.ok(index>=0,name);
    return source.slice(declarations[index].index,declarations[index+1].index);
}
const names=['isPlainObject','isJsonEqual','hasOwn','compactJsonValue','compactObject','compactArray',
    'compactStructureRenderLayer','getTextureSidecarPath','readRenderSidecar','applyTextureMetadata',
    'compactEnumToken','compactConnectorMeshMode','compactSplineMeshAxis','compactConnectorMeshConfig','compactSocketTag',
    'compactComponentType','compactBuildSocket',
    'compactNullableObject','isEmptyPlainObject','compactConnectorBehavior','compactSplineComponentConfig','compactConnector'];
const context=vm.createContext({readFile,readImageDimensions:()=>{throw Error('native metadata lost');}});
vm.runInContext(names.map(productionFunction).join('\n'),context);
const nativeSurface={version:1,verticalOffsetCm:5.000000074505806,groundHeightCm:0,
    body:{lengthCm:450.000017608005,positions:[0,0,1,450.000017608005,0,1,0,100,1],
        uvs:[-.0027027130126953125,.5,1.0049,.5,0,1],indices:[0,1,2]}};

test('native longitudinal material scaling retains sub-millimetre coefficient precision',()=>{
    const scale=[0,0.0022219999227672815];
    assert.deepEqual(JSON.parse(JSON.stringify(context.compactConnectorMeshConfig({splineMaterialScaling:scale}))).materialScale,scale);
});

test('native body metadata survives sidecar publication and compaction without rounding UVs',async()=>{
    const directory=await mkdtemp(join(tmpdir(),'native-road-publish-'));
    try {
        const image=join(directory,'span.texture.webp');
        await writeFile(join(directory,'span.texture.json'),JSON.stringify({mode:'topdown',width:864,height:410,nativeSurface}));
        const entry={id:'span',textureUrl:'/foxhole/assets/types/structures/facilityroad/components/span/span.texture.webp'};
        await context.applyTextureMetadata(entry,image,'width','height');
        const compact=JSON.parse(JSON.stringify(context.compactStructureRenderLayer(entry)));
        assert.deepEqual(compact.ns,nativeSurface);
        assert.equal('cap' in compact.ns,false);
        const fixture=createSyntheticManifest();
        fixture.assets=[{...fixture.assets[0],renderLayers:[compact]}];
        const parsed=foxholeManifestSchema.parse(fixture);
        assert.deepEqual(parsed.assets[0].renderLayers[0].nativeSurface,nativeSurface);
        compact.ns.body.indices=[0,1,99];
        assert.equal(foxholeManifestSchema.safeParse({...fixture,assets:[{...fixture.assets[0],renderLayers:[compact]}]}).success,false);
    } finally { await rm(directory,{recursive:true,force:true}); }
});

test('connector publication preserves the precise UV coefficient after nested compaction',()=>{
    const scale=[0,0.0022219999227672815];
    const connector=context.compactConnector({meshConfigs:[{splineMaterialScaling:scale,nativeMeshLengthCm:450.0000305175781}]});
    const published=JSON.parse(JSON.stringify(connector));
    assert.deepEqual(published.meshConfigs[0].materialScale,scale);
    assert.equal(published.meshConfigs[0].length,450,'ordinary dimensions retain compact rounding');
});

test('connector publication keeps slope degrees separate from centimetre clearances, including zero', () => {
    const surfaceLimitsCm = { MaxHeightAboveRoad: 40, MaxHeightAboveSurfaceAtEnds: 60 };
    const surfaceChecks = { bIsPartiallyBuiltOnFoundation: false, NumHeightEndSamples: 1,
        NoBuildPhysicalMaterials: [], sockets: { FrontSocket: { bDoLandscapeChecks: false, MaxSurfaceSamplePadding: 0 } } };
    const footprints = [{ componentName: 'SplineConnector', shape: 'DualBoxes', dimensionsCm: { Width: 160, DualBoxOffset: 400 } }];
    for (const maxSlopeAngleDeg of [0, 10, undefined]) {
        const connector = JSON.parse(JSON.stringify(context.compactConnector({ maxSlopeAngleDeg, surfaceLimitsCm, surfaceChecks, footprints })));
        const fixture = createSyntheticManifest([{ id: 'track', sprite: { width: 1, height: 1 }, connector }]);
        const parsed = foxholeManifestSchema.parse(fixture).assets[0].connector;
        const product = createFoxholeSceneV2AssetMetadata(fixture).assets.track.connector;
        for (const result of [parsed, product]) {
            assert.equal(result.maxSlopeAngleDeg, maxSlopeAngleDeg);
            assert.deepEqual(result.surfaceLimitsCm, surfaceLimitsCm);
            assert.deepEqual(result.surfaceChecks, surfaceChecks);
            assert.deepEqual(result.footprints, footprints);
        }
    }
});

test('spline orientation survives publication per mesh, including fixed zero pitch and absent settings', () => {
    const surfaceChecks = {
        bLinearAttachment: true, bLinearAttachmentPitch: false,
        bWorldSpaceArcTangents: true, bAltMouseWheelControlsPitch: false, bMouseWheelControlsHeight: false,
        sockets: { BackSocket: { SlopeRotationMode: 'ManualControl' }, FrontSocket: { SlopeRotationMode: 'None' } },
    };
    const orientation = {
        fixedPitchEnabled: true, fixedPitchDeg: 0, applySlopeOffset: false, linearPlacement: false,
        isEndCap: true, endCapReactsToSockets: false, reactToSurface: false, maxSnapToLandscapeOffsetCm: 0,
    };
    const connector = context.compactConnector({ surfaceChecks, meshConfigs: [
        { mode: 'Interval', orientation },
        { mode: 'Interval', orientation: { fixedPitchEnabled: false, applySlopeOffset: true, reactToSurface: true, maxSnapToLandscapeOffsetCm: 60 },
            relativeLocation: [0, 0, 250] },
        { mode: 'Interval' },
    ] });
    const tags = [0, 50, undefined].map(maxZOffsetCm => context.compactSocketTag({ mask: 2, category: 4, maxZOffsetCm }));
    const fixture = createSyntheticManifest([JSON.parse(JSON.stringify({
        id: 'span', sprite: { width: 1, height: 1 }, connector, buildSockets: [{ n: 'Front', t: tags }],
    }))]);
    const parsed = foxholeManifestSchema.parse(fixture).assets[0];
    const metadata = createFoxholeSceneV2AssetMetadata(fixture).assets.span;
    const catalog = encodeFoxholeCatalogKeys({ products: [{ id: 'span', data: metadata }] });
    const product = decodeFoxholeCatalogMetadata(JSON.parse(JSON.stringify(catalog))).products[0].data;
    for (const result of [parsed, product]) {
        assert.deepEqual(result.connector.surfaceChecks, surfaceChecks);
        assert.deepEqual(result.connector.meshConfigs[0].orientation, orientation);
        assert.equal(result.connector.meshConfigs[1].orientation.fixedPitchEnabled, false);
        assert.equal(result.connector.meshConfigs[1].orientation.maxSnapToLandscapeOffsetCm, 60);
        assert.deepEqual(result.connector.meshConfigs[1].relativeLocation, [0, 0, 250]);
        assert.equal(result.connector.meshConfigs[1].orientation.fixedPitchDeg, undefined);
        assert.equal(result.connector.meshConfigs[2].orientation, undefined);
        assert.deepEqual(result.buildSockets[0].socketTags.map(tag => tag.maxZOffsetCm), [0, 50, undefined]);
    }
});

test('socket rotation limits and preview-only sockets survive placement refresh and catalog encoding separately', () => {
    const fixture = createSyntheticManifest(['sample', 'legacy'].map(id => ({
        id, sprite: { width: 1, height: 1 }, buildSockets: [{ n: 'Original' }],
    })));
    const source = { assets: [{
        id: 'sample', footprintPolygons: [],
        buildSockets: [{ name: 'Joint', maxRotationDeg: 0, maxZRotationDeg: 12.5, slopeRotationMode: 'None',
            socketTags: [{ mask: 2, category: 4, maxZOffsetCm: 0 }] }],
        buildGhostSockets: [{ name: 'Preview', x: 100, y: -25, z: 50, rotation: 90,
            maxRotationDeg: 40, maxZRotationDeg: 0, slopeRotationMode: 'ManualControl',
            socketTags: [{ mask: 2, category: 4, maxZOffsetCm: 50 }] }],
    }] };
    const published = JSON.parse(JSON.stringify(refreshPlacement(fixture, source, new Set(['sample']), {
        socket: context.compactBuildSocket, connector: context.compactConnector, polygon: value => value,
    })));
    const metadata = createFoxholeSceneV2AssetMetadata(published).assets;
    const catalog = encodeFoxholeCatalogKeys({ products: Object.entries(metadata).map(([id, data]) => ({ id, data })) });
    const products = decodeFoxholeCatalogMetadata(JSON.parse(JSON.stringify(catalog))).products.map(product => product.data);
    for (const [asset, legacy] of [foxholeManifestSchema.parse(published).assets, plannerManifestSchema.parse(published).assets, products]) {
        assert.equal(legacy.buildGhostSockets, undefined);
        assert.equal(legacy.buildSockets[0].maxRotationDeg, undefined);
        assert.equal(legacy.buildSockets[0].maxZRotationDeg, undefined);
        assert.equal(legacy.buildSockets[0].slopeRotationMode, undefined);
        assert.deepEqual(asset.buildSockets.map(socket => socket.name), ['Joint']);
        assert.deepEqual(asset.buildGhostSockets.map(socket => socket.name), ['Preview']);
        const joint = asset.buildSockets[0], preview = asset.buildGhostSockets[0];
        assert.equal(joint.maxRotationDeg, 0);
        assert.equal(joint.maxZRotationDeg, 12.5);
        assert.equal(joint.slopeRotationMode, 'None');
        assert.equal(joint.socketTags[0].maxZOffsetCm, 0);
        assert.equal(preview.maxRotationDeg, 40);
        assert.equal(preview.maxZRotationDeg, 0);
        assert.equal(preview.slopeRotationMode, 'ManualControl');
        assert.equal(preview.socketTags[0].maxZOffsetCm, 50);
    }
    const [product] = products;
    const { x, y, z, rotation } = product.buildGhostSockets[0];
    assert.deepEqual([x, y, z, rotation], [32, -8, 16, Math.PI / 2]);
    for (const sockets of [product.overlaySockets, product.bunker.sockets]) {
        assert.deepEqual(sockets.map(socket => socket.name), ['Joint']);
        assert.equal(sockets[0].maxRotationDeg, 0);
        assert.equal(sockets[0].slopeRotationMode, 'None');
    }
    const effective = resolveFoxholeEntityStructureSockets({ components: [] }, product);
    assert.deepEqual(effective.map(socket => socket.name), ['Joint']);
});

test('landscape probes survive placement refresh, schemas and catalog separately from snap targets', () => {
    const probes = [
        { name: 'Sample A', x: 0, y: -25.25, z: 0, maxHeightAboveLandscapeCm: 0, maxDepthBelowLandscapeCm: 150 },
        { name: 'Joint', x: 750, y: 0, z: 5, maxHeightAboveLandscapeCm: 100, maxSurfaceSamplePaddingCm: -90, bDoLandscapeChecks: false },
    ];
    const raw = createSyntheticManifest([{ id: 'sample', footprintPolygons: [], landscapeProbes: probes, buildSockets: [
        { name: 'Sample A', x: 0, y: -25.25, z: 0 },
        { name: 'Joint', x: 750, y: 0, z: 5, socketTags: [{ mask: 2, category: 4 }] },
    ] }]);
    const output = createSyntheticManifest([{ id: 'sample', sprite: { width: 1, height: 1 } }]);
    const publish = () => JSON.parse(JSON.stringify(refreshPlacement(output, raw, new Set(['sample']), {
        probe: context.compactJsonValue, socket: context.compactBuildSocket, connector: context.compactConnector,
        polygon: value => value, volume: value => value,
    })));
    const published = publish();
    const metadata = createFoxholeSceneV2AssetMetadata(published).assets.sample;
    const encoded = encodeFoxholeCatalogKeys({ products: [{ id: 'sample', data: metadata }] });
    const product = decodeFoxholeCatalogMetadata(JSON.parse(JSON.stringify(encoded))).products[0].data;
    for (const data of [foxholeManifestSchema.parse(raw).assets[0], plannerManifestSchema.parse(raw).assets[0], published.assets[0], product]) {
        assert.deepEqual(JSON.parse(JSON.stringify(data.landscapeProbes)), probes);
        assert.deepEqual(data.buildSockets.map(socket => socket.name ?? socket.n), ['Joint']);
    }
    delete raw.assets[0].landscapeProbes;
    assert.equal(publish().assets[0].landscapeProbes, undefined);
});
