import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [input, output, browser, audit] = process.argv.slice(2);
if (!input || !output || process.argv.length > 6 || [input, browser, audit].filter(Boolean).some(path => resolve(path) === resolve(output))) {
    throw new Error('Usage: node report.mjs <results.ndjson> <report.html> [browser.ndjson] [diagnostics.ndjson]');
}

// A resumed benchmark can append another result for a plan. Only the latest run counts.
function readResults(filename) {
    const plans = new Map();
    const lines = readFileSync(filename, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
    for (const [i, line] of lines.entries()) {
        if (!line.trim()) continue;
        try {
            const plan = JSON.parse(line);
            if (typeof plan?.id !== 'string' || !plan.id.trim()) throw new Error();
            plans.set(plan.id, plan);
        } catch {
            throw new Error(`Invalid result or missing id in ${filename} at line ${i + 1}`);
        }
    }
    return plans;
}

const metaFile = input + '.json';
const config = existsSync(metaFile) ? JSON.parse(readFileSync(metaFile, 'utf8')).config : null;
const results = readResults(input);
const sessions = browser ? readResults(browser) : new Map();
const tested = new Set();
for (const plan of sessions.values()) {
    const original = results.get(plan.id);
    if (!original || ['sha256', 'version'].some(k => plan[k] !== original[k])) {
        throw new Error('Browser result does not match this corpus snapshot');
    }
    tested.add(plan.id);
    plan.sourceEntities ??= original.sourceEntities;
}

const checks = audit ? readResults(audit) : results;
if (audit && existsSync(audit + '.json')) {
    const other = JSON.parse(readFileSync(audit + '.json', 'utf8')).config;
    if (config && ['manifest', 'studio', 'planner', 'sceneFormat'].some(k => config[k] !== other[k])) {
        throw new Error('The diagnostic pass must use the same snapshot and builds');
    }
}
for (const row of checks.values()) {
    const original = results.get(row.id);
    if (!original || row.sha256 !== original.sha256 || row.version !== original.version) {
        throw new Error('Diagnostic result does not match this corpus snapshot');
    }
    if (audit && ['nativeHash', 'positionHash'].some(key => original[key] && row[key] && original[key] !== row[key])) {
        throw new Error(`Diagnostic scene mismatch for ${row.id}`);
    }
    for (const key of ['placementMs', 'placementWarnings', 'unsupported', 'overlapping', 'renderErrors', 'renderChecked', 'moveLoadCalls', 'undoLoadCalls']) {
        if (Number.isFinite(row[key])) original[key] = row[key];
    }
}

function diagnostics() {
    const all = [...checks.values()];
    const traced = all.filter(r => Number.isInteger(r.moveLoadCalls) && Number.isInteger(r.undoLoadCalls));
    const checked = all.filter(r => Number.isInteger(r.renderChecked));
    if (!checked.length && !traced.length) return '';
    const groups = new Map();
    for (const row of checked) {
        for (const item of row.renderFailures ?? []) {
            const key = JSON.stringify([item.assetId, item.failure]);
            if (!groups.has(key)) groups.set(key, { ...item, count: 0, ids: [] });
            const group = groups.get(key);
            group.ids.push(row.id);
            if (!group.example || row.sourceEntities < group.example.sourceEntities) group.example = row;
            group.count += item.count;
        }
    }
    const rows = [...groups.values()].sort((a, b) => b.count - a.count).map(g =>
        `<tr><th scope="row">${escape(g.assetId)}</th><td>${escape(g.failure)}</td><td>${g.ids.length}</td>
        <td>${format(g.count)}</td><td><button type="button" class="inspect" data-id="${escape(g.example.id).replaceAll('"', '&quot;')}">${escape(g.example.id.slice(0, 8))}</button></td></tr>`);
    const placed = checked.filter(row => Number.isInteger(row.placementWarnings));
    const failed = checked.filter(r => r.renderErrors > 0).length;
    const total = key => checked.reduce((sum, r) => sum + (r[key] ?? 0), 0).toLocaleString('en-US');
    return `<section id="checks"><h2>Planner render checks and edit traces</h2>
        ${placed.length ? `<h3>Structural placement</h3><p>${total('placementWarnings')} entities flagged in ${placed.filter(r => r.placementWarnings).length} of ${placed.length} plans.
        ${total('unsupported')} lack foundation support and ${total('overlapping')} overlap another placement. An entity can have both warnings.
        Terrain and live resource sites were not loaded. See the diagnostic NDJSON for IDs and collision peers.</p>` : ''}
        ${checked.length ? `<p>Planner produced ${total('renderErrors')} failures in ${total('renderChecked')} renderer requests across ${checked.length} plans.
        The check uses Studio contexts and the SDK validator at default settings. It excludes the browser, texture loading and Pixi.</p>
        <div class="stats"><span><b class="${failed ? 'warn' : ''}">${failed}</b> affected plans</span><span><b>${checked.length - failed}</b> without render errors</span></div>
        ${rows.length ? `<div class="scroll"><table><thead><tr><th>Asset ID</th><th>SDK result</th><th>Plans</th><th>Occurrences</th><th>Smallest plan ID</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>` : ''}` : ''}
        ${traced.length ? `<p>Of ${traced.length} verified edits, ${traced.filter(r => r.moveLoadCalls > 0).length} moves and ${traced.filter(r => r.undoLoadCalls > 0).length} undos called the full editor load method. The trace counts calls after the initial open.</p>` : ''}
        </section>`;
}

const directScene = config?.sceneFormat === 'direct-scene-v2'
    || (!config?.sceneFormat && [...results.values()].some(row => Number.isFinite(row.seedMs)));
const nodeMetrics = {
    importMs: ['Import', 'Decode the archive and build legacy board snapshots'],
    conversionMs: ['Convert', 'Build Scene V2 layers and entities and compact catalog data'],
    ...(directScene ? {
        seedMs: ['Initial save', 'Create the native scene file and encode the initial Yjs update'],
    } : {
        firstWriteMs: ['First write', 'Create the converted scene in the project'],
        saveMs: ['Save', 'Encode the full scene project as a Yjs update'],
    }),
    reloadMs: ['Reload', 'Restore the Yjs document and project session from the update'],
    readyMs: ['Open', 'Prepare the editable scene with transforms and catalog data'],
    selectMs: ['Select', 'Select one movable entity'],
    moveMs: ['Move', 'Commit a one-unit move in the editor runtime'],
    undoMs: ['Undo', 'Undo the move and verify restoration'],
};
const browserMetrics = {
    browserImportMs: ['Import', 'From the project picker to the first complete canvas render'],
    browserReloadMs: ['Reload', 'From page reload to the first complete canvas render'],
    browserFitMs: ['Fit', 'Zoom to fit the plan'],
    browserSelectMs: ['Select', 'Select a scene object and wait for its position control'],
    browserMoveMs: ['Move', 'Change X in the inspector and wait for the canvas to update'],
    browserUndoMs: ['Undo', 'Undo the edit and verify the original position'],
};
const browserDetails = {
    browserImportPrepared: 'Expected', browserImportRendered: 'Import visuals', browserReloadRendered: 'Reload visuals',
    browserImportIncompleteMs: 'Partial import ms', browserReloadIncompleteMs: 'Partial reload ms',
    browserPickerMs: 'Picker ms', browserImportLoadMs: 'Import populate ms', browserImportRenderMs: 'Import render ms',
    browserReloadLoadMs: 'Reload populate ms', browserReloadRenderMs: 'Reload render ms',
    browserImportLongestTaskMs: 'Import longest task ms', browserReloadLongestTaskMs: 'Reload longest task ms',
    browserImportHeapMiB: 'Import heap MiB', browserReloadHeapMiB: 'Reload heap MiB',
    assetHits: 'Asset hits', assetMisses: 'Asset misses', pageErrors: 'Page errors',
};
const counts = { placementWarnings: 'Placement warnings', unsupported: 'Unsupported', overlapping: 'Overlapping', placementMs: 'Placement ms',
    renderChecked: 'Render checks', renderErrors: 'Render errors',
    moveLoadCalls: 'Loads on move', undoLoadCalls: 'Loads on undo', sourceEntities: 'Source', snapshots: 'Snapshots', entities: 'Scene', layers: 'Layers',
    buildings: 'Buildings', distinctBuildings: 'Building types', catalogAssets: 'Catalog placements',
    connectionEntries: 'Connection entries', warnings: 'Upgrade warnings', pendingImages: 'Pending images',
    skipped: 'Skipped', conversionIssues: 'Conversion issues', unresolvedBuildings: 'Unknown buildings',
    unresolvedImages: 'Unknown images', socketFindings: 'Socket findings' };
const sizes = { bytes: 'ZIP KiB', savedBytes: 'Save KiB', editedBytes: 'Edit KiB' };
const bands = [[0, 50], [50, 200], [200, 500], [500, 1000], [1000, Infinity]];
const valid = n => Number.isFinite(n) && n >= 0;
const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const format = n => !valid(n) ? '—' : n > 0 && n < 0.01 ? '&lt;0.01' : n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const samples = (rows, key) => rows.map(row => row[key]).filter(valid).sort((a, b) => a - b);
function median(values) {
    const n = values.length;
    return n ? (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2 : null;
}

function status(plan, metrics) {
    if (plan.error || plan.assetMisses > 0 || plan.pageErrors > 0) return 'Failed';
    if (plan.interactionError) return 'Edit failed';
    if (!Object.keys(metrics).every(key => valid(plan[key]))) return 'Partial';
    return 'Complete';
}

function summary(rows, metrics, prefix) {
    const groups = bands.map(([start, end]) => rows.filter(r => valid(r.sourceEntities)
        && r.sourceEntities >= start && r.sourceEntities < end));
    const labels = bands.map(([start, end]) => Number.isFinite(end) ? `${start}–${end - 1}` : `${start}+`);
    const stages = Object.entries(metrics).map(([key, [name, description]]) => {
        const times = samples(rows, key);
        const p95 = times[Math.ceil(times.length * 0.95) - 1];
        const peak = times.at(-1);
        const index = valid(peak) ? rows.findIndex(r => r[key] === peak) : -1;
        const peakLink = index < 0 ? '—' : `<a href="#${prefix}-${index}">${escape(rows[index].id.slice(0, 8))}</a>`;
        const cells = groups.map(group => samples(group, key));
        const max = Math.max(...cells.map(v => median(v) ?? 0));
        const medians = cells.map(values => {
            const value = median(values);
            const opacity = max && valid(value) ? 0.32 * value / max : 0;
            return `<td title="${values.length} measured" style="background:rgb(42 191 223 / ${opacity})">${format(value)}</td>`;
        });
        return `<tr><th scope="row" title="${description}">${name}</th><td>${times.length}</td><td>${format(median(times))}</td>
            <td>${format(p95)}</td><td>${format(peak)}</td><td>${peakLink}</td>${medians.join('')}</tr>`;
    });
    return `<div class="scroll" tabindex="0" aria-label="Stage timings">
        <table><thead><tr><th colspan="6">Stage timings · ms</th><th colspan="${labels.length}">Median by source entity count · ms</th></tr>
        <tr><th>Stage</th><th>Measured</th><th>Median</th><th>P95</th><th>Max</th><th>Max ID</th>
        ${labels.map((label, i) => `<th>${label} <span>(${groups[i].length})</span></th>`).join('')}</tr></thead><tbody>${stages.join('')}</tbody></table></div>
        <details><summary>How to read these timings</summary><p>Only measured values count, including completed stages from partial or failed runs.
        A dash means no measurement. P95 uses the nearest rank and often equals the maximum in small samples.
        Brighter cells show higher medians within the same row. Column headings count plans. Hover for the number measured for each stage. Plans without a source count appear only in the overall summary.</p>
        <dl>${Object.values(metrics).map(([name, text]) => `<dt>${name}</dt><dd>${text}</dd>`).join('')}</dl></details>`;
}

function detail(rows, metrics, prefix) {
    const fields = {
        sourceEntities: 'Source',
        ...Object.fromEntries(Object.entries(metrics).map(([k, [label]]) => [k, label])),
        ...(prefix === 'node' ? { ...counts, ...sizes } : browserDetails),
    };
    const keys = Object.keys(fields).filter(k => prefix === 'browser' || k in metrics || k === 'sourceEntities' || rows.some(row => valid(row[k])));
    const extra = keys.length > 1 + Object.keys(metrics).length;
    const body = rows.map((plan, i) => {
        const state = status(plan, metrics);
        const values = keys.map(key => {
            const value = plan[key];
            const label = key in sizes && valid(value) ? value / 1024 : value;
            return valid(value) ? `<td data-value="${value}">${format(label)}</td>` : '<td>—</td>';
        });
        const fault = /^(archive|import|scene|reload|fit|select|move|undo|open|picker|project|interaction|verify):/.exec(plan.error || plan.interactionError);
        return `<tr id="${prefix}-${i}" data-state="${state}"${tested.has(plan.id) ? ' data-tested' : ''}${plan.renderErrors ? ' data-broken' : ''}><th scope="row"><code>${escape(plan.id)}</code></th>
            <td>${state}${fault ? ' · ' + fault[1] : plan.assetMisses > 0 ? ' · asset' : plan.pageErrors > 0 ? ' · page' : ''}</td>${values.join('')}</tr>`;
    });
    const columns = ['Blueprint ID', 'Status', ...keys.map(key => fields[key])].map(label => `<th scope="col">${label}</th>`);
    return `<div class="controls" hidden><input type="search" placeholder="Find a blueprint ID" aria-label="Find a blueprint ID">
        <select aria-label="Filter by status"><option value="">All results</option><option>Complete</option><option>Partial</option>
        <option>Failed</option><option>Edit failed</option></select>
        ${prefix === 'node' && tested.size ? '<label><input class="tested" type="checkbox"> Browser plans only</label>' : ''}
        ${prefix === 'node' && rows.some(r => r.renderErrors) ? '<label><input class="broken" type="checkbox"> Render errors only</label>' : ''}
        ${extra ? `<label><input class="toggle" type="checkbox"> ${prefix === 'node' ? 'Include import and storage details' : 'Include rendering, heap and asset details'}</label>` : ''}
        <output></output></div>
        <div class="scroll data" tabindex="0" aria-label="Individual plan measurements">
        <table><thead><tr>${columns.join('')}</tr></thead><tbody>${body.join('')}</tbody></table></div>`;
}

function panel(id, heading, plans, metrics, note) {
    const rows = [...plans.values()].sort((a, b) => (b.sourceEntities ?? -1) - (a.sourceEntities ?? -1));
    const states = rows.map(r => status(r, metrics));
    const complete = states.filter(s => s === 'Complete').length;
    const partial = states.filter(s => s === 'Partial').length;
    const failed = rows.length - complete - partial;
    return `<section id="${id}"><h2>${heading}</h2><p>${note}</p>
        <div class="stats"><span><b>${rows.length}</b> ${rows.length === 1 ? 'plan' : 'plans'}</span><span><b>${complete}</b> complete</span>
        <span><b>${partial}</b> partial</span><span><b class="${failed ? 'warn' : ''}">${failed}</b> with errors</span></div>
        ${rows.length ? summary(rows, metrics, id) + detail(rows, metrics, id) : '<p>No results available.</p>'}</section>`;
}

// Enhancement only. Both tables are usable when opened with scripts disabled.
function enhance() {
    // The same filters drive the table and plot. Read from numeric cells so
    // missing measurements never appear as zero-latency samples.
    function scatter(section, rows, headers) {
        if (section.id !== 'node' || rows.length < 4 || !headers.some(h => h.textContent === 'Open')) return () => {};
        const holder = document.createElement('div');
        holder.className = 'scatter';
        const toolbar = document.createElement('div');
        toolbar.className = 'axes';
        const axis = (label, keys) => {
            const wrap = document.createElement('label');
            wrap.append(label + ' ');
            const select = document.createElement('select');
            for (const title of keys) {
                const index = headers.findIndex(header => header.textContent === title);
                if (index !== -1) select.add(new Option(title, index));
            }
            wrap.append(select);
            toolbar.append(wrap);
            return select;
        };
        const y = axis('Time in ms', ['Open', 'Undo', 'Move', 'Import', 'Convert', 'Initial save', 'First write', 'Reload', 'Save']);
        const x = axis('Group by', ['Source', 'Building types', 'Connection entries', 'ZIP KiB', 'Save KiB']);
        const hint = document.createElement('output');
        toolbar.append(hint);
        const chart = document.createElement('canvas');
        chart.setAttribute('aria-label', 'Timings by plan. Select a point to see the matching row below.');
        holder.append(toolbar, chart);
        section.querySelector('.data').before(holder);
        let points = [];
        function draw() {
            const w = chart.clientWidth, h = 210, dpi = window.devicePixelRatio;
            chart.width = w * dpi;
            chart.height = h * dpi;
            const c = chart.getContext('2d');
            c.scale(dpi, dpi);
            points = rows.filter(r => !r.hidden).map(row => ({
                row, x: Number(row.cells[x.value].dataset.value) / (x.selectedOptions[0].text.endsWith('KiB') ? 1024 : 1), y: Number(row.cells[y.value].dataset.value),
            })).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y) && p.x > 0 && p.y > 0);
            hint.value = points.length + ' plans with positive values · logarithmic axes · select a point to locate its row';
            if (!points.length) return;
            const map = (key, start, end) => {
                const a = Math.min(...points.map(p => p[key]));
                const b = Math.max(...points.map(p => p[key]));
                const step = Math.floor(Math.log10(b));
                const ticks = [];
                for (let i = Math.floor(Math.log10(a)); i <= step + 1; i++) ticks.push(10 ** i);
                const low = Math.log10(ticks[0] || 0.001);
                const scale = n => start + (end - start) * (Math.log10(Math.max(n, 10 ** low)) - low) / (step + 1 - low);
                c.textAlign = key === 'x' ? 'center' : 'right';
                for (const tick of ticks) {
                    const pos = scale(tick), horizontal = key === 'y';
                    c.fillStyle = '#32393c';
                    if (horizontal) c.fillRect(52, pos, w - 80, 1);
                    else c.fillRect(pos, 14, 1, h - 42);
                    c.fillStyle = '#adbec6';
                    c.fillText(tick.toLocaleString('en-US', {maximumFractionDigits: 4}), horizontal ? 45 : pos, horizontal ? pos + 4 : h - 9);
                }
                return scale;
            };
            c.font = '12px system-ui';
            const cx = map('x', 52, w - 28), cy = map('y', h - 28, 14);
            for (const p of points) {
                p.cx = cx(p.x); p.cy = cy(p.y);
                c.fillStyle = 'rgba(113,212,236,0.62)';
                c.beginPath(); c.arc(p.cx, p.cy, 2.5, 0, Math.PI * 2); c.fill();
            }
        }
        function nearest(e) {
            let distance = 9, best;
            for (const point of points) {
                const d = Math.hypot(e.offsetX - point.cx, e.offsetY - point.cy);
                if (d < distance) { best = point; distance = d; }
            }
            return best;
        }
        chart.onmousemove = e => {
            const p = nearest(e);
            chart.style.cursor = p ? 'pointer' : 'crosshair';
            if (p) hint.value = p.row.cells[0].textContent.slice(0, 8) + ' · ' + x.selectedOptions[0].text + ' ' + Number(p.x.toFixed(2)) + ' · ' + p.y + ' ms';
        };
        chart.onclick = e => { const p = nearest(e); if (p) location.hash = p.row.id; };
        x.onchange = y.onchange = draw;
        new ResizeObserver(draw).observe(holder);
        return draw;
    }


    for (const section of document.querySelectorAll('section')) {
        const controls = section.querySelector('.controls');
        if (!controls) continue;
        controls.hidden = false;
        const search = controls.querySelector('input');
        const status = controls.querySelector('select');
        const table = section.querySelector('.data table');
        const testedOnly = controls.querySelector('.tested');
        const broken = controls.querySelector('.broken');
        const toggle = controls.querySelector('.toggle');
        if (toggle) {
            toggle.onchange = () => table.classList.toggle('compact', !toggle.checked);
            toggle.onchange();
        }
        const rows = [...table.tBodies[0].rows];
        const headers = [...table.tHead.rows[0].cells];
        const redraw = scatter(section, rows, headers);
        const filter = () => {
            const query = search.value.trim().toLowerCase();
            let n = 0;
            for (const row of rows) {
                row.hidden = Boolean((status.value && row.dataset.state !== status.value)
                    || (broken?.checked && !row.hasAttribute('data-broken'))
                    || (testedOnly?.checked && !row.hasAttribute('data-tested'))
                    || !row.cells[0].textContent.toLowerCase().includes(query));
                if (!row.hidden) n++;
            }
            redraw();
            controls.querySelector('output').value = n + ' of ' + rows.length;
        };
        if (broken) broken.onchange = filter;
        if (testedOnly) testedOnly.onchange = filter;
        if (section.id === 'node') {
            for (const button of document.querySelectorAll('#checks .inspect')) button.onclick = () => {
                search.value = button.dataset.id;
                status.value = '';
                if (testedOnly) testedOnly.checked = false;
                if (broken) broken.checked = false;
                filter();
                controls.scrollIntoView({ block: 'center' });
            };
        }
        search.oninput = status.onchange = filter;
        filter();
        for (const link of section.querySelectorAll('a[href^="#"]')) link.onclick = () => {
            search.value = status.value = '';
            if (broken) broken.checked = false;
            if (testedOnly) testedOnly.checked = false;
            filter();
        };
        headers.forEach((cell, index) => {
            const button = document.createElement('button');
            button.textContent = cell.textContent;
            button.setAttribute('aria-label', cell.textContent);
            cell.replaceChildren(button);
            button.onclick = () => {
                const previous = cell.getAttribute('aria-sort');
                const asc = previous ? previous === 'descending' : index < 2;
                for (const header of headers) header.removeAttribute('aria-sort');
                cell.setAttribute('aria-sort', asc ? 'ascending' : 'descending');
                rows.sort((a, b) => {
                    const x = a.cells[index], y = b.cells[index];
                    const sign = asc ? 1 : -1;
                    if (index < 2) return sign * x.textContent.localeCompare(y.textContent);
                    if (x.dataset.value === undefined || y.dataset.value === undefined) {
                        return Number(y.dataset.value !== undefined) - Number(x.dataset.value !== undefined);
                    }
                    return sign * (Number(x.dataset.value) - Number(y.dataset.value));
                });
                table.tBodies[0].append(...rows);
            };
        });
    }
}

