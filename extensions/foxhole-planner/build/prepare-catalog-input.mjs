import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {parseNixieProductCatalogV1} from '@nixiejs/extension-sdk/scene-v2';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const catalogPinPath = () => path.resolve(process.env.NIXIE_FOXHOLE_CATALOG_PIN_FILE?.trim() || fileURLToPath(new URL('../src/catalog-release-pin.json', import.meta.url)));
const defaultInput = fileURLToPath(new URL('../../../packages/extensions/foxhole/public/foxhole/assets/catalog.v1.json', import.meta.url));
export const catalogInputPath = () => process.env.NIXIE_FOXHOLE_CATALOG_FILE?.trim()
    || (process.env.NIXIE_FOXHOLE_ASSETS_ROOT?.trim() ? path.resolve(process.env.NIXIE_FOXHOLE_ASSETS_ROOT.trim(), 'catalog.v1.json') : defaultInput);
export const readCatalogPin = async () => JSON.parse(await fs.readFile(catalogPinPath(), 'utf8'));
export async function readCatalogReceipt(receipt, fetcher = fetch, maxBytes = 16 * 1024 ** 2) {
    const url = new URL(receipt.url);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.href !== receipt.url
        || !/^[a-f0-9]{64}$/.test(receipt.sha256) || !Number.isSafeInteger(receipt.byteLength) || receipt.byteLength < 1 || receipt.byteLength > maxBytes) throw Error('Invalid catalog input receipt');
    const response = await fetcher(url.href, {credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(60000)});
    if (!response.ok || !response.body) throw Error('Catalog input unavailable (' + response.status + ')');
    const chunks = []; let size = 0;
    for await (const chunk of response.body) { size += chunk.length; if (size > receipt.byteLength) throw Error('Catalog input exceeds receipt'); chunks.push(chunk); }
    const bytes = Buffer.concat(chunks);
    verifyCatalogInput(bytes, receipt);
    return bytes;
}
function matchesReceipt(bytes, receipt) {
    return bytes.length === receipt.byteLength && hash(bytes) === receipt.sha256;
}
export function verifyCatalogInput(bytes, receipt) {
    if (!matchesReceipt(bytes, receipt)) throw Error('Catalog input integrity mismatch');
}
export async function prepareCatalogInput({pin, output, localFile, fetcher = fetch, readOnly = false}) {
    if (pin.catalog.byteLength > 16 * 1024 ** 2) throw Error('Catalog input exceeds 16 MiB');
    const base = new URL(pin.baseUrl), location = new URL(pin.catalog.url);
    if (location.origin !== base.origin || !location.pathname.startsWith(base.pathname)) throw Error('Catalog input is outside its pinned origin/namespace');
    const existing = await fs.readFile(output).catch(error => {if (!readOnly && error.code === 'ENOENT') return null; throw error;});
    const reused = existing !== null && matchesReceipt(existing, pin.catalog);
    if (!reused && readOnly) throw Error('Explicit catalog input integrity mismatch: ' + output);
    const bytes = reused ? existing : localFile ? await fs.readFile(localFile) : await readCatalogReceipt(pin.catalog, fetcher);
    if (!reused && localFile) verifyCatalogInput(bytes, pin.catalog);
    const catalog = parseNixieProductCatalogV1(JSON.parse(bytes));
    if (catalog.releaseRoot && new URL(catalog.releaseRoot + 'catalog.v1.json', base).href !== location.href) throw Error('Catalog input does not belong to its pinned release');
    if (!reused) {
        await fs.mkdir(path.dirname(output), {recursive: true});
        const temporary = output + '.' + randomUUID() + '.tmp';
        try {await fs.writeFile(temporary, bytes, {flag: 'wx'}); await fs.rename(temporary, output);}
        finally {await fs.rm(temporary, {force: true});}
    }
    return {catalog, bytes, reused};
}
export async function loadPlannerCatalog() {
    const pin = await readCatalogPin();
    const output = catalogInputPath();
    // A supplied snapshot belongs to its producer. Only refresh our own cache.
    const readOnly = output !== defaultInput || Boolean(process.env.NIXIE_FOXHOLE_CATALOG_PIN_FILE?.trim());
    return {pin, inputFile: output, ...await prepareCatalogInput({pin, output, readOnly})};
}
async function run() {
    const {values} = parseArgs({options: {output: {type: 'string'}, local: {type: 'string'}, 'identity-only': {type: 'boolean'}}});
    const pin = await readCatalogPin();
    if (values['identity-only']) {console.log(JSON.stringify({catalog: pin.catalog})); return;}
    const output = path.resolve(values.output ?? defaultInput);
    const result = await prepareCatalogInput({pin, output, localFile: values.local});
    console.log(JSON.stringify({output, catalogBytes: result.bytes.length, reused: result.reused}));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await run();
