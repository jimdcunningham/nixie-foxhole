import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

// Opt in with two full generate-manifest outputs from the same PAK (before and
// after extraction changes) and its decoded package bundle, without publishing.
const { FOXWATCH_SOCKET_MANIFEST: current, FOXWATCH_SOCKET_BASELINE: baseline, FOXWATCH_SOCKET_SNAPSHOT: snapshot } = process.env;
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const reference = value => value?.ObjectPath?.split('.')[0];
const component = value => value.Name.replace(/_GEN_VARIABLE$/, '');

// Read native exports independently of FoxWatch's cached component inspections.
function structureBlueprints(root) {
    const classes = new Map(), structures = new Map();
    const directory = join(root, 'packages/War/Content/Blueprints/Structures');
    for (const file of readdirSync(directory, { recursive: true })) {
        if (!file.endsWith('.json')) continue;
        const exports = read(join(directory, file));
        const type = exports.find(row => row.Type === 'BlueprintGeneratedClass');
        if (!type) continue;
        const defaults = exports.find(row => row.Name === 'Default__' + type.Name)?.Properties;
        const blueprint = {
            parent: reference(type.SuperStruct),
            defaults,
            sockets: exports.filter(row => row.Type.includes('SocketComponent')),
            templates: exports.filter(row => row.Properties?.TemplateActor?.ObjectPath),
        };
        classes.set(type.$PackagePath.replace(/\.uasset$/, ''), blueprint);
        if (defaults?.CodeName) structures.set(defaults.CodeName, blueprint);
    }

    function sockets(blueprint, prefix = '', result = new Map()) {
        if (!blueprint) return result;
        sockets(classes.get(blueprint.parent), prefix, result);
        for (const row of blueprint.sockets) {
            const name = prefix + component(row);
            result.set(name, { ...result.get(name), ...row.Properties });
        }
        for (const row of blueprint.templates) {
            sockets(classes.get(reference(row.Properties.TemplateActor)), prefix + component(row) + ':', result);
        }
        return result;
    }

    return (codeName, upgradeCodeName) => {
        // Construction sites need not have a CodeName on their own defaults.
        const blueprint = structures.get(codeName)
            ?? classes.get(reference(structures.get(upgradeCodeName)?.defaults.BuildSiteClass));
        if (!blueprint) return;
        // An explicit null on the child clears an inherited ghost.
        let owner = blueprint;
        while (owner && !Object.hasOwn(owner.defaults ?? {}, 'BuildGhostClass')) owner = classes.get(owner.parent);
        const ghost = sockets(classes.get(reference(owner?.defaults.BuildGhostClass)));
        const templates = new Map();
        for (let scope = blueprint; scope; scope = classes.get(scope.parent)) {
            for (const row of scope.templates) {
                if (!templates.has(component(row))) templates.set(component(row), row);
            }
        }
        for (const row of templates.values()) {
            if (row.Properties.OnlyIncludeOn?.ObjectName === "Class'BuildGhost'") {
                sockets(classes.get(reference(row.Properties.TemplateActor)), component(row) + ':', ghost);
            }
        }
        return { live: sockets(blueprint), ghost };
    };
}

function liveGeometry(asset) {
    const sockets = rows => rows.map(({ maxRotationDeg, maxZRotationDeg, slopeRotationMode, ...socket }) => socket);
    const variants = entries => Object.fromEntries(Object.entries(entries ?? {})
        .filter(([, variant]) => variant.buildSockets?.length)
        .map(([id, variant]) => [id, sockets(variant.buildSockets)]));
    return {
        sockets: sockets(asset.buildSockets),
        modifications: variants(asset.modifications),
        slots: (asset.modificationSlots ?? []).map(slot => variants(slot.variants)),
    };
}

