import {Texture} from 'pixi.js';
import {modelMaterialNames} from './model-material-names.mjs';

// Mean green-channel roughness measured from the stock Foxhole surface maps.
// Older model exports have the albedo and normal but omit the packed surface.
const coastalRockSurfaces = new Map([
    ['RockShorlineCliffSnow2', ['ShorelineRockCliffSnowA', 0.875]],
    ['RockShorlineLargeSnow2', ['ShorelineRockLargeSnowA', 0.887]],
    ['RockShorlineXLargeSnow2', ['RockShorlineXLargeSnowA', 0.913]],
    ['RockShorlineCliffLayerSnow', ['ShorelineRockCliffLayerSnowA', 0.868]],
    ['RockShorlineCliffLayer2Snow', ['ShorelineRockCliffLayer2SnowA', 0.857]],
    ['RockShorlineCliffLayer3Snow', ['ShorelineRockCliffLayer3SnowA', 0.886]],
    ['RockShorlineMeduimv2Snow', ['ShorelineRockMeduimv2SnowA', 0.853]],
]);

export function applyCoastalRockRoughness(source, prototype) {
    if (prototype.category !== 'rocks') return;
    const slots = prototype.materials ?? [];
    const names = modelMaterialNames(source, slots.map(slot => slot.name));
    for (const [material, name] of names) {
        const profile = coastalRockSurfaces.get(name);
        if (!profile || material.textures.metallicRoughness !== Texture.WHITE || Math.abs(material.roughness - 0.94) > 1e-6) continue;
        const [albedo, roughness] = profile;
        const nativeSource = `War/Content/Textures/Environment/${albedo}.${albedo}`;
        if (slots.some(slot => slot.name === name && slot.source === nativeSource)) material.roughness = roughness;
    }
}
