import { parseNixieRenderPresentationV1 } from '@nixiejs/extension-sdk';
import type { NixieComponentJsonObjectV1, NixieExtensionRenderNodeV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import { resolveFoxholeStockpileGroupSelection, stockpileEntriesToSelections } from './stockpile-groups.ts';
import { FOXHOLE_LIGHTNING_POLYGON } from './scene-v2-socket-overlays.ts';
import { foxholeProductionRecords, resolveFoxholeSdkProductionOrderLimit } from './production-statistics.ts';

const CARGO_MAX_ITEMS = 256;
const OVERLAY_FULL_SIZE_FRAME = 128;
const OVERLAY_FULL_SIZE_BORDER = 3;
const OVERLAY_MIN_BORDER = 1.25;
const CARGO_FRAME_COLORS = { background: 0x191C21, border: 0x538EB4 };
const PRODUCTION_FRAME_COLORS = { background: 0x191C1A, border: 0x22C55E };
const OVERLAY_COLUMN_GAP = 12;
// The vector fills its view box, while catalog textures include transparent margins.
const POWER_ICON_SIZE_RATIO = 0.85;
const POWER_OUTPUT = Symbol('power output');
type OverlayItem = string | typeof POWER_OUTPUT;
const spatialBillboardsSupported = (() => {
    try {
        parseNixieRenderPresentationV1({ contractVersion: 1, spatialBillboard: true });
        return true;
    } catch {
        return false;
    }
})();

interface CargoSizing {
    frame: number;
    inner: number;
    gap: number;
    radius: number;
}

function cargoColumns(count: number): number {
    if (count <= 2) {
        return count;
    }
    if (count <= 4) {
        return 2;
    }
    if (count <= 6) {
        return 3;
    }
    return 4;
}

function resolveCargoSizing(count: number, width: number, height: number): CargoSizing {
    const base = count <= 1
        ? { frame: OVERLAY_FULL_SIZE_FRAME, gap: 8 }
        : count <= 3
            ? { frame: 80, gap: 8 }
            : { frame: 48, gap: 6 };
    const columns = cargoColumns(count);
    const rows = Math.ceil(count / columns);
    const gridWidth = columns * base.frame + (columns - 1) * base.gap;
    const gridHeight = rows * base.frame + (rows - 1) * base.gap;
    const scale = Math.min(width * 0.92 / gridWidth, height * 0.92 / gridHeight, 1);
    const frame = Math.max(24, Math.round(base.frame * scale));
    const gap = Math.max(4, Math.round(base.gap * scale));
    const padding = Math.max(3, Math.round(frame * 6 / 64));
    return {
        frame,
        inner: Math.max(1, frame - padding * 2),
        gap,
        radius: Math.max(4, Math.round(frame * 9 / 64)),
    };
}

function cargoPositions(count: number, sizing: CargoSizing): Array<{ x: number; y: number; }> {
    const columns = cargoColumns(count);
    const rows = Math.ceil(count / columns);
    const width = columns * sizing.frame + (columns - 1) * sizing.gap;
    const height = rows * sizing.frame + (rows - 1) * sizing.gap;
    return Array.from({ length: count }, (_, index) => ({
        x: -width / 2 + (index % columns) * (sizing.frame + sizing.gap) + sizing.frame / 2,
        y: -height / 2 + Math.floor(index / columns) * (sizing.frame + sizing.gap) + sizing.frame / 2,
    }));
}

function cargoGridWidth(count: number, sizing: CargoSizing): number {
    const columns = cargoColumns(count);
    return columns * sizing.frame + Math.max(0, columns - 1) * sizing.gap;
}

function normalizeCargoItems(value: unknown, limit: number | null): string[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const seen = new Set<string>();
    const items = value.flatMap(entry => {
        const codeName = typeof entry === 'string' ? entry.trim() : '';
        if (!codeName || seen.has(codeName)) {
            return [];
        }
        seen.add(codeName);
        return [codeName];
    });
    return items.slice(0, Math.min(CARGO_MAX_ITEMS, limit ?? CARGO_MAX_ITEMS));
}

function resolveProductionOutputs(
    data: NixieComponentJsonObjectV1 | undefined,
    orderLimit: number,
    productionOutputsByRecipeId: Readonly<Record<string, readonly string[]>>,
    producesPower: (recipeId: string) => boolean,
    assetIds: ReadonlyMap<string, string>,
): OverlayItem[] {
    if (data?.disabled === true) {
        return [];
    }
    return foxholeProductionRecords(data?.orders).slice(0, orderLimit).flatMap(order => {
        const recipeId = String(order.recipeId).trim();
        const outputs: OverlayItem[] = (productionOutputsByRecipeId[recipeId] ?? []).flatMap(codeName => {
            const assetId = assetIds.get(codeName.toLowerCase());
            return assetId ? [assetId] : [];
        });
        if (producesPower(recipeId)) outputs.push(POWER_OUTPUT);
        return outputs;
    }).slice(0, CARGO_MAX_ITEMS);
}

function renderOverlayCells(options: {
    prefix: 'cargo' | 'production';
    itemIds: OverlayItem[];
    sizing: CargoSizing;
    colors: { background: number; border: number; };
}): NixieExtensionRenderNodeV1[] {
    const positions = cargoPositions(options.itemIds.length, options.sizing);
    const powerIconSize = options.sizing.inner * POWER_ICON_SIZE_RATIO;
    const borderWidth = Math.max(OVERLAY_MIN_BORDER,
        OVERLAY_FULL_SIZE_BORDER * options.sizing.frame / OVERLAY_FULL_SIZE_FRAME);
    return options.itemIds.map((itemId, index) => ({
        id: `${options.prefix}-${index + 1}`,
        kind: 'group' as const,
        x: positions[index]?.x ?? 0,
        y: positions[index]?.y ?? 0,
        children: [{
            id: `${options.prefix}-frame-${index + 1}`,
            kind: 'graphics' as const,
            commands: [{
                op: 'round-rect' as const,
                x: -options.sizing.frame / 2,
                y: -options.sizing.frame / 2,
                width: options.sizing.frame,
                height: options.sizing.frame,
                radius: options.sizing.radius,
            }, {
                op: 'fill' as const,
                color: options.colors.background,
                alpha: 0.94,
            }, {
                op: 'stroke' as const,
                color: options.colors.border,
                width: borderWidth,
                alpha: 0.9,
            }],
        }, itemId === POWER_OUTPUT ? {
            id: `${options.prefix}-icon-${index + 1}`,
            kind: 'graphics' as const,
            x: -powerIconSize / 2,
            y: -powerIconSize / 2,
            scaleX: powerIconSize / 16,
            scaleY: powerIconSize / 16,
            commands: [{ op: 'polygon' as const, points: FOXHOLE_LIGHTNING_POLYGON, close: true },
                { op: 'fill' as const, color: 0xFFFFFF, alpha: 1 }],
        } : {
            id: `${options.prefix}-icon-${index + 1}`,
            kind: 'sprite' as const,
            resourceId: `foxhole.icon.${itemId}`,
            anchorX: 0.5,
            anchorY: 0.5,
            width: options.sizing.inner,
            height: options.sizing.inner,
        }],
    }));
}

export function renderFoxholeSceneV2Cargo(options: {
    cargoData: Record<string, unknown> | undefined;
    developmentPreview?: Record<string, number>;
    productionData: NixieComponentJsonObjectV1 | undefined;
    productionOutputsByRecipeId: Readonly<Record<string, readonly string[]>>;
    producesPower: (recipeId: string) => boolean;
    assetId: string;
    asset: FoxholeSceneV2AssetMetadata;
    assetIdByCodeName: ReadonlyMap<string, string>;
    stockpileAssetIds?: ReadonlyMap<string, string>;
    rotation: number;
    destroyed: boolean;
    packaged: boolean;
    spatialBillboards?: boolean;
}): NixieExtensionRenderNodeV1 | null {
    if (options.destroyed) {
        return null;
    }
    const allowedCargo = new Set((options.asset.cargo?.allowedItems ?? []).map(item => item.toLowerCase()));
    const groups = options.asset.cargo?.groups ?? [];
    const groupedSelections = Array.isArray(options.cargoData?.stockpileItems)
        ? stockpileEntriesToSelections(groups, options.cargoData.stockpileItems) : undefined;
    const supportedCargo = groups.length
        ? groups.flatMap(group => resolveFoxholeStockpileGroupSelection(group, groupedSelections, options.cargoData?.items))
        : normalizeCargoItems(options.cargoData?.items, null).filter(item => (
        options.asset.cargo && (options.asset.cargo.allowsAnyItem === true || allowedCargo.has(item.toLowerCase()))
    ));
    const cargoCodenames = options.packaged && options.asset.cargo?.retainsWhenPackaged !== true
        ? []
        : normalizeCargoItems(supportedCargo, options.asset.cargo?.limit ?? null);
    const cargoItemIds = groups.length && options.stockpileAssetIds
        ? (options.packaged && options.asset.cargo?.retainsWhenPackaged !== true ? [] : [...new Set(groups.flatMap(group =>
            resolveFoxholeStockpileGroupSelection(group, groupedSelections, options.cargoData?.items).flatMap(code => {
                const id = options.stockpileAssetIds!.get(`${group.entryType}:${code.toLowerCase()}`);
                return id ? [id] : [];
            })))])
        : cargoCodenames.flatMap(codeName => {
        const itemId = options.assetIdByCodeName.get(codeName.toLocaleLowerCase());
        return itemId ? [itemId] : [];
    });
    const productionItemIds = options.packaged ? [] : resolveProductionOutputs(options.productionData,
        resolveFoxholeSdkProductionOrderLimit(options.assetId, options.asset.production?.maxOrders),
        options.productionOutputsByRecipeId, options.producesPower, options.assetIdByCodeName);
    if (cargoItemIds.length === 0 && productionItemIds.length === 0) {
        return null;
    }
    const hasBoth = cargoItemIds.length > 0 && productionItemIds.length > 0;
    const columnWidth = options.asset.width / (hasBoth ? 2 : 1);
    const cargoSizing = resolveCargoSizing(cargoItemIds.length, columnWidth, options.asset.height);
    const productionSizing = resolveCargoSizing(productionItemIds.length, columnWidth, options.asset.height);
    const cargoWidth = cargoGridWidth(cargoItemIds.length, cargoSizing);
    const productionWidth = cargoGridWidth(productionItemIds.length, productionSizing);
    const cargoX = hasBoth ? (productionWidth + OVERLAY_COLUMN_GAP) / 2 : 0;
    const productionX = hasBoth ? -(cargoWidth + OVERLAY_COLUMN_GAP) / 2 : 0;
    const cargoCells = renderOverlayCells({
        prefix: 'cargo',
        itemIds: cargoItemIds,
        sizing: cargoSizing,
        colors: CARGO_FRAME_COLORS,
    });
    const productionCells = renderOverlayCells({
        prefix: 'production',
        itemIds: productionItemIds,
        sizing: productionSizing,
        colors: PRODUCTION_FRAME_COLORS,
    });
    const children = hasBoth
        ? [{
            id: 'production-column',
            kind: 'group' as const,
            x: productionX,
            children: productionCells,
        }, {
            id: 'cargo-column',
            kind: 'group' as const,
            x: cargoX,
            children: cargoCells,
        }]
        : productionCells.length > 0 ? productionCells : cargoCells;
    return {
        id: hasBoth ? 'cargo-and-production' : productionCells.length > 0 ? 'production-output' : 'marked-cargo',
        kind: 'group',
        laneId: 'overlay',
        laneOrder: 1000,
        x: options.developmentPreview?.cargoOffsetX ?? options.asset.cargo?.offsetX ?? 0,
        y: options.developmentPreview?.cargoOffsetY ?? options.asset.cargo?.offsetY ?? 0,
        rotation: -options.rotation,
        presentation: { contractVersion: 1, worldUpright: true,
            ...(options.spatialBillboards && spatialBillboardsSupported ? { spatialBillboard: true } : {}) },
        children,
    };
}
