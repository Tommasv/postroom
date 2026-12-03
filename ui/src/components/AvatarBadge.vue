<script setup lang="ts">
import { computed } from 'vue'
import { avatarHue, initials } from '../api'

const props = defineProps<{
    name: string
    seed: string
    size?: number
}>()

const style = computed(() => {
    const hue = avatarHue(props.seed)
    const size = props.size ?? 36

    return {
        width: `${size}px`,
        height: `${size}px`,
        fontSize: `${Math.round(size * 0.38)}px`,
        background: `hsl(${hue} 70% 92%)`,
        color: `hsl(${hue} 55% 34%)`,
    }
})
</script>

<template>
    <span class="avatar" :style="style">{{ initials(name) }}</span>
</template>

<style scoped>
.avatar {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    border-radius: 50%;
    font-weight: 600;
    letter-spacing: 0.02em;
}

:root[data-theme="dark"] .avatar {
    filter: brightness(0.82) saturate(1.1);
}
</style>
