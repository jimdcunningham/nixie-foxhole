export interface FoxholeWallModificationSlot {
    componentType?: string | null;
    linkedSocketNames?: readonly string[];
    blockedByModTypes?: readonly string[];
    blockedByModSlotNames?: readonly string[];
}

export interface FoxholeWallModificationSelection {
    slotId: string;
    variantId: string;
}

export function isFoxholeInfrastructureModificationSlot(slot: FoxholeWallModificationSlot): boolean {
    return slot.componentType?.trim().toLowerCase() === 'bpfortinframodslot_c';
}

function isFiringPort(slot: FoxholeWallModificationSlot, variantId: string): boolean {
    return slot.componentType?.trim().toLowerCase() === 'bpfortwallmodslot_c'
        && variantId.trim().toLowerCase() === 'firingport';
}

/** Only the shared wall socket conflicts; nearby wall slots remain independent. */
export function hasFoxholeSameWallModificationConflict(
    slot: FoxholeWallModificationSlot,
    variantId: string,
    slots: Readonly<Record<string, FoxholeWallModificationSlot>>,
    selections: readonly FoxholeWallModificationSelection[],
): boolean {
    const wallSockets = new Set((slot.linkedSocketNames ?? []).map(name => name.trim().toLowerCase()).filter(Boolean));
    if (!wallSockets.size) return false;
    return selections.some(selection => {
        const other = slots[selection.slotId];
        return other && ((isFoxholeInfrastructureModificationSlot(slot) && isFiringPort(other, selection.variantId))
            || (isFiringPort(slot, variantId) && isFoxholeInfrastructureModificationSlot(other)))
            && (other.linkedSocketNames ?? []).some(name => wallSockets.has(name.trim().toLowerCase()));
    });
}

/** FoxWatch lists incompatible slots on this structure. Check both directions
 * so a one-sided declaration works regardless of selection order. */
export function hasFoxholeModificationSlotConflict(
    slotId: string,
    slots: Readonly<Record<string, FoxholeWallModificationSlot>>,
    selections: readonly FoxholeWallModificationSelection[],
): boolean {
    const slot = slots[slotId];
    return selections.some(other => other.slotId !== slotId && slots[other.slotId] && (
        slot?.blockedByModSlotNames?.includes(other.slotId)
        || slots[other.slotId]?.blockedByModSlotNames?.includes(slotId)
    ));
}

/** Keep the first compatible choice in older plans and prefer firing ports over infrastructure. */
export function filterFoxholeSameWallInfrastructureSelections<T extends FoxholeWallModificationSelection>(
    slots: Readonly<Record<string, FoxholeWallModificationSlot>>,
    selections: readonly T[],
): T[] {
    const retained: T[] = [];
    for (const selection of selections) {
        const slot = slots[selection.slotId];
        if (slot && (hasFoxholeModificationSlotConflict(selection.slotId, slots, retained)
            || hasFoxholeModificationTypeConflict(slot, selection.variantId, slots, retained))) continue;
        retained.push(selection);
    }
    return retained.filter(selection => {
        const slot = slots[selection.slotId];
        return !slot || !isFoxholeInfrastructureModificationSlot(slot)
            || !hasFoxholeSameWallModificationConflict(slot, selection.variantId, slots, selections);
    });
}

/** Source BlockedByModTypes applies across slots on the same host, excluding the slot itself. */
export function hasFoxholeModificationTypeConflict(
    slot: FoxholeWallModificationSlot,
    variantId: string,
    slots: Readonly<Record<string, FoxholeWallModificationSlot>>,
    selections: readonly FoxholeWallModificationSelection[],
): boolean {
    return selections.some(selection => {
        const other = slots[selection.slotId];
        return other && other !== slot && ((slot.blockedByModTypes ?? []).includes(selection.variantId)
            || (other.blockedByModTypes ?? []).includes(variantId));
    });
}
