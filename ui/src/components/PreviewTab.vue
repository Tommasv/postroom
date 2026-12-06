<script setup lang="ts">
import {
    ChevronDown,
    Columns2,
    Image,
    ImageOff,
    Info as InfoIcon,
    Monitor,
    PanelsTopLeft,
    Smartphone,
    Tablet,
} from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { clientMeta, type Info, type Report } from '../api'
import InboxListPreview from './InboxListPreview.vue'
import ClientTile from './ClientTile.vue'

const props = defineProps<{
    id: string
    info: Info | null
    report: Report | null
    sender: string
    senderSeed: string
}>()

type Device = 'phone' | 'tablet' | 'pane' | 'desktop'
type Images = 'none' | 'local' | 'all'

const DEVICES: Array<{
    id: Device
    label: string
    width: number | null
}> = [
    {
        id: 'phone',
        label: 'Phone',
        width: 375,
    },
    {
        id: 'tablet',
        label: 'Tablet',
        width: 768,
    },
    {
        id: 'pane',
        label: 'Reading pane',
        width: 600,
    },
    {
        id: 'desktop',
        label: 'Desktop',
        width: null,
    },
]

const client = ref('')
const device = ref<Device>(window.matchMedia('(max-width: 760px)').matches ? 'desktop' : 'pane')
const dark = ref(false)
const images = ref<Images>('local')
const compare = ref(false)
const mode = ref<'message' | 'inbox'>('message')
const clients = computed(() => props.info?.clients.filter((candidate) => candidate.hasData) ?? [])
const selected = computed(() => clients.value.find((candidate) => candidate.id === client.value) ?? null)
const width = computed(() => DEVICES.find((candidate) => candidate.id === device.value)?.width ?? null)

const url = (clientId: string) => {
    const params = new URLSearchParams({
        client: clientId,
        dark: dark.value ? '1' : '0',
        images: images.value,
    })

    return `/api/messages/${props.id}/preview?${params.toString()}`
}

const setImages = (next: Images) => {
    if (next === 'all' && ! window.confirm('Loading remote images makes your browser request them from the servers '
        + 'in this email, including tracking pixels. Continue?')) {
        return
    }

    images.value = next
}

const fit = (event: Event) => {
    const frame = event.target as HTMLIFrameElement
    const document = frame.contentDocument

    if (document === null) {
        return
    }

    frame.style.height = `${Math.max(320, document.documentElement.scrollHeight)}px`
}

const label = (id: string, name: string) => {
    const meta = clientMeta(id, name)

    return `${meta.product}${meta.platform === '' ? '' : ` · ${meta.platform}`}`
}
</script>

