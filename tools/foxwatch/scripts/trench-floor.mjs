// BPTrenchT1 places BPStructurePuddleMesh 0.1 cm above Floor with a
// MudPuddleMesh override. Older exports lose the override and draw FortDirt02
// twice. Keep a distinct puddle material when the exporter can represent it.
export function omitDuplicateTrenchFloor(doc) {
    const puddle = doc.nodes?.find(node => node.mesh != null && /^TrenchT1FloorPuddle(?:\.\d+)?$/i.test(node.name));
    if (!puddle) return false;
    const floor = doc.nodes.find(node => node.mesh != null && /^TrenchT1Floor01(?:\.\d+)?$/i.test(node.name));
    const material = doc.meshes?.[floor?.mesh]?.primitives?.[0]?.material;
    const overlay = doc.meshes?.[puddle.mesh]?.primitives;
    if (material == null || !overlay?.length || !overlay.every(part => part.material === material)) return false;

    // Keep indices stable for structural layers, animations and shared geometry.
    delete puddle.mesh;
    return true;
}
