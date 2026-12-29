import { hasFoxholeAssetLocations, resolveFoxholeAssetUrl } from './asset-locations.ts';
import {shallowRef} from 'vue';
import publishedFoxholeManifest from '../../../../public/foxhole/assets/manifest.v1.json' with { type: 'json' };
import { z } from 'zod';

import {
    createLocaleCandidates,
    DEFAULT_PUBLISHED_FOXHOLE_ASSETS_BASE_URL,
    foxholeManifestSchema,
    rebaseFoxholeManifestAssetUrls,

} from './manifest-schema.ts';
import type { FoxholeManifest } from './manifest-schema.ts';

export * from './manifest-schema.ts';

let selectedManifest: FoxholeManifest | null = null;
const manifestRevision = shallowRef(0);
const manifestCache = new Map<string, FoxholeManifest>();
const localizationBundleCache = new Map<string, Map<string, Record<string, string>>>();
const localizationBundleLoadCache = new Map<string, Promise<Record<string, string>>>();

function selectManifest(value: FoxholeManifest | null): void {
    selectedManifest = value;
    manifestCache.clear(); localizationBundleCache.clear(); localizationBundleLoadCache.clear();
    manifestRevision.value++;
}

/** Validate before activation. Keep the canonical copy private, including on reactivation. */
export function prepareFoxholeManifest(value: unknown): () => void {
    const manifest = foxholeManifestSchema.parse(value);
    return () => selectManifest(manifest);
}

export function installFoxholeManifest(value: unknown): void {
    if (value === null) selectManifest(null);
    else prepareFoxholeManifest(value)();
}

export function getFoxholeManifestRevision(): number {return manifestRevision.value;}

export function getFoxholeManifest(baseAssetsUrl: string): FoxholeManifest {
    void manifestRevision.value;
    const cacheKey = String(baseAssetsUrl ?? '').trim() || '/foxhole/assets/';
    const existing = manifestCache.get(cacheKey);
    if (existing) {
        return existing;
    }

    // A legacy import before extension startup needs only the bundled base.
    // Give that cache its own parsed copy. A later URL remap must start from
    // the original source, never from potentially edited caller data.
    let manifest: FoxholeManifest;
    if (!selectedManifest && cacheKey === DEFAULT_PUBLISHED_FOXHOLE_ASSETS_BASE_URL && !hasFoxholeAssetLocations()) {
        manifest = foxholeManifestSchema.parse(publishedFoxholeManifest);
    } else {
        selectedManifest ??= foxholeManifestSchema.parse(publishedFoxholeManifest);
        manifest = rebaseFoxholeManifestAssetUrls(
            selectedManifest,
            DEFAULT_PUBLISHED_FOXHOLE_ASSETS_BASE_URL,
            cacheKey,
        );
    }
    manifestCache.set(cacheKey, manifest);
    seedLocalizationBundleCache(cacheKey, manifest);
    return manifest;
}

function seedLocalizationBundleCache(baseAssetsUrl: string, manifest: FoxholeManifest): void {
    const cacheKey = String(baseAssetsUrl ?? '').trim() || '/foxhole/assets/';
    const existing = localizationBundleCache.get(cacheKey) ?? new Map<string, Record<string, string>>();
    for (const bundle of manifest.localizations) {
        existing.set(bundle.locale.toLowerCase(), bundle.strings);
    }
    localizationBundleCache.set(cacheKey, existing);
}

function getLocalizationBundleCache(baseAssetsUrl: string): Map<string, Record<string, string>> {
    const cacheKey = String(baseAssetsUrl ?? '').trim() || '/foxhole/assets/';
    const existing = localizationBundleCache.get(cacheKey);
    if (existing) {
        return existing;
    }

    const manifest = getFoxholeManifest(cacheKey);
    seedLocalizationBundleCache(cacheKey, manifest);
    return localizationBundleCache.get(cacheKey) ?? new Map<string, Record<string, string>>();
}

function createLocalizationLoadCacheKey(baseAssetsUrl: string, locale: string): string {
    return `${String(baseAssetsUrl ?? '').trim() || '/foxhole/assets/'}|${locale.toLowerCase()}`;
}

function resolveFoxholeLocalizationFileUrl(
    manifest: FoxholeManifest,
    baseAssetsUrl: string,
    locale: string,
): string | null {
    const normalizedLocale = String(locale ?? '').trim().toLowerCase();
    if (!normalizedLocale) {
        return null;
    }

    const file = manifest.localizationIndex?.files?.[normalizedLocale];
    if (!file) {
        return null;
    }

    const url = /^https?:\/\//i.test(file) || file.startsWith('/')
        ? file
        : `${String(baseAssetsUrl ?? '').trim() || '/foxhole/assets/'}${file.replace(/^\/+/, '')}`;
    return resolveFoxholeAssetUrl(url, baseAssetsUrl);
}

async function fetchFoxholeLocalizationBundle(url: string): Promise<Record<string, string>> {
    const response = await fetch(url, { headers: { accept: 'application/json' } });
    if (!response.ok) {
        throw new Error(`Failed to load Foxhole localization bundle: ${response.status} ${response.statusText}`);
    }

    const payload = await response.json();
    return z.record(z.string(), z.string()).parse(payload);
}

export function getFoxholeManifestLocalizationMap(baseAssetsUrl: string, locale = 'en'): Record<string, string> {
    const manifest = getFoxholeManifest(baseAssetsUrl);
    const bundlesByLocale = getLocalizationBundleCache(baseAssetsUrl);

    for (const candidate of createLocaleCandidates(locale)) {
        const bundle = bundlesByLocale.get(candidate);
        if (bundle) {
            return bundle;
        }
    }

    return bundlesByLocale.get('en') ?? {};
}

export async function loadFoxholeManifestLocalizationMap(baseAssetsUrl: string, locale = 'en'): Promise<Record<string, string>> {
    const manifest = getFoxholeManifest(baseAssetsUrl);
    const bundlesByLocale = getLocalizationBundleCache(baseAssetsUrl);

    for (const candidate of createLocaleCandidates(locale)) {
        const existing = bundlesByLocale.get(candidate);
        if (existing) {
            return existing;
        }

        const url = resolveFoxholeLocalizationFileUrl(manifest, baseAssetsUrl, candidate);
        if (!url) {
            continue;
        }

        const loadCacheKey = createLocalizationLoadCacheKey(baseAssetsUrl, candidate);
        const pending = localizationBundleLoadCache.get(loadCacheKey)
            ?? fetchFoxholeLocalizationBundle(url)
                .then(bundle => {
                    bundlesByLocale.set(candidate, bundle);
                    return bundle;
                })
                .finally(() => {
                    if (localizationBundleLoadCache.get(loadCacheKey) === pending) localizationBundleLoadCache.delete(loadCacheKey);
                });
        localizationBundleLoadCache.set(loadCacheKey, pending);

        try {
            return await pending;
        } catch {
            // Fall back to the next candidate, then to English below.
        }
    }

    return bundlesByLocale.get('en') ?? {};
}
