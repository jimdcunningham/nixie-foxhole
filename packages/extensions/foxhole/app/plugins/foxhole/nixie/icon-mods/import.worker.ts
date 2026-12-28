import { extractIconMod } from './decode.ts';

self.onmessage = async ({ data }: MessageEvent<{ file: File; paths: Set<string> }>) => {
    try {
        const buffer = await data.file.arrayBuffer();
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
        const id = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
        const result = await extractIconMod(buffer, data.paths, async ({ width, height, pixels }) => {
            const canvas = new OffscreenCanvas(width, height);
            const context = canvas.getContext('2d');
            if (!context) throw Error('Image conversion unavailable.');
            context.putImageData(new ImageData(pixels, width, height), 0, 0);
            return canvas.convertToBlob({ type: 'image/png' });
        });
        self.postMessage({ id, ...result });
    } catch (error) {
        self.postMessage({ error: error instanceof Error ? error.message : 'Unable to read this icon pack.' });
    }
};
