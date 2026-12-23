// Clip a row or column against the inset camera frustum. Using homogeneous
// coordinates also handles segments that start behind the camera.
export function gridEdgeOffset(m: ArrayLike<number>, x: number, y: number, z: number,
    column: boolean, length: number, insetX: number, insetY: number): number | null {
    const start = (i: number) => m[i]! * x - m[i+4]! * y + m[i+8]! * z + m[i+12]!;
    const delta = (i: number) => column ? -m[i+4]! : m[i]!;
    let lo = 0, hi = length;
    for (let axis = 0; axis < 2; axis++) {
        const limit = 1 - (axis === 0 ? insetX : insetY);
        for (const side of [-1, 1]) {
            const distance = limit * start(3) + side * start(axis);
            const slope = limit * delta(3) + side * delta(axis);
            if (slope > 0) lo = Math.max(lo, -distance / slope);
            else if (slope < 0) hi = Math.min(hi, -distance / slope);
            else if (distance < 0) return null;
            if (hi < lo) return null;
        }
    }
    return lo;
}
