/** Soften the swatch on diffuse 2D artwork while keeping grayscale and white exact. */
export function foxholeBakedTint(tint: number | undefined): number | undefined {
    if (tint === undefined) return undefined;
    const red = (tint >>> 16) & 255;
    const green = (tint >>> 8) & 255;
    const blue = tint & 255;
    const peak = Math.max(red, green, blue);
    const soften = (value: number) => Math.round(value + (peak - value) * 0.15);
    return (soften(red) << 16) | (soften(green) << 8) | soften(blue);
}
