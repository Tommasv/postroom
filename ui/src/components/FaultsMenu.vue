<script setup lang="ts">
import { Zap } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api, sendJson, type Faults } from '../api'
import { onInboxEvent } from '../events'

const MODES: Array<{
    id: Faults['mode']
    label: string
    hint: string
}> = [
    {
        id: 'off',
        label: 'Off',
        hint: 'Accept every message.',
    },
    {
        id: 'auth',
        label: 'Invalid key',
        hint: 'APIs answer with the provider\'s invalid key error (401/403), SMTP answers 535. Use it to test '
            + 'what happens when credentials expire.',
    },
    {
        id: 'tempfail',
        label: 'Rate limit',
        hint: 'APIs answer with the provider\'s rate limit error (429 or Throttling), SMTP answers 451. Use it to '
            + 'test retries and queues.',
    },
    {
        id: 'reject',
        label: 'Rejected recipient',
        hint: 'APIs answer with the provider\'s rejected recipient error (an invalid or expired device token '
            + 'for push, an undeliverable number for SMS), SMTP answers 550. Use it to test bounce handling and '
            + 'token cleanup.',
    },
    {
        id: 'delay',
        label: 'Slow server',
        hint: 'Messages are accepted after a delay, over SMTP and the APIs. Use it to test timeouts.',
    },
]

const faults = ref<Faults | null>(null)
const open = ref(false)
const root = ref<HTMLElement | null>(null)
const active = computed(() => faults.value !== null && faults.value.mode !== 'off')
const hint = computed(() => MODES.find((mode) => mode.id === faults.value?.mode)?.hint ?? '')
let unsubscribe: (() => void) | null = null

const load = async () => {
    faults.value = await api<Faults>('/api/faults')
}

const save = async (change: Partial<Faults>) => {
    faults.value = await sendJson<Faults>('/api/faults', 'PUT', change)
}

const onClick = (event: MouseEvent) => {
    if (open.value && root.value !== null && ! root.value.contains(event.target as HTMLElement)) {
        open.value = false
    }
}

onMounted(() => {
    load()
    unsubscribe = onInboxEvent((event) => {
        if (event.type === 'faults') {
            load()
        }
    })
    document.addEventListener('mousedown', onClick)
})

onBeforeUnmount(() => {
    unsubscribe?.()
    document.removeEventListener('mousedown', onClick)
})
</script>

<template>
    <div ref="root" class="faults">
        <button class="trigger" :class="{ active }" title="Simulate delivery failures" @click="open = ! open">
            <Zap class="icon-sm" />
            <span class="trigger-label">{{ active ? 'Faults on' : 'Faults' }}</span>
        </button>
        <div v-if="open && faults" class="panel card">
            <h3>Simulate delivery failures</h3>
            <p class="muted small">Test how your app copes when sending fails, over SMTP and the provider APIs.</p>
            <div class="modes">
                <button
                    v-for="mode in MODES" :key="mode.id" class="mode" :class="{ selected: faults.mode === mode.id }"
                    @click="save({ mode: mode.id })"
                >
                    {{ mode.label }}
                </button>
            </div>
            <p class="hint small">{{ hint }}</p>
            <template v-if="faults.mode !== 'off'">
                <label class="field">
                    <span>Only for recipients containing</span>
                    <input
                        :value="faults.recipient" placeholder="any recipient" @change="save({
                            recipient: ($event.target as HTMLInputElement).value,
                        })"
                    >
                </label>
                <label class="field">
                    <span>Probability {{ Math.round(faults.probability * 100) }}%</span>
                    <input
                        type="range" min="0" max="1" step="0.05" :value="faults.probability" @change="save({
                            probability: Number(($event.target as HTMLInputElement).value),
                        })"
                    >
                </label>
                <label v-if="faults.mode === 'delay'" class="field">
                    <span>Delay {{ (faults.delayMs / 1000).toFixed(1) }} s</span>
                    <input
                        type="range" min="0" max="60000" step="500" :value="faults.delayMs" @change="save({
                            delayMs: Number(($event.target as HTMLInputElement).value),
                        })"
                    >
                </label>
            </template>
        </div>
    </div>
</template>

<style scoped>
.faults {
    position: relative;
}

.trigger {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface-2);
    color: var(--muted);
    font-size: 12.5px;
    font-weight: 500;
}

.trigger:hover {
    color: var(--text);
}

.trigger.active {
    border-color: var(--warning);
    background: var(--warning-soft);
    color: var(--warning-text);
}

.panel {
    position: absolute;
    top: 38px;
    right: 0;
    z-index: 20;
    width: min(320px, calc(100vw - 24px));
    padding: 14px;
    box-shadow: var(--shadow-lg);
}

h3 {
    margin: 0 0 4px;
    font-size: 14px;
}

.small {
    margin: 0;
    font-size: 12.5px;
}

.modes {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    margin: 12px 0 8px;
}

.mode {
    height: 32px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    font-size: 12.5px;
    font-weight: 500;
    color: var(--text-2);
}

.mode:first-child {
    grid-column: 1 / -1;
}

.mode.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent-text);
}

.hint {
    min-height: 34px;
    color: var(--text-2);
}

.field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 10px;
    font-size: 12.5px;
    color: var(--muted);
}

.field input:not([type="range"]) {
    height: 32px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    outline: none;
}

.field input:focus {
    border-color: var(--accent);
}

.field input[type="range"] {
    accent-color: var(--accent);
}

@media (max-width: 760px) {
    .trigger-label {
        display: none;
    }

    .panel {
        position: fixed;
        top: 60px;
        right: 12px;
    }
}
</style>