const styles = `
.inspect{color:var(--accent);background:transparent;border:0;font:inherit;text-decoration:underline}
.scatter{margin-bottom:14px;background:#181b1e;padding:15px;border:1px solid #303538;border-radius:9px}
.axes{display:flex;align-items:center;flex-wrap:wrap;gap:10px 22px;font-size:13px}.axes select{margin-left:6px}
.scatter canvas{width:100%;height:210px;display:block;margin-top:10px}
:root{color-scheme:dark;font:14px/1.5 system-ui,sans-serif;background:#111315;color:#edf1f4;--line:#303538;--accent:#71d4ec}
body{max-width:1440px;margin:auto;padding:clamp(14px,3vw,46px);font-variant-numeric:tabular-nums}
header,.controls:not([hidden]),.stats{display:flex;align-items:center;flex-wrap:wrap;gap:10px 20px}
header{border-bottom:1px solid var(--line);justify-content:space-between;padding-bottom:18px}
h1,h2,p{margin:0}h1{font-size:clamp(20px,3vw,30px);letter-spacing:-.03em}h2{font-size:19px}
a,summary,small{color:var(--accent)}a{text-underline-offset:3px}summary,button{cursor:pointer}
small{letter-spacing:.12em;font-size:11px;font-weight:bold}section{margin:28px 0 42px;scroll-margin-top:16px}
p,dd,.stats,output{color:#b0bac2}p{margin-top:5px;max-width:100ch}b{color:#edf1f4;font-size:18px}
.stats{margin:10px 0}.scroll{overflow:auto;border:1px solid var(--line);border-radius:8px;background:#181b1e}
table{width:100%;border-spacing:0;white-space:nowrap;text-align:right;font-size:13px}
th,td{padding:7px 11px;border-bottom:1px solid #292e32}th{font-weight:500}
tr>*:first-child{text-align:left;position:sticky;left:0;background:#181b1e;z-index:1}
thead th,thead tr>*:first-child{background:#202428;color:#c4ced4}th[colspan]{text-align:left;color:#edf1f4}
.scroll:not(.data) :is(th:nth-child(7),td:nth-child(7),th[colspan]+th){border-left:1px solid var(--line)}
th span{color:#9fb1ba;font-size:12px}
tbody tr:hover>*{background:#243138}tr:target>*{background:#1c434c}
.warn,[data-state$="ailed"] td:first-of-type{color:#ffad77}
details{margin:10px 0 16px;font-size:13px}dl{display:grid;grid-template-columns:auto 1fr;gap:4px 18px}dd{margin:0}
.controls{margin:16px 0 8px}select,input{box-sizing:border-box;max-width:100%;font:inherit;background:#181b1e;border:1px solid #43494e;padding:6px 9px;border-radius:5px}
input[type=search]{width:min(100%,340px)}input[type=checkbox]{accent-color:var(--accent)}
#browser table.compact tr>*:nth-child(n+${4 + Object.keys(browserMetrics).length}),
#node table.compact tr>*:nth-child(n+${4 + (config?.importOnly ? 1 : Object.keys(nodeMetrics).length)}){display:none}.data{max-height:55vh;scroll-padding-top:48px}.data thead{position:sticky;top:0;z-index:2}
.data th,.data td{padding:6px 9px}.data th,.data td{border-left:0}.data td{text-align:right}.data tr>*:nth-child(2){text-align:left}
button{padding:0;background:none;font:inherit;color:inherit;border:0}button:hover,th[aria-sort] button{color:var(--accent)}
[aria-sort="ascending"] button:after{content:" ↑"}[aria-sort="descending"] button:after{content:" ↓"}
code{font-size:12px} :focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
@media(max-width:800px){.data tr>*:first-child{position:static}th,td{padding:6px 8px}.stats{gap:5px 14px}}
`;

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'">
<title>Foxhole blueprint benchmarks</title><style>${styles}</style></head><body>
<header><div><small>NIXIE STUDIO / FOXHOLE PLANNER</small><h1>Blueprint benchmarks</h1>
${config ? `<p>Studio ${escape(config.studio?.slice(0, 9) || 'unknown')} · Planner ${escape(config.planner?.slice(0, 9) || 'unknown')} · Node ${escape(config.node || 'unknown')} · Manifest ${escape(config.manifest?.slice(0, 12) || 'unknown')}</p>` : ''}</div>
${browser ? '<nav><a href="#browser">Browser</a> · <a href="#node">Node</a></nav>' : ''}</header>
<p>Each plan contributes its latest run. Times are in milliseconds. Partial results have one or more missing stages, for example when no movable object was available. Filters affect only the individual plans and chart. Render checks are separate from Node lifecycle status.</p>
${diagnostics()}
${browser ? panel('browser', 'Browser · offline editor', sessions, browserMetrics,
    'Only plans tested in the browser appear here. Import and reload include automation and rendering. Incomplete renders have no completion time. Their elapsed time is in the rendering details. Population ends when the scene has entities. Render time then runs until the canvas finishes drawing. Heap shows page JavaScript memory after forced garbage collection.') : ''}
${config?.importOnly ? panel('node', 'Node · legacy import', results, { importMs: nodeMetrics.importMs },
    'The import test ends at legacy snapshots. Source is the number of entities in the original plan.')
    : panel('node', 'Node · import and scene operations', results, nodeMetrics,
        'Node timings exclude browser rendering, pending image downloads and extension move finalizers. Source counts original entities. Scene counts include layers. Save and edit sizes measure the converted Yjs project and the move delta, excluding the original legacy scene.')}
<script>(${enhance.toString()})();</script></body></html>`;
writeFileSync(output, html);
console.log(`Wrote ${output} (${results.size} Node plans, ${sessions.size} browser plans)`);
