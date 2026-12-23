// Cross a sparse set of real grid edges. Interpolate the contour value and
// the rendered surface separately, as the terrain shader does. Never sample
// across a component boundary or along a skirt.
export function contourAnchors(positions, heights, base, n, step) {
 const anchors=[];
 // Central differences in native grid space give a stable contour
 // tangent across the two triangles on either side of a sampled edge.
 function gradient(i,offset,axis){
  const k=offset===1?(i-base)%n:Math.floor((i-base)/n);
  const lo=k?i-offset:i,hi=k<n-1?i+offset:i;
  return (heights[hi]-heights[lo])/(positions[3*hi+axis]-positions[3*lo+axis]);
 }
 function cross(a,b) {
  const h=heights[a], dh=heights[b]-h;
  if(Math.abs(dh)<0.0001)return;
  const level=Math.ceil(Math.min(h,h+dh));
  if(level%5!==0||level>=Math.max(h,h+dh))return;
  // Avoid cliffs and discontinuities where the perspective shader switches
  // to unfiltered height, or several lines occupy a single edge.
  if(Math.abs(dh)>1 || Math.abs(h-positions[3*a+1])>.06 || Math.abs(h+dh-positions[3*b+1])>.06)return;
  const t=(level-h)/dh;
  const at=k=>positions[3*a+k]+(positions[3*b+k]-positions[3*a+k])*t;
  const x=at(0),z=at(2);
  if(Math.abs(z)>945 || Math.abs(x)+Math.abs(z)*546/945>1092)return;
  const dx=gradient(a,n,2)*(1-t)+gradient(b,n,2)*t;
  const dz=-gradient(a,1,0)*(1-t)-gradient(b,1,0)*t;
  const length=Math.hypot(dx,dz);
  if(length>0&&Number.isFinite(length))anchors.push({x,y:at(1),z,level,dx:dx/length,dz:dz/length});
 }
 const stride=Math.max(1,Math.round(12/step));
 for(let j=Math.min(n-1,stride>>1);j<n;j+=stride){
  for(let i=0;i<n-1;i++){
   const row=base+j*n+i,column=base+i*n+j;
   cross(row,row+1);
   cross(column,column+n);
  }
 }
 return anchors;
}
