import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { shouldPublishRelease } from './check-published-release.mjs';

test('Planner publishing builds an independent remote package with scoped authority', async () => {
    const text = (await readFile(new URL('../../../.github/workflows/publish-planner.yml', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
    assert.match(text, /permissions:\s+contents: read/);
    assert.match(text, /^"on":\n  workflow_dispatch:\s*\npermissions:/m);
    assert.match(text, /prepare-authoring-consumer\.mjs/);
    assert.match(text, /prepare-catalog-input\.test\.mjs/);
    assert.match(text, /PLANNER_ROOT=\$RUNNER_TEMP\/planner-consumer\/extensions\/foxhole-planner/);
    assert.match(text, /NIXIE_FOXHOLE_ASSETS_ROOT=\$RUNNER_TEMP\/planner-consumer\/packages\/extensions\/foxhole\/public\/foxhole\/assets/);
    assert.match(text, /cp -R extensions\/foxhole-planner/);
    // Runner paths are available inside setup steps, not job-level env expressions.
    assert.doesNotMatch(text.split('    steps:')[0], /\$\{\{\s*runner\./);
    assert.match(text, />> \"\$GITHUB_ENV\"/);
    for (const step of ['lint', 'typecheck', 'build', 'pack', 'publish:extension']) assert.ok(text.includes('npm run ' + step));
    assert.match(text, /npm test/);
    assert.match(text, /prepare-publication-inputs\.mjs/);
    assert.match(text, /verify-publication-package\.mjs/);
    assert.match(text, /NIXIE_EXTENSION_PUBLISH_TOKEN: \$\{\{ secrets\.NIXIE_EXTENSION_PUBLISH_TOKEN \}\}/);
    assert.doesNotMatch(text, /SERVICE_ROLE|GITHUB_TOKEN|R2_ACCESS|R2_SECRET|nixie\/\.github|repository:.*jimdcunningham\/nixie\s/);
    const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    const sdkVersion = pkg.dependencies['@nixiejs/extension-sdk'];
    assert.match(sdkVersion, /^\d+\.\d+\.\d+$/);
    assert.equal(pkg.devDependencies['@nixiejs/extension-package'], sdkVersion);
    assert.match(pkg.scripts.pack, /^nixie-extension pack /);
    assert.match(pkg.scripts['publish:extension'], /^nixie-extension publish /);
});

test('only a new Planner release is published', async () => {
    const build = { extensionId: 'nixie.foxhole-planner', version: '0.5.0', packageHash: 'a'.repeat(64) };
    const registry = releases => async () => Response.json(releases);
    assert.equal(await shouldPublishRelease(build, registry([])), true);
    assert.equal(await shouldPublishRelease(build, registry([{
        version: build.version, packageSha256: build.packageHash,
    }])), false);
    await assert.rejects(shouldPublishRelease(build, registry([{
        version: build.version, packageSha256: 'b'.repeat(64),
    }])), /different package bytes/);
    await assert.rejects(shouldPublishRelease(build, async () => new Response(null, { status: 503 })), /HTTP 503/);
});
