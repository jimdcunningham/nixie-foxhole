export function decodePlannerCatalog<T extends {products: {id: string; data?: unknown}[]; data?: unknown}>(catalog: T, digest: string): T;
