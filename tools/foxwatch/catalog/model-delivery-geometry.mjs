import { createHash } from 'node:crypto';
import { brotliCompressSync, constants } from 'node:zlib';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const minRangeBytes = 4 * 1024;
const minPackBytes = 32 * 1024;
const maxPackBytes = 2 * 1024 * 1024;
const maxPacksPerGeometry = 6;
const estimateRequestBytes = 512;
export const modelBrotliOptions = {params:{[constants.BROTLI_PARAM_QUALITY]:5}};
const compressedSize = bytes => bytes.length > 1024 ? brotliCompressSync(bytes,modelBrotliOptions).length : bytes.length;

/** Find nonoverlapping embedded geometry views. Aliases are one candidate. */
function usefulSpans(spans, length) {
    const unique = new Map();
    for (const span of spans) {
        const { offset,byteLength } = span;
        if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(byteLength) || offset < 0 || byteLength < 0
            || offset + byteLength > length) throw Error('Invalid GLB geometry span');
        if (byteLength) unique.set(offset+':'+byteLength,span);
    }
    const ordered = [...unique.values()].sort((a,b) => a.offset-b.offset || a.byteLength-b.byteLength);
    return ordered.filter((span,index)=>{
        const prev=ordered[index-1], next=ordered[index+1];
        return span.byteLength>=minRangeBytes && (!prev || prev.offset+prev.byteLength<=span.offset)
            && (!next || span.offset+span.byteLength<=next.offset);
    });
}

/** Prefer complete geometry objects when externalization would penalize a cold load. */
export async function planSharedGeometry(models, readGeometry) {
    const usage = new Map();
    for (const [model,row] of models) {
        const bytes = await readGeometry(model);
        for (const span of usefulSpans(row.spans,bytes.length)) {
            const id = hash(bytes.subarray(span.offset,span.offset+span.byteLength));
            let needs = usage.get(id);
            if (!needs) usage.set(id,needs=new Map());
            let list = needs.get(model);
            if (!list) needs.set(model,list=[]);
            list.push(span);
        }
    }
    // Pack only data with exactly the same consumer set so a request never overfetches
    // chunks used exclusively by other models.
    const groups = new Map();
    for (const needs of usage.values()) if (needs.size >= 2) {
        const key = [...needs.keys()].sort().join(',');
        if (!groups.has(key)) groups.set(key,[]);
        groups.get(key).push(needs);
    }
    const patches = new Map(), packSizes = new Map();
    let readKey, readBytes;
    for (const chunks of groups.values()) {
        let list = [], size = 0;
        const writePack = async () => {
            if (size < minPackBytes) return;
            const bytes = Buffer.alloc(size);
            const refs = [];
            let cursor = 0;
            for (const needs of list) {
                const [model, [span]] = needs.entries().next().value;
                if (readKey!==model) {
                    readBytes=await readGeometry(model);
                    readKey=model;
                }
                readBytes.copy(bytes,cursor,span.offset,span.offset+span.byteLength);
                refs.push({ needs, sourceOffset:cursor });
                cursor += span.byteLength;
            }
            packSizes.set(bytes,compressedSize(bytes));
            for (const {needs,sourceOffset} of refs) for (const [model, spans] of needs) {
                if (!patches.has(model)) patches.set(model,[]);
                for (const span of spans) patches.get(model).push({...span,sourceOffset,pack:bytes});
            }
        };
        for (const needs of chunks) {
            const bytes = needs.values().next().value[0].byteLength;
            if (bytes > maxPackBytes) continue;
            if (size + bytes > maxPackBytes) { await writePack(); list=[];size=0; }
            list.push(needs);
            size += bytes;
        }
        await writePack();
    }
    const baseline = new Map();
    async function compressedWithPatches(model, rows) {
        const bytes = await readGeometry(model);
        if (!baseline.has(model)) baseline.set(model,compressedSize(bytes));
        const copy = Buffer.from(bytes);
        for (const {offset,sourceOffset,byteLength,pack} of rows) {
            if (!bytes.subarray(offset,offset+byteLength).equals(pack.subarray(sourceOffset,sourceOffset+byteLength))) {
                throw Error('Shared geometry changed a source view');
            }
            copy.fill(0,offset,offset+byteLength);
        }
        return compressedSize(copy);
    }
    const selected = new Map();
    for (const [model, rows] of patches) {
        const packs = [...new Set(rows.map(row => row.pack))];
        if (packs.length > maxPacksPerGeometry || rows.length > 128) continue;
        const wire = await compressedWithPatches(model,rows);
        const extra = packs.reduce((sum,key)=>sum+packSizes.get(key)+estimateRequestBytes,0);
        if (wire+extra <= baseline.get(model)*1.01+1024) selected.set(model,rows);
    }
    const counts = new Map();
    for (const rows of selected.values()) for (const pack of new Set(rows.map(row=>row.pack))) {
        counts.set(pack,(counts.get(pack)??0)+1);
    }
    let packedWire = 0, originalWire = 0;
    const used = new Set();
    for (const [model, rows] of selected) {
        const current = rows.filter(row => counts.get(row.pack)>=2).sort((a,b)=>a.offset-b.offset);
        if (!current.length) { selected.delete(model);continue; }
        const wire = await compressedWithPatches(model,current);
        selected.set(model,current);
        originalWire += baseline.get(model);
        packedWire += wire + current.length * 30;
        for (const row of current) used.add(row.pack);
    }
    packedWire += [...used].reduce((sum,key)=>sum+packSizes.get(key)+estimateRequestBytes,0);
    if (packedWire >= originalWire) return {patches:new Map()};
    return {patches:selected};
}
