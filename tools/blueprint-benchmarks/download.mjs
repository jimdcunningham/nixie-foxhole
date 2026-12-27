import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const maxBytes = 64 * 1024 * 1024;
export const digest = data => createHash('sha256').update(data).digest('hex');

export function archivePath(root, { id, version }) {
    if (!uuid.test(id) || !uuid.test(version)) throw new Error('Invalid blueprint ID or version');
    return join(root, 'raw', id + '-' + version + '.zip');
}

export function readPlan(root, entry) {
    const data = readFileSync(archivePath(root, entry));
    if (digest(data) !== entry.sha256) throw new Error('Archive does not match the pinned SHA-256');
    return data;
}

function writeAtomic(path, data) {
    const temp = path + '.' + process.pid + '.part';
    writeFileSync(temp, data);
    renameSync(temp, path);
}

async function request(url, headers = {}) {
    for (let i = 0; ; i++) {
        try {
            const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(45_000) });
            if (response.ok) return response;
            await response.body?.cancel();
            if (i >= 4 || (response.status < 500 && response.status !== 429)) {
                throw new Error('HTTP ' + response.status, { cause: 'terminal' });
            }
            await delay(Math.max(Number(response.headers.get('retry-after')) * 1000 || 0, 500 * 2 ** i));
        } catch (error) {
            if (error.cause === 'terminal' || i >= 4) throw error;
            await delay(500 * 2 ** i);
        }
    }
}

export async function catalog(origin, key, get = request) {
    const entries = new Map();
    let count;
    do {
        const params = new URLSearchParams({
            select: 'id,version,privacy,approved', game: 'eq.foxhole', privacy: 'eq.public',
            approved: 'eq.true', version: 'not.is.null', deleted_at: 'is.null',
            order: 'id.asc', limit: '250', offset: String(entries.size),
        });
        const response = await get(origin + '/rest/v1/blueprints?' + params, {
            apikey: key, Authorization: 'Bearer ' + key, Prefer: 'count=exact',
        });
        const size = Number(response.headers.get('content-range')?.split('/')[1]);
        if (!Number.isSafeInteger(size) || size < 1 || (count !== undefined && size !== count)) {
            throw new Error('Unavailable or unstable catalog size. Retry with a fresh snapshot.');
        }
        count = size;
        const rows = await response.json();
        if (!Array.isArray(rows) || !rows.length) throw new Error('Catalog page is empty');
        for (const { id, version, privacy, approved } of rows) {
            if (privacy !== 'public' || approved !== true || entries.has(id)) throw new Error('Unexpected catalog row');
            archivePath('.', { id, version });
            entries.set(id, { id, version });
        }
    } while (entries.size < count);
    if (entries.size !== count) throw new Error('Catalog changed during download');
    return [...entries.values()];
}

async function download(origin, root, entry) {
    const path = archivePath(root, entry);
    if (entry.sha256 && existsSync(path) && digest(readFileSync(path)) === entry.sha256) return;
    const res = await request(origin + '/storage/v1/object/public/blueprints/' + entry.id + '/versions/' + entry.version + '.zip');
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
        size += chunk.length;
        if (size > maxBytes) throw new Error('Archive exceeds 64 MiB');
        chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    if (data.length < 22 || data.readUInt32LE(0) !== 0x04034b50) throw new Error('Invalid ZIP signature');
    const sha256 = digest(data);
    if (entry.sha256 && sha256 !== entry.sha256) throw new Error('Remote bytes differ from pinned version');
    writeAtomic(path, data);
    Object.assign(entry, { bytes: size, sha256 });
}

async function main() {
    const key = process.env.NUXT_PUBLIC_SUPABASE_KEY;
    if (!process.argv[2] || !key) throw new Error('Supply a cache directory and the public Studio environment');
    const origin = new URL(process.env.NUXT_PUBLIC_SUPABASE_URL).origin;
    if (!origin.startsWith('https://')) throw new Error('Expected HTTPS');
    const root = resolve(process.argv[2]);
    mkdirSync(join(root, 'raw'), { recursive: true });
    const path = join(root, 'manifest.json');
    const current = await catalog(origin, key);
    const snapshot = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {
        origin, created: new Date().toISOString(), entries: current,
    };
    if (snapshot.origin !== origin) throw new Error('Wrong snapshot origin');
    const live = new Map(current.map(row => [row.id, row.version]));
    const save = () => writeAtomic(path, JSON.stringify(snapshot, null, 2) + '\n');
    save();
    let next = 0, done = 0, failed = 0;
    console.log('Public approved versions:', snapshot.entries.length);
    async function worker() {
        while (next < snapshot.entries.length) {
            const entry = snapshot.entries[next++];
            try {
                if (live.get(entry.id) !== entry.version) throw new Error('Version no longer listed');
                await download(origin, root, entry);
                delete entry.error;
            } catch (error) {
                entry.error = error.message;
                console.error(entry.id, entry.error);
                failed++;
            }
            if (++done % 25 === 0) {
                save();
                console.log(done, 'checked,', failed, 'failed');
            }
        }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
    save();
    console.log(done, 'checked,', failed, 'failed');
    if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
