import { productionRecipesById } from '#foxhole-scene-v2-assets';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';

// Compatible with a standalone build against an older SDK. Only an opted-in host requests this data.
type Field = {
    id: string; label: string; value: number | string;
    kind: 'property' | 'cost' | 'input' | 'output' | 'duration';
    recipe?: { id: string; label: string };
};

export function spreadsheetFields(assetId: string, asset: FoxholeSceneV2AssetMetadata,
    variants: string[], resources: Map<string, FoxholeSceneV2AssetMetadata>) {
    const fields: Field[] = [{ id: 'code', label: 'Code Name', kind: 'property', value: asset.codeName }];
    const name = (key: string) => resources.get(key.toLowerCase())?.label || key;
    const stats = asset.statistics;
    if (stats) {
        for (const [id, value] of Object.entries(stats.cost)) {
            fields.push({ kind: 'cost', id: 'cost.' + id, label: name(id), value });
        }
        for (const [id, label] of [['powerDelta', 'Power (kW)'], ['inventorySlots', 'Inventory Slots'],
            ['liquidCapacity', 'Liquid Capacity'], ['fuelCapacity', 'Fuel Capacity'], ['repairCost', 'Repair Cost'],
            ['decaySupplyDrain', 'Supply Drain']] as const) {
            const value = stats[id];
            if (typeof value === 'number' && Number.isFinite(value)) fields.push({ kind: 'property', id, label, value });
        }
    }
    for (const item of Object.values(productionRecipesById)) {
        if (item.sourceStructureId !== assetId || (item.sourceVariantId ? !variants.includes(item.sourceVariantId) : variants.length > 0)) continue;
        const group: Field[] = [];
        for (const kind of ['input','output'] as const) {
            const buckets = kind === 'input' ? [item.itemInput,item.crateInput,item.liquidInput] : [item.itemOutput,item.crateOutput,item.liquidOutput];
            buckets.forEach((bucket,index) => {
                for (const [id,value] of Object.entries(bucket)) {
                    group.push({ kind, id: item.id + '.' + kind + '.' + index + '.' + id,
                        label: name(id) + (index === 1 ? ' (Crate)' : ''), value });
                }
            });
        }
        if (item.durationSeconds != null) group.push({ kind: 'duration', id: item.id + '.seconds', label: 'Seconds', value: item.durationSeconds });
        const outputs = group.filter(f=>f.kind === 'output').map(f=>f.label);
        const inputs = group.filter(f=>f.kind === 'input').map(f=>f.label);
        const recipe = { id: item.id, label: (outputs.join(' + ') || 'Power') + (inputs.length ? ' via ' + inputs.join(' + ') : '') };
        for (const field of group) fields.push({ ...field, recipe: { ...recipe, label: recipe.label.slice(0,256).trim() } });
    }
    return fields;
}
