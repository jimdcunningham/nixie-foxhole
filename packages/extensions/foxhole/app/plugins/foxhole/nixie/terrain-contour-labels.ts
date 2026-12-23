import { Matrix4, type View3D } from '@pixi/3d';
import { Container, Text } from 'pixi.js';
import type { FoxholeRegionSceneController } from './map/region-scene-controller.mjs';

type Label = { x: number; y: number; level: number; angle: number; };

// Keep text in screen space, above the terrain pass but behind editor tools.
// A tile belongs to one terrain LOD. Evicting it also retires its crossings.
export class TerrainContourLabels {
    private readonly layer = new Container({ label: 'foxhole-contour-labels', eventMode: 'none' });
    private readonly cameraView = new Matrix4();
    private readonly projection = new Matrix4();
    private readonly combined = new Matrix4();
    private readonly ready = new WeakSet<() => unknown>();
    private readonly pool: Text[] = [];

    hide() { this.layer.visible = false; }

    update(view: View3D, world: FoxholeRegionSceneController) {
        const { camera, parent, width, height } = view;
        if (!parent || !view.visible || !width || !height) return;
        const vp = camera.viewport;
        const w = width * vp.width, h = height * vp.height;
        if (!w || !h) return;
        camera.computeProjection(w / h, this.projection);
        this.cameraView.getInverse(camera.getGlobalTransform(this.cameraView));
        // Screen annotations are useful looking down at a map. At ground
        // level they would float over the skyline and through nearer hills.
        const pitch = Math.abs(this.cameraView.elements[10]);
        if (pitch < 0.4) return;
        const m = this.combined.multiplyMatrices(this.projection, this.cameraView).elements;
        const scale = Math.hypot(m[0], m[4], m[8]) * w * 16;
        const groups: Label[][] = [[], [], []];
        let budget = 32;
        for (const { scene, position } of world.records.values()) {
            const tiles = scene?.contourTiles?.();
            if (!tiles || !scene?.root.visible) continue;
            const frame = { ...position, scale: 32 };
            for (const tile of tiles) {
                // Spread the initial work for a region overview across frames.
                if (!this.ready.has(tile)) {
                    if (budget <= 0) continue;
                    budget--;
                    this.ready.add(tile);
                }
                for (const a of tile()) {
                    const x = frame.x + frame.scale * a.x, y = -frame.y + frame.scale * a.z, z = frame.scale * a.y;
                    const depth = m[3]*x + m[7]*y + m[11]*z + m[15];
                    const rank = a.level % 10 === 0 ? 0 : a.level % 5 === 0 ? 1 : 2;
                    if (depth <= 0 || scale * pitch / depth < (rank === 0 ? 0.55 : rank === 1 ? 2 : 10)) continue;
                    const u = (m[0]*x + m[4]*y + m[8]*z + m[12]) / depth;
                    const v = (m[1]*x + m[5]*y + m[9]*z + m[13]) / depth;
                    if (Math.abs(u) >= 1 - 68/w || Math.abs(v) >= 1 - 48/h) continue;
                    // Project the local tangent with the same perspective divide
                    // as the anchor. Flip the baseline instead of inverting text.
                    const dw = m[3]*a.dx + m[7]*a.dz;
                    const tx = (m[0]*a.dx + m[4]*a.dz - u*dw) * w;
                    const ty = -(m[1]*a.dx + m[5]*a.dz - v*dw) * h;
                    const angle = tx < 0 ? Math.atan2(-ty, -tx) : Math.atan2(ty, tx);
                    groups[rank]!.push({ x: (u+1)*w/2, y: (1-v)*h/2, level: a.level, angle });
                }
            }
        }

        const placed: Label[] = [];
        const limit = Math.min(32, Math.ceil(w*h / 78000));
        for (const group of groups) {
            if (placed.length >= limit) break;
            for (const candidate of group) {
                if (placed.some(p => {
                    const dx = p.x-candidate.x, dy = (p.y-candidate.y)*1.4;
                    const gap = p.level === candidate.level ? 380 : 178;
                    return dx*dx+dy*dy < gap*gap;
                })) continue;
                placed.push(candidate);
                if (placed.length >= limit) break;
            }
        }

        if (!placed.length) return;
        if (this.layer.parent !== parent) parent.addChildAt(this.layer, parent.getChildIndex(view) + 1);
        this.layer.position.set(view.x + (vp.x-view.anchor.x)*width, view.y + (vp.y-view.anchor.y)*height);
        this.layer.visible = true;
        this.pool.forEach((text, i) => { text.visible = i < placed.length; });
        placed.forEach(({ x, y, level, angle }, i) => {
            let text = this.pool[i];
            if (!text) {
                text = new Text({ resolution: 2, style: {
                    fontFamily: 'Arial', fontSize: 12, fontWeight: 'bold',
                    stroke: { color: 0xf6f5df, width: 3, join: 'round' },
                } });
                text.anchor.set(0.5);
                this.pool.push(this.layer.addChild(text));
            }
            text.text = (level < 0 ? '\u2212' + Math.abs(level) : String(level)) + ' m';
            const ink = level <= 0 ? 0x104769 : 0x164c32;
            if (text.style.fill !== ink) text.style.fill = ink;
            text.position.set(x, y);
            text.rotation = angle;
            text.visible = true;
        });
    }

    destroy() { this.layer.destroy({ children: true }); }
}
