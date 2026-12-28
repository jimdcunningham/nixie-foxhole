import { PakImporter } from '../map/mod-pak.js';
import { maxPakBytes } from './limits.ts';

const maxPixels = 16 * 1024 * 1024;

function rgb565(value: number) {
    const r = value >> 11, g = (value >> 5) & 63, b = value & 31;
    return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
}

/** BC3 has two alpha endpoints and a 48-bit little-endian alpha index per 4x4 block.
 * Decode straight alpha directly. Canvas-based GPU decoders may unpremultiply it twice. */
function decodeBc3(data: DataView, width: number, height: number) {
    const pixels = new Uint8ClampedArray(width * height * 4);
    let offset = 0;
    for (let y = 0; y < height; y += 4) {
        for (let x = 0; x < width; x += 4, offset += 16) {
            const a = data.getUint8(offset), b = data.getUint8(offset + 1);
            const steps = a > b ? 7 : 5;
            const alpha = [a, b];
            for (let i = 1; i < steps; i++) alpha.push(Math.floor(((steps - i) * a + i * b) / steps));
            if (steps === 5) alpha.push(0, 255);
            let mask = data.getUint32(offset + 2, true) + data.getUint16(offset + 6, true) * 2 ** 32;
            const first = rgb565(data.getUint16(offset + 8, true)), second = rgb565(data.getUint16(offset + 10, true));
            const colors = [first, second, ...[1, 2].map(i => first.map((v, c) => Math.floor(((3 - i) * v + i * second[c]!) / 3)))];
            const indices = data.getUint32(offset + 12, true);
            for (let i = 0; i < 16; i++) {
                const u = x + i % 4, v = y + (i >> 2);
                const opacity = alpha[mask % 8]!;
                mask = Math.floor(mask / 8);
                if (u >= width || v >= height) continue;
                const target = (v * width + u) * 4;
                pixels.set(colors[(indices >>> (i * 2)) & 3]!, target);
                pixels[target + 3] = opacity;
            }
        }
    }
    return pixels;
}

// Cooked BC3 textures may store the highest-resolution levels together after
// the export. Validate every mip descriptor before following bulk offsets.
function bulkBc3Start(view: DataView, offset: number, width: number, height: number) {
    const uint = (pos: number) => view.getUint32(pos, true);
    const levels = uint(offset + 4);
    if (levels !== 1 + Math.floor(Math.log2(Math.max(width, height)))) return;
    let pos = offset + 8, bulkSize = 0;
    let inline = false;
    for (let level = 0; level < levels; level++) {
        const w = Math.max(4, width >> level), h = Math.max(4, height >> level);
        const length = Math.ceil(w / 4) * Math.ceil(h / 4) * 16;
        if (pos + 24 > view.byteLength || uint(pos) !== 1 || uint(pos + 8) !== length
            || uint(pos + 12) !== length || uint(pos + 20) !== 0) return;
        const flags = uint(pos + 4), pointer = uint(pos + 16);
        pos += 24;
        if (flags === 0x401 && !inline && pointer === bulkSize) {
            bulkSize += length;
        } else if (flags === 0x48 && pointer === pos) {
            inline = true;
            pos += length;
        } else return;
        if (pos + 12 > view.byteLength || uint(pos) !== w || uint(pos + 4) !== h || uint(pos + 8) !== 1) return;
        pos += 12;
    }
    // Cooked texture terminator, None name, then the bulk payload and package tag.
    const start = pos + 12;
    if (!bulkSize || start + bulkSize + 4 !== view.byteLength || uint(pos) !== 0
        || uint(pos + 8) !== 0 || uint(view.byteLength - 4) !== 0x9e2a83c1) return;
    return start;
}

export function decodeIcon(buffer: ArrayBuffer) {
    const view = new DataView(buffer);
    const uint = (offset: number) => view.getUint32(offset, true);
    if (buffer.byteLength < 64 || uint(0) !== 0x9e2a83c1) return;
    const header = new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 65536)));
    for (const match of header.matchAll(/PF_(DXT5|B8G8R8A8|R8G8B8A8)\0/g)) {
        const pos = match.index;
        const offset = pos + match[0].length;
        if (pos < 16 || offset + 32 > buffer.byteLength || uint(pos - 4) !== match[0].length) continue;
        const width = uint(pos - 16), height = uint(pos - 12);
        if (!width || !height || width > 1024 || height > 1024 || uint(pos - 8) !== 1) continue;
        const bc3 = match[1] === 'DXT5';
        const length = bc3 ? Math.ceil(width / 4) * Math.ceil(height / 4) * 16 : width * height * 4;
        if (uint(offset) !== 0 || !uint(offset + 4)) continue;
        let start = offset + 32;
        if (bc3 && uint(offset + 12) === 0x401) {
            const bulk = bulkBc3Start(view, offset, width, height);
            if (bulk === undefined) continue;
            start = bulk;
        } else {
            const end = start + length;
            if (uint(offset + 8) !== 1 || uint(offset + 12) !== 0x48
                || uint(offset + 16) !== length || uint(offset + 20) !== length || uint(offset + 24) !== start
                || uint(offset + 28) !== 0 || end + 12 > buffer.byteLength
                || uint(end) !== width || uint(end + 4) !== height || uint(end + 8) !== 1) continue;
        }
        const pixels = bc3 ? decodeBc3(new DataView(buffer, start, length), width, height)
            : new Uint8ClampedArray(buffer.slice(start, start + length));
        if (match[1] === 'B8G8R8A8') {
            for (let i = 0; i < length; i += 4) [pixels[i], pixels[i + 2]] = [pixels[i + 2]!, pixels[i]!];
        }
        return { width, height, pixels };
    }
}

export async function extractIconMod<T>(buffer: ArrayBuffer, paths: Set<string>,
    encode: (image: NonNullable<ReturnType<typeof decodeIcon>>) => Promise<T>) {
    // Inspect archive paths, including the mount point. A single PAK may contain both.
    const importer = new PakImporter(buffer);
    const hasMaps = importer.scanPaths().length > 0;
    if (!hasMaps && buffer.byteLength > maxPakBytes) throw Error('Choose an icon pack under 128 MB.');
    const pak = importer.pak;
    const entries = importer.fallbackMode ? [] : pak.listEntries();
    const mount = pak.mountPoint.replaceAll('\\', '/').replace(/^(\.\.\/)+/, '');
    const allowed = new Map([...paths].map(path => ['war/content/' + path.toLowerCase() + '.uasset', path]));
    const textures = new Map<string, T>();
    let totalPixels = 0, totalBytes = 0, skipped = 0;
    for (const entry of entries) {
        const path = allowed.get((mount + entry.path).replaceAll('\\', '/').toLowerCase());
        if (!path) continue;
        const bytes = Math.max(entry.size, entry.uncompressedSize);
        if (bytes > 8 * 1024 * 1024 || textures.has(path)) {
            skipped++;
            continue;
        }
        totalBytes += bytes;
        if (totalBytes > maxPakBytes) throw Error('The expanded icon pack is too large.');
        const image = decodeIcon(pak.readEntry(entry));
        if (!image) {
            skipped++;
            continue;
        }
        totalPixels += image.width * image.height;
        if (totalPixels > maxPixels) throw Error('The decoded icon pack is too large.');
        textures.set(path, await encode(image));
    }
    if (!textures.size && !hasMaps) throw Error(skipped ? 'Unsupported icon formats.' : 'No matching Foxhole icons or maps found.');
    return { textures, skipped, hasMaps };
}
