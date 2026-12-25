import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';

// Older catalogs lost palette order when numeric hex keys were serialized.
const defaultContainerColors: Readonly<Record<string, string>> = {
    liquidcontainer: 'fd9d06',
    resourcecontainer: '080909',
    shippingcontainer: '231111',
};

export function defaultFoxholeColor(id: string, asset: FoxholeSceneV2AssetMetadata): string | undefined {
    const hex = asset.defaultColorHex ?? defaultContainerColors[id];
    return hex && asset.colorVariants[hex] ? hex : undefined;
}
