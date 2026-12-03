<script setup lang="ts">
import { computed } from 'vue'
import { scoreTone } from '../api'

const props = defineProps<{
    score: number | null
    size?: number
    stroke?: number
}>()

const size = computed(() => props.size ?? 44)
const stroke = computed(() => props.stroke ?? 4)
const radius = computed(() => (size.value - stroke.value) / 2)
const circumference = computed(() => 2 * Math.PI * radius.value)
const offset = computed(() => circumference.value * (1 - (props.score ?? 0) / 100))
const tone = computed(() => scoreTone(props.score))
</script>

<template>
    <span class="ring" :class="tone" :style="{ width: `${size}px`, height: `${size}px` }">
        <svg :width="size" :height="size" :viewBox="`0 0 ${size} ${size}`">
            <circle :cx="size / 2" :cy="size / 2" :r="radius" class="track" :stroke-width="stroke" fill="none" />
            <circle
                v-if="score !== null"
                :cx="size / 2" :cy="size / 2" :r="radius" class="value" :stroke-width="stroke" fill="none"
                :stroke-dasharray="circumference" :stroke-dashoffset="offset" stroke-linecap="round"
            />
        </svg>
        <span class="label" :style="{ fontSize: `${Math.round(size * 0.28)}px` }">
            {{ score === null ? '–' : score }}
        </span>
    </span>
</template>

<style scoped>
.ring {
    position: relative;
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
}

svg {
    position: absolute;
    inset: 0;
    transform: rotate(-90deg);
}

.track {
    stroke: var(--subtle);
}

.value {
    transition: stroke-dashoffset 0.5s ease;
}

.success .value {
    stroke: var(--success);
}

.warning .value {
    stroke: var(--warning);
}

.error .value {
    stroke: var(--error);
}

.label {
    position: relative;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--text);
}
</style>
