// Packed meshes use metres, with the board on XZ. The straight prefab
// contains two posts 330 cm apart with a 1 cm transverse offset.
import targets from './emplacement-wire-targets.json' with { type: 'json' };
const rotation = angle => [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];
export function fitEmplacementWire(doc) {
    const profile = doc.asset?.extras?.nixieStructuralProfile;
    if (!profile?.modifications || doc.asset.extras.nixieEmplacementWire === 1 ||
        !doc.nodes.some(n => /^TrenchEmplacementT[123]Floor/.test(n.name))) return false;
    const sections = Object.keys(targets).map(slotId => {
        const mod = profile.modifications.find(m => m.slotId === slotId && m.variantId === 'barbedwire');
        const group = doc.nodes.find(n => mod?.nodeNames.includes(n.name));
        const children = group?.children ?? [];
        const posts = children.filter(i => /^TrenchBarbedWirePillar/.test(doc.nodes[i].name));
        const wire = children.find(i => /^TrenchBarbedWireT/.test(doc.nodes[i].name));
        return { slotId, group, posts, wire };
    });
    if (sections.some(s => s.posts.length !== 2 || s.wire == null)) return false;
    for (const { slotId,group,posts,wire } of sections) {
        // Reuse the exact next corner post, including its authored rotation.
        // Keep each segment self-contained for independent visibility.
        const source = targets[slotId], target = targets[source.target];
        const next = sections.find(s => s.slotId === source.target).posts[0];
        doc.nodes[posts[1]].mesh = doc.nodes[next].mesh;
        const start = [source.x/100,0,source.z/100];
        const dx = (target.x-source.x)/100, dz = (target.z-source.z)/100;
        const angle = source.yaw*Math.PI/180+Math.atan2(1,330);
        const origin = doc.nodes.length;
        doc.nodes.push({ children:[wire], translation:start.map(x=>-x) },
            { children:[origin], rotation:rotation(angle) },
            { children:[origin+1], scale:[Math.hypot(dx,dz)/Math.hypot(3.30,0.01),1,1] },
            { children:[origin+2], rotation:rotation(-Math.atan2(dz,dx)), translation:start });
        group.children = group.children.map(i => i===wire ? origin+3 : i);
    }
    doc.asset.extras.nixieEmplacementWire = 1;
    return true;
}
