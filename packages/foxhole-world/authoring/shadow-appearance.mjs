// Studio applies opacity to the shared shadow sample. Terrain only widens
// the filter kernel when soft shadows are enabled.
export const shadowAppearanceKey=Symbol.for('foxhole.world.shadow-appearance');
const variants=new WeakMap();
export function shadowAppearanceId(view){return view[shadowAppearanceKey]?.soft?'soft':'source';}
export function worldShadowBit(bit,view){
 if(!view[shadowAppearanceKey]?.soft||!/^shadow(?:Gl)?:/.test(bit.name))return bit;
 if(variants.has(bit))return variants.get(bit);
 const next={...bit,name:bit.name+':foxhole:soft'};
 for(const backend of ['gpu','gl'])if(bit[backend]){
  const header=bit[backend].header.replace('texel = 1.0 / sp.z','texel = 2.5 / sp.z').replace('texelSize = 1.0 / params.z','texelSize = 2.5 / params.z');
  next[backend]={...bit[backend],header};
 }
 variants.set(bit,next);return next;
}
