import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../app/plugins/foxhole/nixie/map/renderer.ts', import.meta.url), 'utf8');
const methods = [
    'hoverPresentation', 'setHoveredIcon', 'clearHoveredIcon', 'resolveMapIconHoverTooltipData',
    'getHoverAssets', 'normalizeHoverLookupKey',
].map(name => {
    const match = source.match(new RegExp(`    (?:private )?${name}\\([\\s\\S]*?\\n    }`));
    assert.ok(match);
    return match[0];
}).join('\n');

test('marker creation defers catalog work until hover and follows generation and preview changes', () => {
    const shown: any[] = [];
    let structureScans = 0, itemScans = 0;
    const structures = (name: string) => ({
        get assets() {
            structureScans++;
            return [{ buildingKey: 'factory', categoryName: name, previewUrl: '/factory.webp' }];
        },
    });
    let active = structures('Industry');
    const items = {
        get assets() {
            itemScans++;
            return [{ resourceKey: 'metal', categoryName: 'Materials', previewUrl: '/metal.webp' }];
        },
    };
    const Renderer = runInNewContext(stripTypeScriptTypes(`class Renderer { ${methods} }; Renderer;`), {
        hoverAssetsByCatalog: new WeakMap(),
        getFoxholeStructureCatalog: () => active,
        getFoxholeItemCatalog: () => items,
        resolveFoxholeMapIconUrl: () => '/icon.webp',
        canvasHoverPopover: { value: null },
        showCanvasHoverPopover(_owner: unknown, content: unknown) { shown.push(content); },
    });
    const renderer = new Renderer();
    renderer.context = { getAssetsBaseUrl: () => '/foxhole/assets/' };
    renderer.getMapIconCategoryLabel = () => 'Other';
    let preview: string | null = 'factory';
    const factory = renderer.resolveMapIconHoverTooltipData({ name: 'Factory' }, () => preview);
    const metal = renderer.resolveMapIconHoverTooltipData({ name: 'Metal' }, () => 'metal');
    assert.deepEqual([structureScans, itemScans], [0, 0]);
    const point = { x: 0, y: 0 };
    renderer.setHoveredIcon(factory, point);
    assert.equal(shown[0].category, 'Industry');
    assert.equal(shown[0].previewUrl, '/factory.webp');
    assert.deepEqual([structureScans, itemScans], [1, 0]);
    renderer.setHoveredIcon(metal, point);
    assert.equal(shown[1].category, 'Materials');
    assert.equal(shown[1].previewUrl, '/metal.webp');
    assert.deepEqual([structureScans, itemScans], [1, 1]);
    active = structures('Replacement');
    preview = null;
    renderer.setHoveredIcon(factory, point);
    assert.equal(shown[2].category, 'Replacement');
    assert.equal(shown[2].previewUrl, null);
    assert.deepEqual([structureScans, itemScans], [2, 1]);
});

test('projected icons use the original custom card payload and clear foreign or disabled targets', () => {
    const popover = { value: null as any };
    const shown: unknown[] = [];
    const Renderer = runInNewContext(stripTypeScriptTypes(`class Renderer { ${methods} }; Renderer;`), {
        canvasHoverPopover: popover,
        showCanvasHoverPopover(owner: unknown, content: unknown, point: unknown) { popover.value = { owner, content, point }; shown.push(content); },
        moveCanvasHoverPopover(owner: unknown, point: unknown) { assert.equal(popover.value.owner, owner); popover.value.point = point; },
        hideCanvasHoverPopover(owner: unknown) { if (popover.value?.owner === owner) popover.value = null; },
    });
    const renderer = new Renderer();
    let enabled = true, overCanvas = true;
    renderer.context = { readMapSettings: () => ({ enabled }) };
    renderer.isPointerOverCanvas = () => overCanvas;
    renderer.root = {};
    renderer.presentationHoverData = new WeakMap();
    const icon = { parent: renderer.root }, sprite = { parent: icon }, point = { x: 200, y: 300 };
    renderer.presentationHoverData.set(icon, { iconName: 'Factory', categoryLabel: 'Structure', factionLabel: 'Wardens', factionColor: 0x245682,
        isScorched: true, iconUrl: '/factory-icon.webp', previewUrl: '/factory-preview.webp' });
    renderer.hoverPresentation(sprite, point);
    assert.equal(JSON.stringify(popover.value.content), JSON.stringify({ kind: 'map-icon', name: 'Factory', category: 'Structure', faction: 'Wardens', factionColor: 0x245682,
        scorched: true, iconUrl: '/factory-icon.webp', previewUrl: '/factory-preview.webp' }));
    renderer.hoverPresentation(sprite, { x: 210, y: 310 });
    assert.equal(shown.length, 1, 'pointer movement repositions the existing native card');
    renderer.hoverPresentation({ parent: renderer.root }, point);
    assert.equal(popover.value, null);
    renderer.hoverPresentation(sprite, point);
    enabled = false;
    renderer.hoverPresentation(sprite, point);
    assert.equal(popover.value, null);
    enabled = true;
    overCanvas = false;
    renderer.hoverPresentation(sprite, point);
    assert.equal(popover.value, null);
    overCanvas = true;
    renderer.hoverPresentation(sprite, point);
    renderer.hoverPresentation(null, point);
    assert.equal(popover.value, null);
});


test('same-name map structures refresh the card when their preview changes', () => {
    const popover = { value: null as any }, shown: any[] = [];
    const Renderer = runInNewContext(stripTypeScriptTypes(`class Renderer { ${methods} }; Renderer;`), {
        canvasHoverPopover: popover,
        showCanvasHoverPopover(owner: unknown, content: unknown) { popover.value = { owner, content }; shown.push(content); },
        moveCanvasHoverPopover() {}, hideCanvasHoverPopover() {},
    });
    const renderer = new Renderer();
    const base = { iconName: 'Safe House', categoryLabel: 'Base', factionLabel: 'Wardens', factionColor: 1, isScorched: false, iconUrl: '/icon.webp' };
    renderer.setHoveredIcon({ ...base, previewUrl: '/variant-a.webp' }, { x: 0, y: 0 });
    renderer.setHoveredIcon({ ...base, previewUrl: '/variant-b.webp' }, { x: 1, y: 0 });
    assert.equal(shown.length, 2);
    assert.equal(shown[1].previewUrl, '/variant-b.webp');
});
