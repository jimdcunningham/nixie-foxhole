import {MeshoptSimplifier} from 'meshoptimizer/simplifier';

// Called only in the geometry worker. Preserve material seams and folds, and
// retain original vertices/attributes. The far tier exits at 35 px diameter.
export async function overviewIndices({indices,positions,attributes}){
 if(!MeshoptSimplifier.supported)return null;
 await MeshoptSimplifier.ready;
 const target=3*Math.ceil(indices.length/12);
 const [reduced,error]=MeshoptSimplifier.simplifyWithAttributes(indices,positions,3,
  attributes,5,[.1,.1,.1,.25,.25],null,target,.005,['PreserveFolds']);
 return error<=.005&&reduced.length>=3&&reduced.length<indices.length*.8?reduced:null;
}
