<script setup lang="ts">
import {
    ArrowRight,
    Check,
    ChevronRight,
    CircleAlert,
    CircleCheck,
    Code,
    Copy,
    Download,
    Info as InfoIcon,
    TriangleAlert,
    X,
} from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { copyText, type OutlookFixId, type OutlookFixResult } from '../api'
import ScoreRing from './ScoreRing.vue'

const props = defineProps<{
    messageId: string
}>()

const emit = defineEmits<{
    close: []
    'show-source': [offset: number]
}>()

const VISIBLE_CHANGES = 20

const result = ref<OutlookFixResult | null>(null)
const selected = ref<Set<OutlookFixId> | null>(null)
const open = ref<Set<OutlookFixId>>(new Set())
const loading = ref(false)
const error = ref<string | null>(null)
const copied = ref(false)
const copyError = ref(false)

const available = computed(() => (result.value?.fixes ?? []).filter((fix) => fix.changes.length > 0))
const chosen = computed(() => available.value.filter((fix) => selected.value?.has(fix.id) ?? true))
const total = computed(() => chosen.value.reduce((sum, fix) => sum + fix.changes.length, 0))
const remaining = computed(() => (result.value?.remaining ?? []).filter((issue) => issue.severity !== 'info'))
const downloadUrl = computed(() => `/api/messages/${props.messageId}/outlook-fix.html?fixes=`
    + chosen.value.map((fix) => fix.id).join(','))

const load = async () => {
    loading.value = true
    error.value = null

    try {
        const response = await fetch(`/api/messages/${props.messageId}/outlook-fix`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(selected.value === null ? {} : {
                fixes: [...selected.value],
            }),
        })

        if (! response.ok) {
            throw new Error(`${response.status} ${response.statusText}`)
        }

        result.value = await response.json() as OutlookFixResult
    } catch (exception) {
        error.value = exception instanceof Error ? exception.message : String(exception)
    } finally {
        loading.value = false
    }
}

const toggleFix = async (id: OutlookFixId) => {
    const next = new Set(selected.value ?? available.value.map((fix) => fix.id))

    if (next.has(id)) {
        next.delete(id)
    } else {
        next.add(id)
    }

    selected.value = next
    await load()
}

const toggleOpen = (id: OutlookFixId) => {
    const next = new Set(open.value)

    if (next.has(id)) {
        next.delete(id)
    } else {
        next.add(id)
    }

    open.value = next
}

const copy = async () => {
    if (result.value === null) {
        return
    }

    copyError.value = false

    try {
        await copyText(result.value.html)
    } catch {
        copyError.value = true

        return
    }

    copied.value = true
    window.setTimeout(() => {
        copied.value = false
    }, 1600)
}

const showSource = (offset: number) => {
    emit('show-source', offset)
    emit('close')
}

const segments = (before: string, after: string): Array<{
    text: string
    added: boolean
}> => {
    const index = after.indexOf(before)

    if (before !== '' && index !== -1) {
        return [
            {
                text: after.slice(0, index),
                added: true,
            },
            {
                text: before,
                added: false,
            },
            {
                text: after.slice(index + before.length),
                added: true,
            },
        ].filter((segment) => segment.text !== '')
    }

    let start = 0

    while (start < before.length && before[start] === after[start]) {
        start++
    }

    let end = 0

    while (end < before.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) {
        end++
    }

    return [
        {
            text: after.slice(0, start),
            added: false,
        },
        {
            text: after.slice(start, after.length - end),
            added: true,
        },
        {
            text: after.slice(after.length - end),
            added: false,
        },
    ].filter((segment) => segment.text !== '')
}

const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
        emit('close')
    }
}

onMounted(async () => {
    window.addEventListener('keydown', onKey)
    await load()
})

onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
    <Teleport to="body">
        <div class="backdrop" @mousedown.self="emit('close')">
            <div class="dialog card" role="dialog" aria-modal="true" aria-labelledby="outlook-fix-title">
                <header>
                    <h2 id="outlook-fix-title">Fix for Outlook</h2>
                    <button class="btn ghost icon-only" title="Close" @click="emit('close')"><X class="icon" /></button>
                </header>
                <div class="body">
                    <p v-if="error" class="status error" role="alert">{{ error }}</p>
                    <template v-else-if="result">
                        <div class="callout info">
                            <InfoIcon class="icon-sm" />
                            <span>
                                The fixes add markup that only Outlook for Windows reads (tables inside
                                <code>&lt;!--[if mso]&gt;</code>, <code>mso-</code> styles) and attributes other
                                clients ignore. This is the generated HTML: make the same changes in your template.
                            </span>
                        </div>

                        <div class="scores" :class="{ loading }">
                            <div class="score">
                                <ScoreRing :score="result.score.before" :size="48" :stroke="5" />
                                <span class="muted">Now</span>
                            </div>
                            <ArrowRight class="icon arrow" />
                            <div class="score">
                                <ScoreRing :score="result.score.after" :size="48" :stroke="5" />
                                <span class="muted">After the fixes</span>
                            </div>
                            <p class="score-text">
                                <strong>Outlook for Windows (classic)</strong>
                                <span class="muted">
                                    {{ total }} {{ total === 1 ? 'change' : 'changes' }} selected,
                                    {{ remaining.length }} {{ remaining.length === 1 ? 'feature' : 'features' }} left
                                    to fix by hand
                                </span>
                            </p>
                        </div>

                        <section>
                            <h3>Automatic fixes</h3>
                            <div v-if="available.length === 0" class="empty-state">
                                <span class="empty-icon"><CircleCheck class="icon ok" /></span>
                                <h3>Nothing to fix automatically</h3>
                                <p>Postroom found no Outlook problem it can fix safely in this email.</p>
                            </div>
                            <ul v-else class="fixes">
                                <li v-for="fix in available" :key="fix.id" class="fix" :class="{ off: ! fix.applied }">
                                    <div class="fix-row">
                                        <label class="switch">
                                            <input
                                                type="checkbox" :checked="selected?.has(fix.id) ?? true"
                                                :disabled="loading" :aria-label="fix.title"
                                                @change="toggleFix(fix.id)"
                                            ><span class="track" />
                                        </label>
                                        <button
                                            class="fix-head" :aria-expanded="open.has(fix.id)"
                                            @click="toggleOpen(fix.id)"
                                        >
                                            <span class="fix-text">
                                                <strong>{{ fix.title }}</strong>
                                                <span class="muted">{{ fix.description }}</span>
                                            </span>
                                            <span class="badge">{{ fix.changes.length }}</span>
                                            <ChevronRight class="icon-sm chevron" />
                                        </button>
                                    </div>
                                    <ol v-if="open.has(fix.id)" class="changes">
                                        <li
                                            v-for="(change, index) in fix.changes.slice(0, VISIBLE_CHANGES)"
                                            :key="index" class="change"
                                        >
                                            <pre class="mono code before"><span
                                                class="sign"
                                            >−</span>{{ change.before }}</pre>
                                            <pre class="mono code after"><span class="sign">+</span><template
                                                v-for="(segment, part) in segments(change.before, change.after)"
                                                :key="part"
                                            ><mark v-if="segment.added">{{ segment.text }}</mark><template
                                                v-else
                                            >{{ segment.text }}</template></template></pre>
                                            <button class="btn ghost small" @click="showSource(change.offset)">
                                                <Code class="icon-sm" />Show in source
                                            </button>
                                        </li>
                                        <li v-if="fix.changes.length > VISIBLE_CHANGES" class="muted more">
                                            And {{ fix.changes.length - VISIBLE_CHANGES }} more of the same kind.
                                        </li>
                                    </ol>
                                </li>
                            </ul>
                        </section>

                        <section v-if="remaining.length > 0">
                            <h3>Still to fix by hand</h3>
                            <ul class="remaining">
                                <li v-for="issue in remaining" :key="issue.slug" :class="issue.severity">
                                    <CircleAlert v-if="issue.severity === 'error'" class="icon-sm" />
                                    <TriangleAlert v-else class="icon-sm" />
                                    <span>{{ issue.title }}</span>
                                    <span class="faint">{{ issue.count }}×</span>
                                </li>
                            </ul>
                            <p class="muted hint">
                                The Compatibility tab explains each of them with the fix.
                            </p>
                        </section>
                    </template>
                    <p v-else class="muted">Checking the email…</p>
                </div>
                <footer>
                    <p v-if="copyError" class="copy-error" role="alert">
                        The browser did not allow copying. Download the HTML instead.
                    </p>
                    <button class="btn" @click="emit('close')">Close</button>
                    <a
                        class="btn" :class="{ disabled: total === 0 }" :href="downloadUrl" download
                        :aria-disabled="total === 0"
                    >
                        <Download class="icon" />Download HTML
                    </a>
                    <button class="btn primary" :disabled="result === null || total === 0 || loading" @click="copy">
                        <Check v-if="copied" class="icon" /><Copy v-else class="icon" />
                        {{ copied ? 'Copied' : 'Copy fixed HTML' }}
                    </button>
                </footer>
            </div>
        </div>
    </Teleport>
