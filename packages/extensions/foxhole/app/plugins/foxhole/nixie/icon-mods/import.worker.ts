import { digest } from '../map/mod-stack.ts';
import { extractIconMod } from './decode.ts';

self.onmessage = async ({ data }: MessageEvent<{ file: File; paths: Set<string> }>) => {
    try {
        const buffer = await data.file.arrayBuffer();
        const result = await extractIconMod(buffer, data.paths, async ({ width, height, pixels }) => {
            const canvas = new OffscreenCanvas(width, height);
            const context = canvas.getContext('2d');
            if (!context) throw Error('Image conversion unavailable.');
            context.putImageData(new ImageData(pixels, width, height), 0, 0);
            return canvas.convertToBlob({ type: 'image/png' });
        });
        const id = result.textures.size ? await digest(buffer) : undefined;
        const map = result.hasMaps ? buffer : undefined;
        self.postMessage({ id, textures: result.textures, skipped: result.skipped, map }, { transfer: map ? [map] : [] });
    } catch (error) {
        self.postMessage({ error: error instanceof Error ? error.message : 'Unable to read this mod.' });
    }
};
