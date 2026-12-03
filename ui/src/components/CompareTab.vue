<script setup lang="ts">
import { ArrowRight, ChevronDown, GitCompareArrows } from 'lucide-vue-next'
import { computed, onMounted, ref, watch } from 'vue'
import { api, clientMeta, formatTime, scoreTone, type Info, type MessageDiff, type MessageSummary } from '../api'

const props = defineProps<{
    id: string
    info: Info | null
    preferredId: string | null
}>()

type View = 'preview' | 'html' | 'text'

const candidates = ref<MessageSummary[]>([])
const otherId = ref('')
const diff = ref<MessageDiff | null>(null)
const view = ref<View>('preview')
const client = ref('')
const changesOnly = ref(true)
const loaded = ref(false)
const clients = computed(() => props.info?.clients.filter((candidate) => candidate.hasData) ?? [])
const lines = computed(() => {
    const all = diff.value === null ? [] : view.value === 'text' ? diff.value.text : diff.value.html

    if (! changesOnly.value) {
        return all
    }

    return all.filter((line, index) => line.op !== 'same' || all.slice(Math.max(0, index - 2), index + 3)
        .some((near) => near.op !== 'same'))
})
const changes = computed(() => (diff.value?.html ?? []).filter((line) => line.op !== 'same').length)
const delta = computed(() => diff.value === null || diff.value.before.score === null || diff.value.after.score === null
    ? null
    : diff.value.after.score - diff.value.before.score)

const clientLabel = (id: string, name: string) => {
    const meta = clientMeta(id, name)

    return `${meta.product} · ${meta.platform}`
}

const previewUrl = (id: string) => `/api/messages/${id}/preview?${new URLSearchParams({
    client: client.value,
}).toString()}`

const load = async () => {
    diff.value = otherId.value === '' ? null : await api<MessageDiff>(`/api/messages/${props.id}/diff/${otherId.value}`)
}

watch(otherId, load)

onMounted(async () => {
    const [list, previous] = await Promise.all([
        api<{
            messages: MessageSummary[]
        }>('/api/messages?limit=100'),
        api<MessageSummary>(`/api/messages/${props.id}/previous`).catch(() => null),
    ])

    candidates.value = list.messages.filter((message) => message.id !== props.id)
    otherId.value = props.preferredId ?? previous?.id ?? ''
    loaded.value = true
})
</script>

