import sharp from 'sharp';

export const regionAtlasResource = {id: 'map.region-atlas', path: 'maps/region-atlas.webp', mediaType: 'image/webp'};

/** Keep a gutter between hexes so scaled, clipped tiles cannot sample a neighbour. */
export async function createRegionAtlas(icons, readSource) {
    if (!icons.length || new Set(icons.map(icon => icon.key)).size !== icons.length) {
        throw Error('Expected unique map regions for the thumbnail atlas');
    }
    const columns = Math.ceil(Math.sqrt(icons.length));
    const gutter = 2;
    const frames = new Map(), images = [];
    let cellWidth, cellHeight;
    for (const {key, sourcePath} of icons) {
        const input = await readSource(sourcePath);
        const {width, height, format} = await sharp(input).metadata();
        cellWidth ??= width;
        cellHeight ??= height;
        if (format !== 'webp' || cellWidth !== width || cellHeight !== height) {
            throw Error('Inconsistent region thumbnail: ' + sourcePath);
        }
        const x = (images.length % columns) * (width + 2 * gutter) + gutter;
        const y = Math.floor(images.length / columns) * (height + 2 * gutter) + gutter;
        frames.set(key, {x, y, width, height});
        images.push({input, left: x, top: y});
    }
    const width = columns * (cellWidth + 2 * gutter);
    const height = Math.ceil(images.length / columns) * (cellHeight + 2 * gutter);
    const bytes = await sharp({create: {width, height, channels: 4, background: 'transparent'}})
        .composite(images).webp({quality: 90}).toBuffer();
    return {bytes, metadata: {resourceId: 'foxhole.' + regionAtlasResource.id, width, height, frames: Object.fromEntries(frames)}};
}
