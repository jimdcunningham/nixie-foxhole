export function buildRuntimeCatalog(source: Buffer): {
    bytes: Buffer;
    entities: ReturnType<typeof import('./catalog-entities.ts').createFoxholeCatalogEntities>;
    localeModules: Map<string, Buffer>;
    receipt: { sha256: string; byteLength: number };
};
