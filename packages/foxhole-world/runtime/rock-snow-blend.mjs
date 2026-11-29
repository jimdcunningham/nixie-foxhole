import {Material3D} from '@pixi/3d';
import {modelMaterialNames} from './model-material-names.mjs';

const mountainMaterialName = 'RockShorlineMountainSnow';
const mountainAlbedoSource = 'War/Content/Textures/Environment/ShorelineRockMountainSnowA.ShorelineRockMountainSnowA';

function snowNoiseCode(gpu) {
    const vec2 = gpu ? 'vec2<f32>' : 'vec2';
    const scalarFunction = name => gpu ? `fn ${name}(point: ${vec2}) -> f32` : `float ${name}(${vec2} point)`;
    const local = gpu ? 'let' : vec2;
    return `
        ${scalarFunction('rockSnowHash')} {
            ${local} scaled=fract(point * ${vec2}(0.3183099,0.3678794) + ${vec2}(0.17,0.31)) * 37.0;
            return fract(scaled.x * scaled.y * (scaled.x + scaled.y));
        }
        ${scalarFunction('rockSnowValueNoise')} {
            ${local} cell=floor(point);
            ${local} fraction=fract(point);
            ${local} weight=fraction * fraction * (3.0 - 2.0 * fraction);
            return mix(
                mix(rockSnowHash(cell),rockSnowHash(cell+${vec2}(1.0,0.0)),weight.x),
                mix(rockSnowHash(cell+${vec2}(0.0,1.0)),rockSnowHash(cell+${vec2}(1.0,1.0)),weight.x),
                weight.y
            );
        }
    `;
}

function snowBlendCode(gpu) {
    const position = gpu ? 'input.vPosition' : 'vPosition';
    const surfaceNormal = gpu ? 'input.vNormal' : 'vNormal';
    const vec2 = gpu ? 'vec2<f32>' : 'vec2';
    const vec3 = gpu ? 'vec3<f32>' : 'vec3';
    const declare = (type, name, value) => gpu ? `let ${name}=${value};` : `${type} ${name}=${value};`;
    return `
        ${declare(vec2, 'rockSurfacePosition', `${vec2}(${position}.x,${position}.z)`)}
        ${declare(vec3, 'rockSnowSurfaceNormal', `normalize(${surfaceNormal})`)}
        ${declare('float', 'rockSnowNoise', 'rockSnowValueNoise(rockSurfacePosition / 43.0) * 0.72 + rockSnowValueNoise(rockSurfacePosition.yx / 13.0) * 0.28')}
        ${declare('float', 'rockSnowEdge', '1.0-material.rockSnowBlend.z + (rockSnowNoise-0.5)*material.rockSnowBlend.w')}
        ${declare('float', 'rockSnowSoftness', 'material.rockSnowBlend.y / sqrt(material.rockSnowBlend.x) + 0.075')}
        ${declare('float', 'rockSnowCap', 'smoothstep(rockSnowEdge-rockSnowSoftness,rockSnowEdge+rockSnowSoftness,rockSnowSurfaceNormal.y)')}
        ${declare('float', 'rockSnowCoverage', 'mix(0.045,0.92,rockSnowCap)')}
        ${declare(vec2, 'rockSnowWarp', `${vec2}(rockSnowValueNoise(rockSurfacePosition / 21.0),rockSnowValueNoise(rockSurfacePosition.yx / 27.0))`)}
        ${declare(vec2, 'rockSnowUv', 'rockSurfacePosition / 12.0 + 1.4 * rockSnowWarp')}
        ${declare(vec3, 'rockSnowColor', `pow(sampleRockSnowColor(rockSnowUv).rgb,${vec3}(2.2))`)}
        albedo=mix(albedo,rockSnowColor,rockSnowCoverage);
        roughness=mix(roughness,sampleRockSnowMask(rockSnowUv).g,rockSnowCoverage);
        normal=normalize(mix(normal,rockSnowSurfaceNormal,rockSnowCap * 0.68));
        specularNormal=normal;
    `;
}

// Clanshead's in-game mountain has snowy caps and exposed rock walls. Use mesh
// slope for continuous coverage across fine rock detail.
const rockSnowBlendBit = {
    name: 'foxholeRockSnowBlend',
    textures: ['rockSnowColor', 'rockSnowMask'],
    bindings: {material: {rockSnowBlend: 'vec4<f32>'}},
    gl: {header: snowNoiseCode(false), fragment: {material: snowBlendCode(false)}},
    gpu: {header: snowNoiseCode(true), fragment: {material: snowBlendCode(true)}},
};

export function createRockSnowBlendResolver(loadTexture, ownMaterial) {
    let textures;
    const variants = new WeakMap();
    return async (source, prototype) => {
        const replacements = new Map();
        if (prototype.category !== 'rocks' || !prototype.materials?.some(
            slot => slot.name === mountainMaterialName && slot.source === mountainAlbedoSource,
        )) return replacements;
        const slots = modelMaterialNames(source, prototype.materials?.map(slot => slot.name));
        for (const [original, name] of slots) {
            if (name !== mountainMaterialName) continue;
            if (!variants.has(original)) {
                textures ??= Promise.all(['snow', 'mask'].map(loadTexture));
                const pending = textures.then(([snow, mask]) => {
                    const material = new Material3D({
                        baseColorTexture: original.textures.baseColor,
                        normalTexture: original.textures.normal,
                        metallicRoughnessTexture: original.textures.metallicRoughness,
                        normalScale: original.normalScale,
                        metallic: original.metallic,
                        roughness: original.roughness,
                        doubleSided: original.doubleSided,
                        alphaMode: original.alphaMode,
                        alphaCutoff: original.alphaCutoff,
                        extraBits: [rockSnowBlendBit],
                    });
                    material.textures.rockSnowColor = snow;
                    material.textures.rockSnowMask = mask;
                    // Snow contrast, strength, depth and normal bias from the native instance.
                    material.data.rockSnowBlend = [16.354975, 0.162378, 0.302829, 0.422018];
                    return ownMaterial(material);
                });
                variants.set(original, pending);
            }
            replacements.set(original, {material: await variants.get(original)});
        }
        return replacements;
    };
}
