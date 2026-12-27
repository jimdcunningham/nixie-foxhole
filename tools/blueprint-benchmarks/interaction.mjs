// Run only on a disposable import, after its first completed canvas sync.
// These are end-to-end Playwright latencies including actionability and UI work.
const canvas = 'canvas[role="application"][data-nixie-render-sync-count]';
const tree = '.nixie-scene-explorer__tree';
const position = 'input[aria-label="Position X"]';
const timeout = 12_000;
const elapsed = start => Math.round((performance.now() - start) * 10) / 10;

async function fit(page, result) {
    const button = page.locator('[title="Zoom to Fit"]:visible').first()
        .or(page.getByRole('button', { name: 'Zoom to Fit', exact: true }).first()).first();
    await button.waitFor({ timeout });
    const start = performance.now();
    await button.click({ timeout });
    // Scene fitting animates over 220 ms. Wait for the displayed zoom to
    // settle, including when the scene already fits or the value rounds.
    await page.waitForFunction(() => {
        const zoom = document.querySelector('.nixie-zoom-controls, [title="Reset Zoom"]');
        if (!zoom) return false;
        const value = zoom.textContent.trim();
        const state = window.__blueprintFit ??= { start: performance.now(), value, stable: 0 };
        state.stable = state.value === value ? state.stable + 1 : 0;
        state.value = value;
        if (performance.now() - state.start < 220 || state.stable < 3) return false;
        delete window.__blueprintFit;
        return true;
    }, null, { timeout });
    result.browserFitMs = elapsed(start);
}

async function select(page, result) {
    const scene = page.locator(tree).filter({ visible: true }).first();
    await scene.waitFor({ timeout });
    const field = page.locator(position + ':visible').first();
    const tried = new Set();
    // NxTree is virtualized. Expand live rows as needed and skip locked
    // nodes, layer headers, containers and connection-controlled positions.
    for (let count = 0; count < 20 && tried.size < 8; count++) {
        const leaves = scene.locator('[role="treeitem"][draggable="true"]:not([aria-expanded]):not([aria-level="1"])');
        const ids = await leaves.evaluateAll(rows => rows.map(row => row.closest('[data-nx-tree-id]')?.dataset.nxTreeId));
        const index = ids.findIndex(id => id && !tried.has(id));
        if (index < 0) {
            const expand = scene.getByRole('button', { name: 'Expand', exact: true }).first();
            if (!await expand.count()) break;
            await expand.click({ timeout });
            continue;
        }
        const id = ids[index];
        tried.add(id);
        const row = leaves.nth(index);
        const start = performance.now();
        await row.click({ timeout });
        await page.waitForFunction(({ tree, id }) => {
            const selected = document.querySelectorAll(tree + ' [role="treeitem"][aria-selected="true"]');
            return selected.length === 1 && selected[0].closest('[data-nx-tree-id]')?.dataset.nxTreeId === id;
        }, { tree, id }, { timeout });
        if (!await field.isVisible()) {
            const inspector = page.getByRole('button', { name: 'Inspector', exact: true }).first();
            if (await inspector.isVisible()) await inspector.click({ timeout });
        }
        await field.waitFor({ timeout: 3000 }).catch(() => {});
        if (!await field.isVisible() || !await field.isEnabled()) continue;
        const value = await field.inputValue({ timeout });
        if (value.trim() && Number.isFinite(Number(value))) {
            result.browserSelectMs = elapsed(start);
            return { field, original: Number(value), id };
        }
    }
    throw new Error('no movable leaf with an editable Position X');
}

async function waitForEdit(page, id, expected, revision) {
    await page.waitForFunction(({ tree, position, canvas, id, expected, revision }) => {
        const row = document.querySelector(tree + ' [role="treeitem"][aria-selected="true"]');
        const input = [...document.querySelectorAll(position)].find(element => element.getClientRects().length);
        const surface = [...document.querySelectorAll(canvas)].find(element => element.getClientRects().length);
        return row?.closest('[data-nx-tree-id]')?.dataset.nxTreeId === id
            && input?.value.trim() && Math.abs(Number(input.value) - expected) < 0.000001
            && Number(surface?.dataset.nixieRenderSyncCount) > revision;
    }, { tree, position, canvas, id, expected, revision }, { timeout });
}

export async function measureInteraction(page) {
    const result = {};
    const url = new URL(page.url());
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        || !/^\/project\/local-[\w-]+\/?$/.test(url.pathname)) {
        return { interactionError: 'expected a local offline project' };
    }
    let stage = 'fit';
    try {
        const surface = page.locator(canvas + ':visible').first();
        await surface.waitFor({ timeout });
        const sync = async () => Number(await surface.getAttribute('data-nixie-render-sync-count', { timeout }));
        await fit(page, result);
        stage = 'select';
        const { field, original, id } = await select(page, result);
        stage = 'move';
        await field.focus({ timeout });
        const beforeMove = await sync();
        const move = performance.now();
        await field.press('ArrowUp', { timeout });
        await page.keyboard.press('Enter');
        await field.blur({ timeout });
        await waitForEdit(page, id, original + 1, beforeMove);
        result.browserMoveMs = elapsed(move);
        stage = 'undo';
        // Route Ctrl+Z to the scene rather than the browser's text-input history.
        await surface.focus({ timeout });
        const beforeUndo = await sync();
        const undo = performance.now();
        await page.keyboard.press('Control+z');
        await waitForEdit(page, id, original, beforeUndo);
        result.browserUndoMs = elapsed(undo);
    } catch (error) {
        result.interactionError = stage + ': ' + String(error.message).split('\n')[0].slice(0, 160);
    }
    return result;
}
