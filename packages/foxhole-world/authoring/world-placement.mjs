// Shared by rendered meshes and their native collision hulls (column major).
export function worldPlacementMatrix(prototype, placement) {
    const parent = placement.matrix;
    const local = placement.componentMatrix ?? prototype.localMatrix;
    if (!local) return parent;
    const result = new Array(16);
    for (let column = 0; column < 16; column += 4) {
        for (let row = 0; row < 4; row++) {
            result[column + row] = parent[row] * local[column]
                + parent[row + 4] * local[column + 1]
                + parent[row + 8] * local[column + 2]
                + parent[row + 12] * local[column + 3];
        }
    }
    return result;
}
