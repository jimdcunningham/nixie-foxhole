import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

/** Public authoring sources for generator tests/types; never copied into dist. */
export async function prepareAuthoringConsumer({extensionSource, fixtureRoot}) {
    const generators = path.resolve(extensionSource, '../../tools/foxwatch/catalog');
    const destination = path.join(fixtureRoot, 'build/.nixie-authoring');
    await fs.mkdir(destination, {recursive: true});
    for (const name of ['product-metadata.ts','map-metadata.ts','model-layer-nodes.ts','browser-atlas-images.ts','contact-shadows.ts']) {
        const code = (await fs.readFile(path.join(generators, name), 'utf8')).replaceAll('../../../extensions/foxhole-planner/src/', '../../src/')
            .replaceAll('../../../packages/extensions/foxhole/app/plugins/foxhole/nixie/map/icon-preview.ts', './map-icon-preview.ts');
        await fs.writeFile(path.join(destination, name), code);
    }
    await fs.copyFile(path.resolve(extensionSource, '../../packages/extensions/foxhole/app/plugins/foxhole/nixie/map/icon-preview.ts'), path.join(destination, 'map-icon-preview.ts'));
    // Ship only the order inputs needed by the standalone build fixture.
    const overrides = path.resolve(generators, '../asset-overrides');
    const target = path.join(destination, 'asset-overrides');
    await fs.mkdir(target, {recursive: true});
    await fs.copyFile(path.join(overrides, 'categories.json'), path.join(target, 'categories.json'));
    for (const entry of await fs.readdir(overrides, {withFileTypes: true})) {
        if (!entry.isDirectory()) continue;
        const source = await fs.readFile(path.join(overrides, entry.name, 'manifest.json'), 'utf8')
            .catch(error => { if (error.code !== 'ENOENT') throw error; });
        if (!source) continue;
        const {buildOrder} = JSON.parse(source);
        if (buildOrder === undefined) continue;
        await fs.mkdir(path.join(target, entry.name), {recursive: true});
        await fs.writeFile(path.join(target, entry.name, 'manifest.json'), JSON.stringify({buildOrder}));
    }
    const generator = await fs.readFile(path.join(generators, 'explorer-order.mjs'), 'utf8');
    await fs.writeFile(path.join(fixtureRoot, 'build/explorer-order.mjs'),
        generator.replace('../asset-overrides/', './.nixie-authoring/asset-overrides/'));
    for (const tier of [1, 2, 3]) {
        const override = path.join(destination, 'asset-overrides', `fortbaset${tier}`);
        await fs.mkdir(override, {recursive: true});
        await fs.copyFile(path.resolve(extensionSource, `../../tools/foxwatch/asset-overrides/fortbaset${tier}/manifest.json`), path.join(override, 'manifest.json'));
    }
    await fs.copyFile(path.resolve(extensionSource, '../../packages/foxhole-world/runtime/base-sites.json'), path.join(destination, 'base-sites.json'));
    const supplyTest = path.join(fixtureRoot, 'tests/maintenance-supply.test.ts');
    await fs.writeFile(supplyTest, (await fs.readFile(supplyTest, 'utf8')).replace('../../../packages/foxhole-world/runtime/base-sites.json', '../build/.nixie-authoring/base-sites.json'));
    const wallTest = path.join(fixtureRoot, 'tests/bunker-base-wall-visibility.test.ts');
    await fs.writeFile(wallTest, (await fs.readFile(wallTest, 'utf8')).replaceAll('../../../tools/foxwatch/asset-overrides/', '../build/.nixie-authoring/asset-overrides/'));
    const shadowTest = path.join(fixtureRoot, 'tests/contact-shadows.test.ts');
    await fs.writeFile(shadowTest, (await fs.readFile(shadowTest, 'utf8')).replaceAll('../../../tools/foxwatch/catalog/', '../build/.nixie-authoring/'));
    for (const [file, target] of [
        ['src/scene-v2-asset-metadata.ts', '../build/.nixie-authoring/product-metadata.ts'],
        ['src/scene-v2-map-metadata.ts', '../build/.nixie-authoring/map-metadata.ts'],
        ['src/model-layer-nodes.ts', '../build/.nixie-authoring/model-layer-nodes.ts'],
        ['build/browser-atlas-images.ts', './.nixie-authoring/browser-atlas-images.ts'],
    ]) await fs.writeFile(path.join(fixtureRoot, file), "// Public authoring fixture; excluded from runtime output.\nexport * from '" + target + "';\n");
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const {values} = parseArgs({options: {target: {type: 'string'}}});
    if (!values.target) throw Error('Specify --target for a disposable independent extension consumer');
    const extensionSource = path.resolve(import.meta.dirname, '..'), fixtureRoot = path.resolve(values.target);
    if (fixtureRoot === extensionSource) throw Error('Authoring fixtures cannot replace the source checkout');
    await prepareAuthoringConsumer({extensionSource, fixtureRoot});
}