<template>
    <div class="compare">
        <div class="toolbar card">
            <GitCompareArrows class="icon faint" />
            <span class="muted">Compare with</span>
            <div class="select grow">
                <select v-model="otherId" aria-label="Message to compare with">
                    <option value="">Choose an earlier version…</option>
                    <option v-for="message in candidates" :key="message.id" :value="message.id">
                        {{ message.subject || '(no subject)' }} · {{ formatTime(message.createdAt) }}
                    </option>
                </select>
                <ChevronDown class="icon-sm chevron" />
            </div>
        </div>

        <div v-if="loaded && otherId === ''" class="empty-state card">
            <span class="empty-icon"><GitCompareArrows class="icon" /></span>
            <h3>Compare two versions of a template</h3>
            <p>
                Send the email again after a change, then pick the earlier one here. Messages with the same subject are
                picked automatically.
            </p>
        </div>

        <template v-if="diff">
            <section class="summary card">
                <div class="side">
                    <span class="label">Before</span>
                    <strong>{{ diff.before.subject || '(no subject)' }}</strong>
                    <span class="muted">{{ formatTime(diff.before.createdAt) }}</span>
                </div>
                <div class="scores">
                    <span class="score" :class="scoreTone(diff.before.score)">{{ diff.before.score ?? '–' }}%</span>
                    <ArrowRight class="icon faint" />
                    <span class="score" :class="scoreTone(diff.after.score)">{{ diff.after.score ?? '–' }}%</span>
                    <span v-if="delta !== null && delta !== 0" class="badge" :class="delta > 0 ? 'success' : 'error'">
                        {{ delta > 0 ? '+' : '' }}{{ delta }}
                    </span>
                </div>
                <div class="side right">
                    <span class="label">This message</span>
                    <strong>{{ diff.after.subject || '(no subject)' }}</strong>
                    <span class="muted">{{ changes }} changed HTML lines</span>
                </div>
            </section>
            <section v-if="diff.addedFeatures.length + diff.removedFeatures.length > 0" class="features card">
                <div v-if="diff.addedFeatures.length > 0">
                    <span class="label">New risky features</span>
                    <span v-for="feature in diff.addedFeatures" :key="feature" class="badge error">{{ feature }}</span>
                </div>
                <div v-if="diff.removedFeatures.length > 0">
                    <span class="label">Fixed or removed</span>
                    <span v-for="feature in diff.removedFeatures" :key="feature" class="badge success">
                        {{ feature }}
                    </span>
                </div>
            </section>

            <div class="view-bar">
                <div class="segmented">
                    <button :class="{ active: view === 'preview' }" @click="view = 'preview'">Side by side</button>
                    <button :class="{ active: view === 'html' }" @click="view = 'html'">HTML changes</button>
                    <button :class="{ active: view === 'text' }" @click="view = 'text'">Text changes</button>
                </div>
                <div v-if="view === 'preview'" class="select">
                    <select v-model="client" aria-label="Client">
                        <option value="">Original HTML</option>
                        <option v-for="option in clients" :key="option.id" :value="option.id">
                            {{ clientLabel(option.id, option.name) }}
                        </option>
                    </select>
                    <ChevronDown class="icon-sm chevron" />
                </div>
                <label v-else class="switch">
                    <input v-model="changesOnly" type="checkbox"><span class="track" />Only changes
                </label>
            </div>

            <div v-if="view === 'preview'" class="side-by-side">
                <div v-for="(side, index) in [diff.before, diff.after]" :key="side.id" class="pane card">
                    <div class="pane-title">{{ index === 0 ? 'Before' : 'After' }}</div>
                    <iframe
                        :key="previewUrl(side.id)" :src="previewUrl(side.id)" class="frame" :title="`${index === 0
                            ? 'Before' : 'After'} preview`" sandbox="allow-same-origin allow-popups"
                    />
                </div>
            </div>
            <div v-else class="diff card mono">
                <p v-if="lines.length === 0" class="muted none">No differences.</p>
                <div v-for="(line, index) in lines" :key="index" class="diff-line" :class="line.op">
                    <span class="num">{{ line.left ?? '' }}</span>
                    <span class="num">{{ line.right ?? '' }}</span>
                    <span class="sign">{{ line.op === 'added' ? '+' : line.op === 'removed' ? '−' : '' }}</span>
                    <span class="text">{{ line.text }}</span>
                </div>
            </div>
        </template>
    </div>
</template>

<style scoped>
.compare {
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.toolbar {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
}

.grow {
    flex: 1;
}

.grow select {
    width: 100%;
}

.summary {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 16px;
    padding: 16px 18px;
}

.side {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    font-size: 13px;
}

.side strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.side.right {
    text-align: right;
}

.label {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--muted);
}

.scores {
    display: flex;
    align-items: center;
    gap: 10px;
}

.score {
    font-size: 22px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
}

.score.success {
    color: var(--success-text);
}

.score.warning {
    color: var(--warning-text);
}

.score.error {
    color: var(--error-text);
}

.features {
    display: flex;
    flex-wrap: wrap;
    gap: 12px 24px;
    padding: 12px 18px;
}

.features > div {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
}

.view-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
}

.side-by-side {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
}

.pane {
    overflow: hidden;
}

.pane-title {
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--surface-2);
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text-2);
}

.frame {
    display: block;
    width: 100%;
    height: 640px;
    border: none;
    background: #fff;
}

.diff {
    padding: 6px 0;
    overflow-x: auto;
    line-height: 1.6;
}

.none {
    padding: 12px 16px;
    margin: 0;
}

.diff-line {
    display: flex;
    min-width: max-content;
}

.num {
    width: 46px;
    padding-right: 10px;
    text-align: right;
    color: var(--faint);
    user-select: none;
}

.sign {
    width: 18px;
    text-align: center;
    user-select: none;
}

.text {
    padding-right: 16px;
    white-space: pre;
    color: var(--text-2);
}

.diff-line.added {
    background: var(--success-soft);
}

.diff-line.added .sign,
.diff-line.added .text {
    color: var(--success-text);
}

.diff-line.removed {
    background: var(--error-soft);
}

.diff-line.removed .sign,
.diff-line.removed .text {
    color: var(--error-text);
}

@media (max-width: 1100px) {
    .side-by-side {
        grid-template-columns: 1fr;
    }
}

@media (max-width: 760px) {
    .summary {
        grid-template-columns: minmax(0, 1fr);
        text-align: left;
    }

    .side.right {
        text-align: left;
    }

    .view-bar {
        flex-wrap: wrap;
    }
}
</style>
