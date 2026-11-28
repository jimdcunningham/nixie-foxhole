import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const repositoryRoot = resolve(import.meta.dirname, '..', '..');
const maxEmbedDescriptionLength = 4_000;

function trim(value, limit) {
    const text = String(value ?? '').trim();
    return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

function escapeMarkdown(value) {
    return String(value ?? '').replace(/([\\`*_[\]<>])/g, '\\$1');
}

function requireNixieWebhook(name) {
    const webhook = process.env[name]?.trim();
    if (!webhook) {
        throw new Error(`Missing required environment variable: ${name}`);
    }
    return webhook;
}

function nixiePayload(embed) {
    const presentation = embed.nixie ?? {};
    return {
        embed: {
            title: presentation.title ?? embed.title,
            icon: presentation.icon,
            headerMeta: presentation.headerMeta,
            description: embed.description,
            url: embed.url,
            color: typeof embed.color === 'number' ? `#${embed.color.toString(16).padStart(6, '0').toUpperCase()}` : embed.color,
            fields: embed.fields,
            footer: embed.footer?.text,
            footerMeta: presentation.footerMeta,
            timestamp: embed.timestamp,
        },
    };
}

function retryableWebhookStatus(status) {
    return status === 408 || status === 425 || status === 429 || status >= 500;
}

function validateNixieWebhook(destination) {
    const parsed = new URL(destination.url);
    const nativeFunctionPath = /^\/functions\/v1\/webhooks\/[^/]+\/[^/]+\/?$/.test(parsed.pathname);
    const supportedHost = parsed.hostname === 'api.nixiejs.com'
        || parsed.hostname.endsWith('.supabase.co');
    if (parsed.protocol !== 'https:' || !supportedHost || !nativeFunctionPath) {
        throw new Error(`${destination.environmentName} must be an HTTPS Nixie webhook URL.`);
    }
}

async function postDestination(destination) {
    const attempts = 4;
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
            const response = await fetch(destination.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { 'content-type': 'application/json', ...destination.headers }, body: JSON.stringify(destination.payload) });
            if (response.ok) {
                return;
            }
            lastError = new Error(`${destination.name} webhook returned HTTP ${response.status}.`);
            if (!retryableWebhookStatus(response.status)) {
                throw lastError;
            }
        } catch (error) {
            lastError = new Error('Nixie webhook request failed or timed out.');
            if (attempt >= attempts) {
                throw lastError;
            }
        }
        await new Promise(resolveDelay => setTimeout(resolveDelay, 500 * (2 ** (attempt - 1))));
    }
    throw lastError;
}

async function postNotification(environmentName, embed, idempotencyKey) {
    const destination = { name: 'Nixie', environmentName, url: requireNixieWebhook(environmentName), payload: nixiePayload(embed), headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : {} };
    validateNixieWebhook(destination);
    if (process.argv.includes('--dry-run')) {
        process.stdout.write(`${destination.name}: ${JSON.stringify(destination.payload, null, 2)}\n`);
        return;
    }
    await postDestination(destination);
}

function pushedCommitCount(event) {
    const { before, after } = event;
    if (![before, after].every(sha => typeof sha === 'string' && /^[a-f0-9]{40}$/.test(sha))) {
        throw new Error('Push notifications require valid before and after commit revisions.');
    }
    const zero = '0'.repeat(40);
    if (after === zero) return 0;
    const git = args => execFileSync('git', args, {
        cwd: process.env.GITHUB_WORKSPACE || repositoryRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    if (git(['rev-parse', '--is-shallow-repository']) !== 'false') {
        throw new Error('Push notifications require a full-history checkout (fetch-depth: 0).');
    }
    for (const sha of [before, after].filter(sha => sha !== zero)) {
        try {
            git(['cat-file', '-e', `${sha}^{commit}`]);
        } catch {
            // A force push can leave the previous tip outside the fetched branches.
            git(['fetch', '--no-tags', 'origin', sha]);
        }
    }
    const count = Number(git(['rev-list', '--count', before === zero ? after : `${before}..${after}`, '--']));
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('Could not count the pushed commit range.');
    return count;
}

async function notifyCommit() {
    const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, 'utf8'));
    const commits = Array.isArray(event.commits) ? event.commits : [];
    const branch = String(event.ref ?? '').replace('refs/heads/', '') || 'main';
    const commitCount = pushedCommitCount(event);
    const repositoryUrl = event.repository?.html_url
        ?? (process.env.GITHUB_SERVER_URL && `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}`);
    const lines = commits.slice(0, 10).map(commit => {
        const sha = escapeMarkdown(String(commit.id ?? '').slice(0, 7));
        const message = escapeMarkdown(trim(String(commit.message ?? '').split('\n')[0], 150));
        const url = commit.url ?? `${repositoryUrl}/commit/${commit.id}`;
        return ['[`', sha, '`](', url, ') ', message].join('');
    });
    if (commitCount > lines.length) {
        lines.push(`…and ${commitCount - lines.length} more`);
    }

    await postNotification('NIXIE_COMMITS_WEBHOOK_URL', {
        title: `${commitCount} commit${commitCount === 1 ? '' : 's'} landed on ${branch}`,
        url: event.compare ?? repositoryUrl,
        description: trim(lines.join('\n') || 'A new commit was pushed.', maxEmbedDescriptionLength),
        color: 0x4C8BF5,
        footer: { text: event.repository?.full_name ?? process.env.GITHUB_REPOSITORY ?? 'Nixie' },
        timestamp: new Date().toISOString(),
        nixie: {
            title: `Push to ${branch}`,
            icon: 'branch',
            headerMeta: `${commitCount} commit${commitCount === 1 ? '' : 's'}`,
            footerMeta: branch,
        },
    }, `push:${event.repository?.full_name ?? process.env.GITHUB_REPOSITORY ?? 'repository'}:${event.after ?? event.compare ?? commits.at(-1)?.id ?? 'unknown'}`);
}

await notifyCommit();
