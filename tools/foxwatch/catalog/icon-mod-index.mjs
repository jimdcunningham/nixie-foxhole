/** Run after publishing the manifest and preparing the catalog, with the matching FoxWatch extraction. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { decodeFoxholeCatalogMetadata } from '../../../extensions/foxhole-planner/src/catalog-keys.mjs';
import { createBrowserAtlas } from './browser-atlas-images.ts';
import { createFoxholeSceneV2AssetMetadata } from './product-metadata.ts';
import { composeSubtypeIcon, SUBTYPE_ICON_SCALE } from '../scripts/publish-icon-utils.mjs';
import {
    resolveRawIconSource, resolveSubtypeOverlayUrl, resolveGeneratedIconFilePath,
    normalizeIconContentDimensions, LOSSLESS_PUBLISHED_ICON_WEBP_OPTIONS as webp,
} from '../scripts/publish-structure-icons.mjs';

const root = path.resolve(import.meta.dirname, '../../..');
const inputs = path.resolve(process.argv[2] || root);
const assets = path.join(inputs, 'packages/extensions/foxhole/public/foxhole/assets');
const tmp = path.join(inputs, 'tools/foxwatch/tmp');
const icons = path.join(tmp, 'foxhole-icons');
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = await read(path.join(assets, 'manifest.v1.json'));
const raw = await read(path.join(tmp, 'foxwatch-manifest.v1.json'));
const catalog = decodeFoxholeCatalogMetadata(await read(process.argv[3] || path.join(assets, 'catalog.v1.json')));
const { browserImageSources } = createFoxholeSceneV2AssetMetadata(manifest);
const local = url => path.join(assets, url.slice('/foxhole/assets/'.length));
const productById = new Map(catalog.products.map(product => [product.id, product]));
const sources = new Map(raw.assets.map(asset => [asset.id, asset]));
const sheets = {};
const sourceStem = file => {
    if (!file) return '';
    const relative = path.relative(icons, file).replaceAll('\\', '/');
    return relative.startsWith('War/Content/') ? relative.slice('War/Content/'.length).replace(/\.png$/i, '') : '';
};

// Bind to image receipts, so changing an atlas cannot silently redirect a mod to different products.
for (let start = 0; start < browserImageSources.length; start += 64) {
    const id = 'browser.' + start / 64;
    const resource = catalog.sharedResources.find(entry => entry.id === id);
    const bytes = await createBrowserAtlas(browserImageSources.slice(start, start + 64).map(local));
    if (hash(bytes) !== resource?.sha256) throw Error('Catalog atlas mismatch for ' + id);
    sheets['foxhole.' + id] = { sha256: resource.sha256, cells: {} };
}

function bind(image, url, base, badge = '') {
    if (!image?.frame || (!base && !badge)) return;
    const { x, y, width, height } = image.frame;
    const index = Number(image.resourceId.split('.').at(-1)) * 64 + y / height * 8 + x / width;
    if (browserImageSources[index] !== url) throw Error('Mismatched catalog frame for ' + url);
    const cells = sheets[image.resourceId].cells;
    const key = [x, y, width, height].join(',');
    const value = [base, badge];
    if (cells[key] && JSON.stringify(cells[key]) !== JSON.stringify(value)) throw Error('Ambiguous icon ' + url);
    cells[key] = value;
}

const variantHashes = new Map();
for (const structure of manifest.assets) {
    const id = structure.id;
    const sourceStructure = sources.get(id);
    const product = productById.get(id);
    if (!product || !sourceStructure) throw Error('Missing input for ' + id);
    const options = { structureId: id, assetKind: 'icon.default', structure, sourceStructure };
    const source = await resolveRawIconSource({
        ...options, rawRenderedAssetTypesDirectory: path.join(tmp, 'rendered-assets/types'),
        generatedIconsDirectory: icons, rawMapIconsDirectory: path.join(tmp, 'pak-assets/War/Content/Textures/UI/MapIcons'),
        publicAssetsDirectory: assets, authoredOverridesDirectory: path.join(inputs, 'tools/foxwatch/asset-overrides'),
        resolveAssetTypeName: () => product.assetGroup,
    });
    const subtype = resolveSubtypeOverlayUrl(options);
    const badge = subtype && await resolveGeneratedIconFilePath(subtype, icons);
    const basePath = sourceStem(source?.sourceFilePath);
    if (basePath || badge) {
        // Some raw map backgrounds are only available as published WebP. Verify the complete composite either way.
        const content = sourceStructure.iconUrl?.startsWith('/foxhole/assets/maps/MapIcons/')
            ? await fs.readFile(local(sourceStructure.iconUrl)) : source?.content;
        if (!content || (subtype && !badge)) throw Error('Missing original icon for ' + id);
        const base = await normalizeIconContentDimensions(content, webp);
        const result = badge ? await composeSubtypeIcon(base, await sharp(badge).webp(webp).toBuffer(), webp) : base;
        if (hash(result) !== product.resources.icon[0].sha256) throw Error('Icon source mismatch for ' + id);
        bind(product.data.browserIcon, structure.icons.default, basePath, sourceStem(badge));
    }
    for (const slot of structure.modifications ?? []) {
        const original = sourceStructure.modificationSlots?.find(s => s.name === slot.name);
        for (const [key, variant] of Object.entries(slot.variants)) {
            const native = original?.variants?.[key];
            const icon = native?.iconTexturePath;
            if (!icon?.startsWith('War/Content/')) continue;
            const image = product.data.modifications[slot.name].variants[key].browserIcon;
            const url = (variant.icons ?? manifest.shared.modifications[variant.sharedModificationId]?.icons)?.default;
            if (!image || !url) continue;
            // Contextual or authored replacements must not be claimed by the original game texture.
            if (!variantHashes.has(icon)) {
                const file = await resolveGeneratedIconFilePath(native.iconUrl, icons);
                if (!file) continue;
                if (sourceStem(file) !== icon.slice('War/Content/'.length).replace(/\.uasset$/i, '')) {
                    throw Error('Unexpected variant source for ' + icon);
                }
                variantHashes.set(icon, hash(await sharp(file).webp(webp).toBuffer()));
            }
            if (variantHashes.get(icon) === hash(await fs.readFile(local(url)))) {
                bind(image, url, icon.slice('War/Content/'.length).replace(/\.uasset$/i, ''));
            }
        }
    }
}
const output = process.argv[4] || path.join(root, 'packages/extensions/foxhole/app/plugins/foxhole/nixie/icon-mods/index.generated.json');
await fs.mkdir(path.dirname(output), { recursive: true });
// Keep each cell on one line for review when atlas placement changes.
const json = JSON.stringify({ badgeScale: SUBTYPE_ICON_SCALE, sheets }, null, 2)
    .replace(/\[\s+"([^"]*)",\s+"([^"]*)"\s+\]/g, '["$1", "$2"]');
await fs.writeFile(output, json + '\n');
console.log('Generated', Object.values(sheets).reduce((sum, sheet) => sum + Object.keys(sheet.cells).length, 0), 'verified icon frames');
