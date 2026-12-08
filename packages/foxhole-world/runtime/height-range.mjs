/** Query the bins used by a height sampler without sampling their meshes. */
export function heightRangeInBins(minX, minZ, maxX, maxZ, cellSize, readBin) {
 const x0 = Math.floor(minX / cellSize), z0 = Math.floor(minZ / cellSize);
 const x1 = Math.floor(maxX / cellSize), z1 = Math.floor(maxZ / cellSize);
 if (![x0, z0, x1, z1].every(Number.isSafeInteger) || x0 > x1 || z0 > z1
  || (x1 - x0 + 1) * (z1 - z0 + 1) > 64) return undefined;
 if (x0 === x1 && z0 === z1) {
  const bin = readBin(x0, z0);
  return bin && bin.min <= bin.max ? { min: bin.min, max: bin.max } : null;
 }
 let min = Infinity, max = -Infinity;
 for (let z = z0; z <= z1; z++) {
  for (let x = x0; x <= x1; x++) {
   const bin = readBin(x, z);
   if (!bin) continue;
   min = Math.min(min, bin.min);
   max = Math.max(max, bin.max);
  }
 }
 return min <= max ? { min, max } : null;
}
