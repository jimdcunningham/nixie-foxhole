// Existing plans store endpoint coordinates to 0.001 board units. Rounding
// both ends can change each axis of their difference by one full increment.
export const CONNECTOR_LENGTH_TOLERANCE = Math.SQRT2 * 0.001;
