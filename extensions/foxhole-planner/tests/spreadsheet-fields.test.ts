import assert from 'node:assert/strict';
import test from 'node:test';
import { listFoxholeSceneV2Products } from '../src/scene-v2-products.ts';
import { spreadsheetFields } from '../src/spreadsheet-fields.ts';
import assets from '#foxhole-scene-v2-assets';

test('product lookups supply numeric data only on demand, independent of locale',()=>{
    const query = {contractVersion:1,query:'',offset:0,limit:1,scope:{kind:'product',id:'asset.construction'}} as const;
    assert.ok(!('fields' in listFoxholeSceneV2Products(query).items[0]!));
    for(const locale of ['en','fr']){
        const item = listFoxholeSceneV2Products({...query,locale,spreadsheet:true}).items[0] as unknown as { fields:ReturnType<typeof spreadsheetFields> };
        const cost = item.fields.find(f=>f.id==='cost.Cloth');
        assert.equal(cost?.value,assets.construction!.statistics!.cost.Cloth);
    }
});
test('recipe inputs and durations stay attached to their own recipe',()=>{
    const fields=spreadsheetFields('facilityrefinery1',assets.facilityrefinery1!,[],new Map());
    const input=fields.find(f=>f.kind==='input');
    assert.ok(input?.recipe);
    assert.ok(fields.some(f=>f.kind==='duration' && f.recipe?.id===input.recipe?.id));
});
