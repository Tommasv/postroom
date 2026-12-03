<script setup lang="ts">
import { computed } from 'vue'
import { clientMeta } from '../api'

const props = defineProps<{
    id: string
    name: string
    size?: number
}>()

const meta = computed(() => clientMeta(props.id, props.name))
const style = computed(() => {
    const size = props.size ?? 32

    return {
        width: `${size}px`,
        height: `${size}px`,
        fontSize: `${Math.round(size * 0.46)}px`,
        background: meta.value.color,
    }
})
</script>

<template>
    <span class="tile" :style="style" aria-hidden="true">{{ meta.letter }}</span>
</template>

<style scoped>
.tile {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    border-radius: 8px;
    color: #fff;
    font-weight: 700;
    box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.12);
}
</style>