</template>

<style scoped>
.backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    padding: 24px;
    background: rgb(0 0 0 / 0.35);
    backdrop-filter: blur(2px);
}

.dialog {
    display: flex;
    flex-direction: column;
    width: min(820px, 100%);
    min-width: 0;
    max-height: calc(100dvh - 48px);
    box-shadow: var(--shadow-lg);
}

header,
footer {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 14px 18px;
}

header {
    justify-content: space-between;
    border-bottom: 1px solid var(--border);
}

footer {
    justify-content: flex-end;
    flex-wrap: wrap;
    border-top: 1px solid var(--border);
}

h2 {
    margin: 0;
    font-size: 16px;
}

.body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 20px;
    padding: 18px;
    overflow-y: auto;
}

section {
    min-width: 0;
}

section > h3 {
    margin: 0 0 10px;
    font-size: 13.5px;
}

.callout code {
    font-size: 12px;
}

.scores {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
    transition: opacity 0.15s;
}

.scores.loading {
    opacity: 0.6;
}

.score {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    font-size: 12px;
}

.arrow {
    color: var(--faint);
}

.score-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0 0 0 10px;
    font-size: 13px;
}

.fixes {
    margin: 0;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    list-style: none;
}

.fix + .fix {
    border-top: 1px solid var(--border);
}

.fix-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
}

.fix-head {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
}

.fix-text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 13px;
}

.fix-text .muted {
    font-size: 12.5px;
}

.fix.off .fix-text {
    opacity: 0.55;
}

.chevron {
    flex-shrink: 0;
    color: var(--faint);
    transition: transform 0.15s;
}

.fix-head[aria-expanded="true"] .chevron {
    transform: rotate(90deg);
}

.changes {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin: 0;
    padding: 0 12px 12px 58px;
    list-style: none;
}

.change {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    min-width: 0;
}

.code {
    width: 100%;
    margin: 0;
    padding: 6px 10px;
    overflow-x: auto;
    border-radius: var(--radius-sm);
    font-size: 12px;
    white-space: pre-wrap;
    word-break: break-all;
}

.code .sign {
    display: inline-block;
    width: 14px;
    color: var(--faint);
    user-select: none;
}

.code.before {
    background: var(--error-soft);
    color: var(--text-2);
}

.code.after {
    background: var(--success-soft);
    color: var(--text-2);
}

.code mark {
    border-radius: 3px;
    background: color-mix(in srgb, var(--success-text) 22%, transparent);
    color: var(--text);
}

.btn.small {
    height: 26px;
    padding: 0 8px;
    font-size: 12px;
}

.more {
    font-size: 12.5px;
}

.remaining {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0 0 8px;
    padding: 0;
    list-style: none;
    font-size: 13px;
}

.remaining li {
    display: flex;
    align-items: center;
    gap: 8px;
}

.remaining li.error .icon-sm {
    color: var(--error-text);
}

.remaining li.warning .icon-sm {
    color: var(--warning-text);
}

.hint {
    margin: 0;
    font-size: 12.5px;
}

.status.error {
    margin: 0;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--error-soft);
    color: var(--error-text);
    font-size: 13px;
}

.copy-error {
    flex: 1 1 220px;
    margin: 0;
    color: var(--error-text);
    font-size: 12.5px;
}

.btn.disabled {
    opacity: 0.5;
    pointer-events: none;
}

@media (max-width: 760px) {
    .backdrop {
        padding: 12px;
    }

    .dialog {
        max-height: calc(100dvh - 24px);
    }

    .scores {
        flex-wrap: wrap;
    }

    .score-text {
        flex-basis: 100%;
        margin: 4px 0 0;
    }

    .changes {
        padding-left: 12px;
    }

    footer .btn {
        flex: 1;
        justify-content: center;
    }
}
</style>
