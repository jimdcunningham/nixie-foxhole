// WebGL ignores UNPACK_PREMULTIPLY_ALPHA_WEBGL for ImageBitmap uploads.
// Decode upload-premultiplied images in that form so GL and GPU see the same
// texels. Data maps and already-premultiplied files retain their raw channels.
// Limit native decode overlap across model loaders including temporary bitmaps while resizing.
let activeDecodes=0;const waiting=[];
async function acquireDecode(){if(activeDecodes<2){activeDecodes++;return;}await new Promise(resolve=>waiting.push(resolve));}
function releaseDecode(){const next=waiting.shift();if(next)next();else activeDecodes--;}
export async function decodeWorldImage(bytes,alphaMode='premultiply-alpha-on-upload',compact=false){
 await acquireDecode();
 try{
  const options={premultiplyAlpha:alphaMode==='premultiply-alpha-on-upload'?'premultiply':'none',colorSpaceConversion:'none'};
  const bitmap=await createImageBitmap(bytes instanceof Blob?bytes:new Blob([bytes]),options);
  const size=Math.max(bitmap.width,bitmap.height);
  if(!compact||size<=256)return bitmap;
  // Keep both dimensions on the same scale. Reuse the original on browsers
  // that can decode the image but do not support resizing ImageBitmaps.
  const scaled=n=>Math.max(1,Math.round(n*256/size));
  try{
   const result=await createImageBitmap(bitmap,{...options,resizeWidth:scaled(bitmap.width),resizeHeight:scaled(bitmap.height),resizeQuality:'high'});
   bitmap.close();
   return result;
  }catch{return bitmap;}
 }
 finally{releaseDecode();}
}