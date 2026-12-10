import type { Renderer } from 'pixi.js';

interface WorldCatalogModelOptions {
    solidMap: boolean;
    renderer?: Renderer;
    onAsset(url: string): void;
    stripTextures(document: unknown): void;
}
interface WorldCatalogModelSource {
    /** The installing integration owns the renderer-specific model source. */
    source: unknown;
    release(): Promise<void>;
}
interface WorldCatalogModel {
    key: string;
    load(): Promise<WorldCatalogModelSource>;
}
export function configureWorldAssetLocations(value: { resolve(path: string): string; retain?(url: string): () => void; fetch(url: string, options?: RequestInit): Promise<Response>; catalogModel?(path: string, options: WorldCatalogModelOptions): WorldCatalogModel | undefined; } | null): void;
export function hasPinnedWorldAssets(): boolean;
export function resolveWorldAsset(baseUrl: string, path: string): string;
export function fetchWorldAsset(url: string | URL, options?: RequestInit): Promise<Response>;
export function retainWorldAsset(url: string | URL): () => void;
export function resolveWorldCatalogModel(path: string, options: WorldCatalogModelOptions): WorldCatalogModel | undefined;
