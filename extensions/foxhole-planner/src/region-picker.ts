import './jost.css';
import './region-picker.css';

type Region = { key: string; name: string; textureKey: string; x: number; y: number; };
const hexVertices = [[-64, 0], [-32, -55], [32, -55], [64, 0], [32, 55], [-32, 55]];

function isRegion(value: unknown): value is Region {
    if (!value || typeof value !== 'object') return false;
    const region = value as Partial<Region>;
    return typeof region.key === 'string' && typeof region.name === 'string'
        && typeof region.textureKey === 'string' && /^[a-z\d]+$/i.test(region.textureKey)
        && typeof region.x === 'number' && Number.isFinite(region.x)
        && typeof region.y === 'number' && Number.isFinite(region.y);
}

export function openFoxholeRegionPicker(input: unknown, context: { notifySelectionChanged(): void; }) {
    const data = input as { regions?: unknown[]; regionKeys?: unknown[]; } | null;
    const regions = (Array.isArray(data?.regions) ? data.regions.filter(isRegion) : [])
        .sort((a, b) => a.name.localeCompare(b.name));
    const available = new Set(regions.map(region => region.key));
    const selected = new Set((Array.isArray(data?.regionKeys) ? data.regionKeys : [])
        .filter((key): key is string => typeof key === 'string' && available.has(key)));
    const picker = document.createElement('section');
    picker.className = 'foxhole-region-picker';
    const map = document.createElement('div');
    map.className = 'foxhole-region-picker__map';
    const instructions = document.createElement('div');
    instructions.className = 'foxhole-region-picker__instructions';
    for (const messages of [
        ['Select regions and they will become the backdrop for your project.', 'Select a region again to deselect it.'],
        ['Regions will have a white border around them when they are selected.'],
    ]) {
        const group = document.createElement('div');
        for (const message of messages) {
            const callout = document.createElement('p');
            callout.textContent = message;
            group.append(callout);
        }
        instructions.append(group);
    }
    const stage = document.createElement('div');
    stage.className = 'foxhole-region-picker__stage';
    let query = '';
    map.append(instructions, stage);
    picker.append(map);

    const positions = regions.map(region => ({ region, x: region.x * 96, y: region.y * 110 + region.x * 55 }));
    const minX = Math.min(0, ...positions.map(point => point.x)) - 66;
    const minY = Math.min(0, ...positions.map(point => point.y)) - 56;
    const width = Math.max(0, ...positions.map(point => point.x)) + 66 - minX;
    const height = Math.max(0, ...positions.map(point => point.y)) + 56 - minY;
    const edges = new Map<string, { path: string; regions: string[]; }>();
    for (const { region, x, y } of positions) {
        const vertices = hexVertices.map(([dx, dy]) => `${x + dx - minX},${y + dy - minY}`);
        for (const [index, start] of vertices.entries()) {
            const end = vertices[(index + 1) % vertices.length];
            const key = start < end ? `${start} ${end}` : `${end} ${start}`;
            const edge = edges.get(key);
            if (edge) {
                edge.regions.push(region.key);
            } else {
                edges.set(key, { path: `M${start}L${end}`, regions: [region.key] });
            }
        }
    }
    const hexes = document.createElement('div');
    hexes.className = 'foxhole-region-picker__hexes';
    hexes.style.setProperty('--hex-map-width', String(width));
    hexes.style.setProperty('--hex-map-height', String(height));
    stage.append(hexes);
    const svgNamespace = 'http://www.w3.org/2000/svg';
    const outlines = document.createElementNS(svgNamespace, 'svg');
    outlines.classList.add('foxhole-region-picker__outlines');
    outlines.setAttribute('viewBox', `0 0 ${width} ${height}`);
    outlines.setAttribute('aria-hidden', 'true');
    const thinOutline = document.createElementNS(svgNamespace, 'path');
    const selectedOutline = document.createElementNS(svgNamespace, 'path');
    outlines.append(thinOutline, selectedOutline);
    const controls = new Map<string, { tile: HTMLButtonElement; hex: HTMLDivElement; }>();
    function refresh(): void {
        for (const region of regions) {
            const control = controls.get(region.key)!;
            const matches = region.name.toLowerCase().includes(query);
            const checked = selected.has(region.key);
            control.hex.classList.toggle('is-muted', !matches || (selected.size > 0 && !checked));
            control.hex.classList.toggle('is-selected', checked);
            control.tile.setAttribute('aria-pressed', String(checked));
        }
        const thinEdges: string[] = [];
        const selectedEdges: string[] = [];
        for (const { path, regions } of edges.values()) {
            const selectedCount = regions.filter(key => selected.has(key)).length;
            if (selectedCount === 0) {
                thinEdges.push(path);
            } else if (selectedCount === 1) {
                selectedEdges.push(path);
            }
        }
        thinOutline.setAttribute('d', thinEdges.join(''));
        selectedOutline.setAttribute('d', selectedEdges.join(''));
    }
    function toggle(key: string): void {
        if (selected.has(key)) selected.delete(key);
        else selected.add(key);
        refresh();
        context.notifySelectionChanged();
    }
    for (const { region, x, y } of positions) {
        const hex = document.createElement('div');
        hex.className = 'foxhole-region-picker__hex';
        hex.style.left = `${(x - minX - 64) / width * 100}%`;
        hex.style.top = `${(y - minY - 55) / height * 100}%`;
        hex.style.width = `${128 / width * 100}%`;
        hex.style.height = `${110 / height * 100}%`;
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'foxhole-region-picker__tile';
        tile.setAttribute('aria-label', region.name);
        tile.title = region.name;
        const image = document.createElement('img');
        image.alt = '';
        // Packaged copies of FoxWatch's maps/HexMaps/Icons output. These
        // thumbnails come from the processed map textures.
        image.src = './region-picker/' + region.textureKey + '.webp';
        image.addEventListener('error', () => image.remove(), { once: true });
        const name = document.createElement('span');
        name.className = 'foxhole-region-picker__label';
        name.setAttribute('aria-hidden', 'true');
        name.textContent = region.name;
        tile.append(image);
        hex.append(tile, name);
        tile.addEventListener('click', () => toggle(region.key));
        hexes.append(hex);

        controls.set(region.key, { tile, hex });
    }
    hexes.append(outlines);
    refresh();
    document.body.append(picker);
    return {
        choiceList: {
            items: regions.map(region => ({ key: region.key, label: region.name })),
            getSelected: () => [...selected],
            setSelected(keys: string[]) {
                selected.clear();
                for (const key of keys) {
                    if (available.has(key)) {
                        selected.add(key);
                    }
                }
                refresh();
            },
        },
        search(value: string) {
            query = value.trim().toLowerCase();
            refresh();
        },
        apply: () => ({ regionKeys: [...selected] }),
        dispose: () => picker.remove(),
    };
}
