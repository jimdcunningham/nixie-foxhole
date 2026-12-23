import { Matrix4, type View3D } from '@pixi/3d';
import { Container, Text } from 'pixi.js';
import type { FoxholeRegionSceneController } from './map/region-scene-controller.mjs';

type Region = NonNullable<ReturnType<FoxholeRegionSceneController['records']['get']>>['scene'];
type Gap = { x: number; z: number; radius: number; level: number; };
type Label = { x: number; y: number; level: number; angle: number; scene: NonNullable<Region>; anchor: object; gap: Gap; };

// Keep text in screen space, above the terrain pass but behind editor tools.
// A tile belongs to one terrain LOD. Evicting it also retires its crossings.
export class TerrainContourLabels {
    private readonly layer = new Container({ label: 'foxhole-contour-labels', eventMode: 'none' });
    private readonly cameraView = new Matrix4();
    private readonly projection = new Matrix4();
    private readonly combined = new Matrix4();
    private readonly ready = new WeakSet<() => unknown>();
    private readonly pool: Text[] = [];

    private readonly retained = new Map<number, Label>();

    hide(world: FoxholeRegionSceneController) {
        this.layer.visible = false;
        if (!this.retained.size) return;
        this.retained.clear();
        for (const { scene } of world.records.values()) scene?.setContourLabels?.([]);
    }

    update(view: View3D, world: FoxholeRegionSceneController) {
        const { camera, parent, width, height } = view;
        if (!parent || !view.visible || !width || !height) return this.hide(world);
        const vp = camera.viewport;
        const w = width * vp.width, h = height * vp.height;
        if (!w || !h) return this.hide(world);
        camera.computeProjection(w / h, this.projection);
        this.cameraView.getInverse(camera.getGlobalTransform(this.cameraView));
        // Screen annotations are useful looking down at a map. At ground
        // level they would float over the skyline and through nearer hills.
        const pitch = Math.abs(this.cameraView.elements[10]);
        if (pitch < 0.4) return this.hide(world);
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
                    // Rebuilt LOD tiles have new object identities. Match the
                    // same crossing by region and native coordinates as well.
                    const last = this.retained.get(a.level);
                    const keep = last?.scene === scene && (last.anchor === a ||
                        (Math.abs(last.gap.x - a.x) < 1 && Math.abs(last.gap.z - a.z) < 1));
                    const rank = keep ? 0 : a.level % 10 === 0 ? 1 : 2;
                    if (depth <= 0 || scale * pitch / depth < (a.level % 10 === 0 ? 0.55 : 2) * (keep ? 0.8 : 1)) continue;
                    const u = (m[0]*x + m[4]*y + m[8]*z + m[12]) / depth;
                    const v = (m[1]*x + m[5]*y + m[9]*z + m[13]) / depth;
                    const margin = keep ? 52 : 112;
                    if (Math.abs(u) >= 1 - margin/w || Math.abs(v) >= 1 - margin/h) continue;
                    // Project the local tangent with the same perspective divide
                    // as the anchor. Flip the baseline instead of inverting text.
                    const dw = m[3]*a.dx + m[7]*a.dz;
                    const tx = (m[0]*a.dx + m[4]*a.dz - u*dw) * w;
                    const ty = -(m[1]*a.dx + m[5]*a.dz - v*dw) * h;
                    const angle = tx < 0 ? Math.atan2(-ty, -tx) : Math.atan2(ty, tx);
                    const pixelsPerMetre = Math.hypot(tx, ty) * 16 / depth;
                    if (pixelsPerMetre < 0.5) continue;
                    const halfWidth = 12 + (a.level < 0 ? 3 : 0) + (Math.abs(a.level) >= 10 ? 3 : 0);
                    const gap = { x: a.x, z: a.z, level: a.level, radius: halfWidth / pixelsPerMetre };
                    groups[rank]!.push({ x: (u+1)*w/2, y: (1-v)*h/2, level: a.level, angle, scene, anchor: a, gap });
                }
            }
        }

        const placed: Label[] = [];
        const limit = Math.min(6, Math.ceil(w*h / 245000));
        // Keep existing anchors until they leave the view. New anchors need
        // extra space so small changes in scale do not toggle nearby labels.
        for (const group of groups) {
            if (placed.length >= limit) break;
            for (const candidate of group) {
                const gap = group === groups[0] ? 170 : 280;
                if (placed.some(p => {
                    const dx = p.x-candidate.x, dy = (p.y-candidate.y)*1.4;
                    return p.level === candidate.level || dx*dx+dy*dy < gap*gap;
                })) continue;
                placed.push(candidate);
                if (placed.length >= limit) break;
            }
        }

        if (!placed.length) return this.hide(world);
        this.retained.clear();
        for (const label of placed) this.retained.set(label.level, label);
        for (const { scene } of world.records.values()) {
            scene?.setContourLabels?.(placed.filter(p => p.scene === scene).map(p => p.gap));
        }
        if (this.layer.parent !== parent) parent.addChildAt(this.layer, parent.getChildIndex(view) + 1);
        this.layer.position.set(view.x + (vp.x-view.anchor.x)*width, view.y + (vp.y-view.anchor.y)*height);
        this.layer.visible = true;
        this.pool.forEach((text, i) => { text.visible = i < placed.length; });
        placed.forEach(({ x, y, level, angle }, i) => {
            let text = this.pool[i];
            if (!text) {
                text = new Text({ resolution: 2, style: {
                    fontFamily: 'Arial', fontSize: 11, fontWeight: '500', fill: 0x181818,
                } });
                text.anchor.set(0.5);
                text.alpha = 0.84;
                this.pool.push(this.layer.addChild(text));
            }
            text.text = (level < 0 ? '\u2212' + Math.abs(level) : String(level)) + ' m';
            text.position.set(x, y);
            text.rotation = angle;
            text.visible = true;
        });
    }

    destroy() { this.layer.destroy({ children: true }); }
}
