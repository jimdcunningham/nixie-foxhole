<script setup lang="ts">
import type { NxSlidingSwitcherItem } from '#nixie/components/NxSlidingSwitcher.vue';
import NxSlidingSwitcher from '#nixie/components/NxSlidingSwitcher.vue';

const warViewTabItems: readonly NxSlidingSwitcherItem[] = [
    { id: 'map', label: 'Map' },
    { id: 'live', label: 'Live' },
    { id: 'pulse', label: 'Pulse' },
    { id: 'split', label: 'Split' },
];

const model = defineModel<string>({ required: true });
</script>

<template>
    <NxSlidingSwitcher
        v-model="model"
        :items="warViewTabItems"
        ariaLabel="Foxhole War Views"
        fullWidth
        directSelection
        hideTooltip
    />
</template>
