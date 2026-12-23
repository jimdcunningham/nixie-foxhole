export const solidMapColors = Object.freeze({
    building: 0xd1bb9b,
    structures: 0xbf886c,
    rocks: 0x8490a1,
    trees: 0x41674f,
    vegetation: 0x799d68,
    infrastructure: 0x9c8874,
    road: 0xc9ab77,
    rail: 0x525c64,
    railTie: 0x777d81,
    railBed: 0xaeb3b6,
    water: 0x4d8799,
    waterTint: 0x095c8b,
});

// FoxWatch's rail mesh groups use native Unreal material paths. Separate
// the rail head, sleepers and ballast without changing other bridge meshes.
export function solidRailColor(material) {
    switch (material.split('.').at(-1).toLowerCase()) {
        case 'preplacedrailwaytie': return solidMapColors.railTie;
        case 'preplacedrailwaytrackbed': return solidMapColors.railBed;
        default: return solidMapColors.rail;
    }
}

// Only map-owned model documents pass through here. Keep material names for
// geometry grouping, but remove image references before scheduling any decode.
export function stripMapTextures(document) {
    // Suppress decal-only meshes when the map is deliberately rendered without textures.
    for (const node of document.nodes ?? []) {
        const primitives = document.meshes?.[node.mesh]?.primitives;
        if (primitives?.length && primitives.every(primitive =>
            document.materials?.[primitive.material]?.name === 'AirfieldRunway01 Roadlines')) delete node.mesh;
    }
    delete document.images;
    delete document.textures;
    delete document.samplers;
    for (const material of document.materials ?? []) {
        material.pbrMetallicRoughness = {
            baseColorFactor: [0.64, 0.50, 0.33, 1],
            metallicFactor: 0,
            roughnessFactor: 1,
        };
        delete material.normalTexture;
        delete material.occlusionTexture;
        delete material.emissiveTexture;
        delete material.emissiveFactor;
        delete material.extensions;
        delete material.alphaCutoff;
        material.alphaMode = 'OPAQUE';
    }
}