test('generated socket rotations and build ghosts match decoded structure exports without changing live sockets', {
    skip: !current && 'set FOXWATCH_SOCKET_MANIFEST, FOXWATCH_SOCKET_BASELINE and FOXWATCH_SOCKET_SNAPSHOT',
}, t => {
    assert.ok(baseline && snapshot, 'need the prior manifest and the decoded package bundle for this PAK');
    const previous = new Map(read(baseline).assets.map(asset => [asset.id, asset]));
    const assets = read(current).assets;
    assert.deepEqual(new Set(assets.map(asset => asset.id)), new Set(previous.keys()));
    const native = structureBlueprints(snapshot);
    const modes = new Set();
    let rotations = 0, ghosts = 0;
    for (const asset of assets) {
        // Includes the four pre-existing landscape checks on the T1 trench connector.
        assert.deepEqual(liveGeometry(asset), liveGeometry(previous.get(asset.id)), asset.id + ' live socket geometry and tags');
        const expected = native(asset.codeName);
        if (!expected) continue;
        const preview = asset.buildGhostSockets ?? [];
        assert.deepEqual(preview.map(socket => socket.name).sort(), [...expected.ghost.keys()].sort(), asset.id + ' ghost sockets');
        ghosts += preview.length;
        for (const [sockets, source] of [[asset.buildSockets, expected.live], [preview, expected.ghost]]) {
            for (const [name, props] of source) {
                const label = asset.id + '/' + name;
                const socket = sockets.find(row => row.name === name);
                if (props.MaxRotation != null || props.MaxZRotation != null || props.SlopeRotationMode != null) {
                    assert.ok(socket, label);
                    rotations++;
                }
                if (!socket) continue;
                const mode = props.SlopeRotationMode?.split('::').at(-1);
                if (mode) modes.add(mode);
                assert.equal(socket.slopeRotationMode, mode, label + ' mode');
                assert.equal(socket.maxRotationDeg, props.MaxRotation, label + ' max rotation');
                assert.equal(socket.maxZRotationDeg, props.MaxZRotation, label + ' max Z rotation');
                if (source === expected.ghost && props.SocketTags) {
                    assert.deepEqual(socket.socketTags.map(tag => tag.maxZOffsetCm), props.SocketTags.map(tag => tag.MaxZOffset), label + ' offsets');
                }
            }
        }
    }
    for (const mode of ['None', 'LocalSampling', 'ManualControl', 'OpposingSocketsSurfaceSamples']) {
        assert.ok(modes.has(mode), 'missing native mode coverage for ' + mode);
    }
    assert.ok(ghosts > 0, 'missing ghost coverage');
    t.diagnostic(`${assets.length} assets, ${rotations} sockets with native rotation fields, ${ghosts} ghost sockets`);
});

test('rigid landscape probes match decoded socket and template properties, including opt-outs', {
    skip: !current && 'set FOXWATCH_SOCKET_MANIFEST and FOXWATCH_SOCKET_SNAPSHOT',
}, t => {
    const native = structureBlueprints(snapshot);
    const fields = {
        maxHeightAboveLandscapeCm: 'MaxHeightAboveLandscape',
        maxDepthBelowLandscapeCm: 'MaxDepthBelowLandscape',
        maxSurfaceSamplePaddingCm: 'MaxSurfaceSamplePadding',
        bDoLandscapeChecks: 'bDoLandscapeChecks',
    };
    let total = 0, disabled = 0, untagged = 0;
    const assets = read(current).assets;
    for (const asset of assets) {
        const expected = asset.connector || asset.bIsBuiltOnLandscape === false ? []
            : [...(native(asset.codeName, asset.upgradeStructureCodeName)?.live ?? [])].filter(([name, props]) => {
                // Unused foundation sockets on some bunker templates are explicitly
                // disabled and have no live pose. Require every enabled native limit.
                if (props.bDoLandscapeChecks === false && !asset.buildSockets.some(s => s.name === name)) return false;
                return Object.values(fields).some(key => props[key] != null);
            });
        const probes = asset.landscapeProbes ?? [];
        assert.deepEqual(probes.map(p => p.name).sort(), expected.map(([name]) => name).sort(), asset.id);
        for (const [name, props] of expected) {
            const probe = probes.find(p => p.name === name);
            const label = asset.id + '/' + name;
            const socket = asset.buildSockets.find(s => s.name === name);
            assert.deepEqual([probe.x, probe.y, probe.z], [socket.x, socket.y, socket.z], label);
            for (const [field, key] of Object.entries(fields)) assert.equal(probe[field], props[key], label + ' ' + key);
            total++;
            if (props.bDoLandscapeChecks === false) disabled++;
            if (!props.SocketTags?.length) untagged++;
        }
    }
    assert.ok(total > disabled && disabled > 0 && untagged > 0);
    t.diagnostic(`${assets.length} assets, ${total} probes, ${disabled} disabled, ${untagged} untagged`);
});
