import type {NixieProductCatalogV1} from '@nixiejs/extension-sdk';

export function catalogPinPath(): string;
export function loadPlannerCatalog(): Promise<{
    pin: {baseUrl: string; catalog: {url: string; sha256: string; byteLength: number}};
    inputFile: string;
    catalog: NixieProductCatalogV1;
    bytes: Buffer;
    reused: boolean;
}>;
