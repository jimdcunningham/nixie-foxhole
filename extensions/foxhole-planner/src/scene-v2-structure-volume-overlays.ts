import type { NixieExtensionRenderNodeV1, NixieSpatialMarkerV1, NixieSpatialNodeV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import { FOXHOLE_STRUCTURE_RENDER_LANES, foxholeRenderLane } from './render-lanes.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE, foxholeFootprintHelpers, foxholeFootprintMatchesVolume } from './scene-v2-footprints.ts';

const VOLUME_COLORS: Record<string, { fill: number; stroke: number; }> = {
    footprint: { fill: 0x00e5a8, stroke: 0x6effe2 }, useArea: { fill: 0x1dd3b0, stroke: 0x6effe2 },
    seatTrigger: { fill: 0xe9c46a, stroke: 0xffe6a7 },
    killVolume: { fill: 0xd7263d, stroke: 0xff90a1 }, garageFootprint: { fill: 0xff9f1c, stroke: 0xffd08a },
    parkingSpot: { fill: 0x3a86ff, stroke: 0xa7c8ff }, loadingArea: { fill: 0x8338ec, stroke: 0xd1b3ff },
    interiorArea: { fill: 0x2a9d8f, stroke: 0x9be7de }, noBuild: { fill: 0x6c757d, stroke: 0xcdd3d8 },
    docking: { fill: 0x118ab2, stroke: 0x9de7ff }, temperature: { fill: 0xfb5607, stroke: 0xffc19a },
    passenger: { fill: 0x8ac926, stroke: 0xd5f39f }, iceBlocker: { fill: 0x70d6ff, stroke: 0xd5f5ff },
    other: { fill: 0xb8b8ff, stroke: 0xececff },
};
export const FOXHOLE_STRUCTURE_VOLUME_SETTING_IDS = Object.keys(VOLUME_COLORS).map(category => `foxhole.debug.structure.volume.${category}`);
const BOARD_UNITS_PER_CENTIMETRE = FOXHOLE_BOARD_UNITS_PER_METRE / 100;

interface VolumePresentation {
    label: string;
    fill: number;
    stroke: number;
}

const footprintStyles = {
    helper: { fill: 0x64748b, stroke: 0xbac8da },
    landscape: { fill: 0x22c55e, stroke: 0x86efac },
    obstruction: { fill: 0xf97316, stroke: 0xfdba74 },
    combined: { fill: 0xeab308, stroke: 0xfde68a },
    filtered: { fill: 0x9333ea, stroke: 0xd8b4fe },
};
const volumePresentations = new WeakMap<FoxholeSceneV2AssetMetadata, VolumePresentation[]>();

export function foxholeStructureVolumePresentations(asset: FoxholeSceneV2AssetMetadata): VolumePresentation[] {
    const cached = volumePresentations.get(asset);
    if (cached) return cached;
    const presentations = (asset.structureVolumes ?? []).map(volume => {
        if (volume.category !== 'footprint') return { label: volume.label, ...(VOLUME_COLORS[volume.category] ?? VOLUME_COLORS.other!) };
        const polygons = asset.footprintPolygons ?? [];
        const indexed = volume.footprintIndex === undefined ? undefined : polygons[volume.footprintIndex];
        const matches = indexed && foxholeFootprintMatchesVolume(indexed, volume) ? [indexed]
            : polygons.filter(polygon => foxholeFootprintMatchesVolume(polygon, volume));
        const first = matches[0];
        const footprint = matches.every(match => match.source === first?.source && match.ignoreMask === first?.ignoreMask
            && match.bCheckForLandscape === first?.bCheckForLandscape && match.bCheckForObstructions === first?.bCheckForObstructions)
            ? first : undefined;
        if (footprint) {
            const helpers = footprint.source !== 'dedicated' ? foxholeFootprintHelpers(footprint, asset) : [];
            if (helpers.length || footprint.source === 'helper') {
                const matchingHeight = helpers.filter(helper => helper.height === volume.height && helper.z === volume.z);
                const labels = new Set((matchingHeight.length ? matchingHeight : helpers).map(helper => helper.label));
                const [role] = labels;
                return { ...footprintStyles.helper, label: labels.size === 1 ? role + ' - Helper Volume' : 'Helper Volume' };
            }
            if (footprint.ignoreMask) return { ...footprintStyles.filtered, label: 'Filtered Footprint - Mask ' + footprint.ignoreMask };
            if (footprint.bCheckForLandscape === true && footprint.bCheckForObstructions === true) {
                return { ...footprintStyles.combined, label: 'Landscape + Obstruction Checks' };
            }
            if (footprint.bCheckForLandscape === true) return { ...footprintStyles.landscape,
                label: footprint.bCheckForObstructions === false ? 'Landscape Only' : 'Landscape Check' };
            if (footprint.bCheckForObstructions === true) return { ...footprintStyles.obstruction, label: 'Obstruction Check' };
            if (footprint.bCheckForObstructions === false) return { ...footprintStyles.helper, label: 'Obstruction Check Disabled' };
        }
        return { ...VOLUME_COLORS.footprint!, label: 'Footprint - Check Unspecified' };
    });
    volumePresentations.set(asset, presentations);
    return presentations;
}

/** Render the authored component half-extents with their footprint role labels. */
export function renderFoxholeStructureVolumeOverlays(asset: FoxholeSceneV2AssetMetadata,
    settings: Readonly<Record<string, boolean>>, appearance: { destroyed: boolean; packaged: boolean; },
    presentations?: readonly VolumePresentation[]): NixieExtensionRenderNodeV1[] {
    if (appearance.destroyed || appearance.packaged) return [];
    const children: NixieExtensionRenderNodeV1[] = (asset.structureVolumes ?? []).flatMap((volume, index) => {
        if (settings[`foxhole.debug.structure.volume.${volume.category}`] !== true) return [];
        const color = (presentations ??= foxholeStructureVolumePresentations(asset))[index]!;
        const width = volume.width * 0.32, height = volume.length * 0.32;
        if (![volume.x, volume.y, width, height, volume.rotation].every(Number.isFinite) || width <= 0 || height <= 0) return [];
        return [{ id: `structure-volume-${index}`, kind: 'group', x: volume.x * 0.32, y: volume.y * 0.32,
            rotation: volume.rotation * Math.PI / 180, children: [
                { id: `structure-volume-${index}-shape`, kind: 'graphics', commands: [
                    { op: 'rect', x: -width, y: -height, width: width * 2, height: height * 2 },
                    { op: 'fill', color: color.fill, alpha: 0.16 }, { op: 'stroke', color: color.stroke, alpha: 0.95, width: 1, join: 'bevel' },
                ] },
                { id: `structure-volume-${index}-label`, kind: 'text', text: color.label.slice(0, 128), x: -width + 6, y: -height + 6,
                    style: { fontFamily: 'monospace', fontSize: 11, fontWeight: '700', fill: color.stroke } },
            ] }];
    });
    return children.length ? [{ id: 'structure-volume-overlays', kind: 'group',
        ...foxholeRenderLane(FOXHOLE_STRUCTURE_RENDER_LANES.hitboxDebug),
        presentation: { contractVersion: 1, excludeFromBounds: true }, children }] : [];
}

/** Pack both rings and their four uprights into one spatial line. Studio removes retraced edges. */
export function packFoxholeVolumeWireframe(lower: readonly number[][], upper: readonly number[][],
    corners: readonly number[]): number[] {
    const points = lower.flat();
    points.push(...lower[0]!);
    for (const [index, point] of upper.entries()) {
        points.push(...point);
        if (index !== 0 && corners.includes(index)) points.push(...lower[index]!, ...point);
    }
    points.push(...upper[0]!);
    return points;
}

export function renderFoxholeSpatialStructureVolumeOverlays(asset: FoxholeSceneV2AssetMetadata,
    settings: Readonly<Record<string, boolean>>, appearance: { destroyed: boolean; packaged: boolean; },
    presentations?: readonly VolumePresentation[]): { nodes: NixieSpatialNodeV1[]; markers: NixieSpatialMarkerV1[]; } {
    const nodes: NixieSpatialNodeV1[] = [];
    const markers: NixieSpatialMarkerV1[] = [];
    if (appearance.destroyed || appearance.packaged) return { nodes, markers };
    for (const [index, volume] of (asset.structureVolumes ?? []).entries()) {
        if (settings[`foxhole.debug.structure.volume.${volume.category}`] !== true) continue;
        const { x, y, width, length, rotation } = volume;
        const z = volume.z ?? 0;
        const height = volume.height ?? 0;
        if (![x, y, z, width, length, height, rotation].every(Number.isFinite)
            || width <= 0 || length <= 0 || height < 0) continue;
        const angle = rotation * Math.PI / 180;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const corners = [[-width, -length], [width, -length], [width, length], [-width, length]] as const;
        const ring = (elevation: number) => corners.map(([dx, dy]) =>
            [x + dx * cos - dy * sin, y + dx * sin + dy * cos, elevation].map(value => value * BOARD_UNITS_PER_CENTIMETRE));
        const lower = ring(z - height);
        const upper = height > 0 ? ring(z + height) : lower;
        const points = height > 0 ? packFoxholeVolumeWireframe(lower, upper, [0, 1, 2, 3]) : lower.flat();
        const { label, stroke: color } = (presentations ??= foxholeStructureVolumePresentations(asset))[index]!;
        nodes.push({ id: `structure-volume-${index}`, kind: 'line', points, color,
            ...(height === 0 ? { closed: true } : {}) });
        if (volume.category === 'footprint') {
            const [x, y, z] = upper[0]!;
            markers.push({ id: `structure-volume-label-${index}`, point: [x!, y!, z!], color, label: label.slice(0, 128) });
        }
        if (nodes.length === 64) break;
    }
    return { nodes, markers };
}
