// Unreal rotators are degrees in a left-handed frame. Keep each convex body
// separate and retain height so tilted rocks and buried hulls can be tested.
export function corners({ Center: c, Rotation: r, X, Y, Z }) {
    const rad = Math.PI / 180;
    const [p, y, b] = [r.Pitch, r.Yaw, r.Roll].map(a => a * rad);
    const [sp, sy, sb] = [p, y, b].map(Math.sin), [cp, cy, cb] = [p, y, b].map(Math.cos);
    return Array.from({length:8}, (_, i) => {
        const x = (i & 1 ? X : -X)/2, v = (i & 2 ? Y : -Y)/2, z = (i & 4 ? Z : -Z)/2;
        const a = v*cb + z*sb, h = z*cb - v*sb, d = x*cp - h*sp;
        return { X:c.X + cy*d - sy*a, Y:c.Y + sy*d + cy*a, Z:c.Z + x*sp + h*cp };
    });
}
export function convex({VertexData, Transform}) {
    if (!Transform) return VertexData;
    const { Rotation: { X:x, Y:y, Z:z, W:w }, Translation:t, Scale3D:s } = Transform;
    return VertexData.map(v => {
        const a=v.X*s.X, b=v.Y*s.Y, c=v.Z*s.Z;
        const i=2*(y*c-z*b), j=2*(z*a-x*c), k=2*(x*b-y*a);
        return {X:t.X+a+w*i+y*k-z*j, Y:t.Y+b+w*j+z*i-x*k, Z:t.Z+c+w*k+x*j-y*i};
    });
}