<template>
    <div class="preview">
        <div class="toolbar card">
            <div class="segmented" role="group" aria-label="View">
                <button :class="{ active: mode === 'message' }" @click="mode = 'message'">Message</button>
                <button :class="{ active: mode === 'inbox' }" :disabled="report === null" @click="mode = 'inbox'">
                    Inbox list
                </button>
            </div>
            <div v-if="mode === 'message'" class="group">
                <div v-if="! compare" class="select">
                    <select v-model="client" aria-label="Client">
                        <option value="">Original HTML</option>
                        <option v-for="option in clients" :key="option.id" :value="option.id">
                            {{ label(option.id, option.name) }}
                        </option>
                    </select>
                    <ChevronDown class="icon-sm chevron" />
                </div>
                <div class="segmented" role="group" aria-label="Device">
                    <button
                        v-for="option in DEVICES" :key="option.id" :class="{ active: device === option.id }"
                        :title="option.width === null ? option.label : `${option.label} · ${option.width}px`"
                        @click="device = option.id"
                    >
                        <Smartphone v-if="option.id === 'phone'" class="icon-sm" />
                        <Tablet v-else-if="option.id === 'tablet'" class="icon-sm" />
                        <PanelsTopLeft v-else-if="option.id === 'pane'" class="icon-sm" />
                        <Monitor v-else class="icon-sm" />
                        <span class="device-label">{{ option.label }}</span>
                    </button>
                </div>
            </div>
            <div v-if="mode === 'message'" class="group">
                <div class="segmented" role="group" aria-label="Images">
                    <button
                        :class="{ active: images === 'none' }" title="Images blocked, like Outlook by default"
                        @click="setImages('none')"
                    >
                        <ImageOff class="icon-sm" />Blocked
                    </button>
                    <button
                        :class="{ active: images === 'local' }" title="Embedded and local images only"
                        @click="setImages('local')"
                    >
                        <Image class="icon-sm" />Local
                    </button>
                    <button
                        :class="{ active: images === 'all' }" title="Load remote images too"
                        @click="setImages('all')"
                    >
                        All
                    </button>
                </div>
                <label class="switch">
                    <input v-model="dark" type="checkbox"><span class="track" />Dark mode
                </label>
                <button class="btn" :class="{ active: compare }" @click="compare = ! compare">
                    <Columns2 class="icon" />{{ compare ? 'Single view' : 'Compare clients' }}
                </button>
            </div>
        </div>

        <InboxListPreview
            v-if="mode === 'inbox' && report" :report="report" :sender="sender" :sender-seed="senderSeed"
        />

        <div v-if="mode === 'message'" class="callout" :class="selected?.id === 'outlook-windows' ? 'warning' : ''">
            <InfoIcon class="icon" />
            <span v-if="compare">
                Every client side by side. Each is an approximation: unsupported CSS is removed per client.
            </span>
            <span v-else-if="selected?.id === 'outlook-windows'">
                Outlook for Windows renders with the Word engine. This preview applies
                <code>&lt;!--[if mso]&gt;</code> blocks and the Word rules: padding only in table cells, max-width only
                on tables, no CSS sizes on images, no <code>margin: auto</code>, web fonts replaced. Spacing and tables
                can still differ. Treat it as a sketch.
            </span>
            <span v-else-if="selected">
                Approximation of {{ label(selected.id, selected.name) }}: unsupported CSS is
                removed{{ dark ? ' and the client\'s dark mode is simulated' : '' }}. Not a screenshot of the real app.
            </span>
            <span v-else>
                The HTML exactly as sent. Pick a client to see an approximation of how it renders there.
            </span>
        </div>

        <div v-if="mode === 'message'" class="canvas" :class="{ dark }">
            <template v-if="! compare">
                <div v-if="device === 'phone'" class="phone">
                    <div class="screen">
                        <div class="status-bar"><span>9:41</span><span class="phone-notch" /><span>100%</span></div>
                        <iframe
                            :key="url(client)" :src="url(client)" class="frame" title="Email preview"
                            sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
                        />
                    </div>
                </div>
                <div v-else class="window" :style="{ width: width === null ? '100%' : `${width}px` }">
                    <div class="window-bar">
                        <span class="dots"><i /><i /><i /></span>
                        <span class="window-title">
                            <ClientTile v-if="selected" :id="selected.id" :name="selected.name" :size="16" />
                            {{ selected ? label(selected.id, selected.name) : 'Original HTML' }}
                            <span class="faint">· {{ width === null ? 'full width' : `${width}px` }}</span>
                        </span>
                    </div>
                    <iframe
                        :key="url(client)" :src="url(client)" class="frame" title="Email preview"
                        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" @load="fit"
                    />
                </div>
            </template>
            <div v-else class="compare">
                <div
                    v-for="option in clients" :key="option.id" class="window"
                    :style="{ width: `min(${Math.min(width ?? 600, 600)}px, 100%)` }"
                >
                    <div class="window-bar">
                        <span class="window-title">
                            <ClientTile :id="option.id" :name="option.name" :size="16" />
                            {{ label(option.id, option.name) }}
                        </span>
                    </div>
                    <iframe
                        :key="url(option.id)" :src="url(option.id)" class="frame compare-frame"
                        :title="`Preview in ${option.name}`"
                        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
                    />
                </div>
            </div>
        </div>
    </div>
</template>

<style scoped>
.preview {
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px;
}

.group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
}

.btn.active {
    border-color: var(--accent);
    color: var(--accent-text);
    background: var(--accent-soft);
}

.callout code {
    font-size: 12px;
}

.canvas {
    display: flex;
    justify-content: safe center;
    padding: 28px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background-color: var(--surface-2);
    background-image: radial-gradient(var(--canvas-dot) 1px, transparent 1px);
    background-size: 16px 16px;
    overflow-x: auto;
}

.window {
    flex-shrink: 0;
    max-width: 100%;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: #fff;
    box-shadow: var(--shadow-lg);
}

.canvas.dark .window {
    background: #1f1f1f;
}

.window-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    height: 36px;
    padding: 0 12px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
}

.dots {
    display: flex;
    gap: 6px;
}

.dots i {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--border-strong);
}

.window-title {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--text-2);
}

.frame {
    display: block;
    width: 100%;
    height: 480px;
    border: none;
    background: transparent;
}

.phone {
    position: relative;
    flex-shrink: 0;
    width: 399px;
    padding: 12px;
    border-radius: 44px;
    background: #1b1b1f;
    box-shadow: var(--shadow-lg), inset 0 0 0 2px #3a3a40;
}

.screen {
    overflow: hidden;
    border-radius: 32px;
    background: #fff;
}

.status-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 38px;
    padding: 0 26px;
    font-size: 12px;
    font-weight: 600;
    color: #111;
}

.phone-notch {
    width: 92px;
    height: 24px;
    border-radius: 12px;
    background: #000;
}

.phone .frame {
    height: 722px;
}

.canvas.dark .screen {
    background: #1f1f1f;
}

.canvas.dark .status-bar {
    color: #eee;
}

.compare {
    display: flex;
    flex-wrap: wrap;
    justify-content: safe center;
    width: 100%;
    gap: 20px;
}

.compare-frame {
    height: 560px;
}

@media (max-width: 1100px) {
    .device-label {
        display: none;
    }
}

@media (max-width: 760px) {
    .toolbar {
        padding: 8px;
    }

    .group,
    .group .select,
    .group .select select {
        width: 100%;
    }

    .canvas {
        padding: 12px 8px;
    }

    .phone {
        width: 100%;
        max-width: 399px;
        padding: 8px;
        border-radius: 36px;
    }

    .phone .frame {
        height: 640px;
    }

    .screen {
        border-radius: 28px;
    }
}
</style>
