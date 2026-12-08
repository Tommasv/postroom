<script setup lang="ts">
import {
    ArrowLeft,
    Check,
    ChevronDown,
    Code,
    Copy,
    Download,
    Eye,
    FileCode,
    FileText,
    List,
    Flag,
    GitCompareArrows,
    Link2,
    Paperclip,
    Pin,
    TrendingDown,
    ShieldCheck,
    Trash2,
} from 'lucide-vue-next'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
    api,
    copyText,
    formatSize,
    parsePerson,
    providerName,
    scoreTone,
    send,
    type Address,
    type Info,
    type MessageDetail,
    type Report,
} from '../api'
import ApiCard from './ApiCard.vue'
import AvatarBadge from './AvatarBadge.vue'
import CompatibilityTab from './CompatibilityTab.vue'
import PreviewTab from './PreviewTab.vue'
import CalendarCard from './CalendarCard.vue'
import CompareTab from './CompareTab.vue'
import LinksTab from './LinksTab.vue'
import SourceView from './SourceView.vue'
import { formatHtml, hasLongLines, identityView } from '../format'

const props = defineProps<{
    id: string
    info: Info | null
}>()

defineEmits<{
    delete: []
    search: [query: string]
}>()

type Tab = 'preview' | 'compatibility' | 'compare' | 'links' | 'html' | 'text' | 'headers' | 'raw' | 'attachments'

const router = useRouter()
const message = ref<MessageDetail | null>(null)
const report = ref<Report | null>(null)
const raw = ref<string | null>(null)
const tab = ref<Tab>('preview')
const sourceTarget = ref<{
    offset: number
    seq: number
} | null>(null)
const FORMAT_KEY = 'postroom.formatHtml'
const storedFormat = window.localStorage.getItem(FORMAT_KEY)
const formatted = ref(storedFormat === '1')
const error = ref<string | null>(null)
const showDetails = ref(false)
const headerFilter = ref('')
const copied = ref(false)

const togglePin = async () => {
    if (message.value === null) {
        return
    }

    message.value.pinned = ! message.value.pinned
    await send(`/api/messages/${props.id}`, 'PATCH', {
        pinned: message.value.pinned,
    })
}

const toggleBaseline = async () => {
    if (message.value === null) {
        return
    }

    message.value.isBaseline = ! message.value.isBaseline
    message.value.pinned = message.value.pinned || message.value.isBaseline
    await send(`/api/messages/${props.id}/baseline`, message.value.isBaseline ? 'PUT' : 'DELETE')
}

const compareWith = ref<string | null>(null)

const openBaselineComparison = () => {
    compareWith.value = report.value?.baseline?.id ?? null
    tab.value = 'compare'
}

const files = computed(() => message.value?.attachments ?? [])
const hasEvents = computed(() => message.value?.calendar.some((calendar) => calendar.events.length > 0) ?? false)
const sender = computed(() => message.value === null
    ? null
    : parsePerson(message.value.from, message.value.envelopeFrom))
const received = computed(() => message.value === null ? '' : new Date(message.value.createdAt).toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short',
}))
const headers = computed(() => (message.value?.headers ?? []).filter(([name, value]) => headerFilter.value === ''
    || `${name} ${value}`.toLowerCase().includes(headerFilter.value.toLowerCase())))
const sourceView = computed(() => {
    const html = message.value?.html ?? ''

    return formatted.value ? formatHtml(html) : identityView(html)
})
const viewLineStarts = computed(() => {
    const starts = [0]
    const text = sourceView.value.text

    for (let index = 0; index < text.length; index++) {
        if (text.charCodeAt(index) === 10) {
            starts.push(index + 1)
        }
    }

    return starts
})

const lineOf = (offset: number): number => {
    const position = sourceView.value.toView(offset)
    const starts = viewLineStarts.value
    let low = 0
    let high = starts.length - 1

    while (low < high) {
        const middle = Math.ceil((low + high) / 2)

        if (starts[middle] <= position) {
            low = middle
        } else {
            high = middle - 1
        }
    }

    return low + 1
}

const setFormatted = (value: boolean) => {
    formatted.value = value
    window.localStorage.setItem(FORMAT_KEY, value ? '1' : '0')
}

const addresses = (list: Address[]) => list
    .map((entry) => entry.name === '' ? entry.address : `${entry.name} <${entry.address}>`)
    .join(', ')

const tabBar = ref<HTMLElement | null>(null)

const revealActiveTab = async () => {
    await nextTick()
    tabBar.value?.querySelector('button.active')?.scrollIntoView({
        block: 'nearest',
        inline: 'center',
    })
}

watch(tab, revealActiveTab)

const select = async (next: Tab) => {
    tab.value = next

    if (next === 'raw' && raw.value === null) {
        raw.value = await (await fetch(`/api/messages/${props.id}/raw`)).text()
    }
}

const showSource = async (offset: number) => {
    tab.value = 'html'
    await nextTick()
    sourceTarget.value = {
        offset,
        seq: (sourceTarget.value?.seq ?? 0) + 1,
    }
}

const copyRaw = async () => {
    await copyText(raw.value ?? '')
    copied.value = true
    setTimeout(() => {
        copied.value = false
    }, 1500)
}

onMounted(async () => {
    try {
        message.value = await api<MessageDetail>(`/api/messages/${props.id}`)
        report.value = await api<Report>(`/api/messages/${props.id}/report`)

        if (storedFormat === null) {
            formatted.value = hasLongLines(message.value.html ?? '')
        }

        if (message.value.html === null && message.value.calendar.length === 0) {
            tab.value = 'text'
        }
    } catch (exception) {
        error.value = String(exception)
    }
})
</script>

<template>
    <p v-if="error" class="load-error">{{ error }}</p>
    <article v-else-if="message && sender" class="message">
        <header class="head">
            <div class="head-top">
                <button class="btn ghost icon-only back" title="Back to the inbox" @click="router.push('/')">
                    <ArrowLeft class="icon" />
                </button>
                <h1>{{ message.subject || '(no subject)' }}</h1>
                <div class="actions">
                    <a class="btn" :href="`/api/messages/${message.id}/raw`" :download="`${message.id}.eml`">
                        <Download class="icon" /><span class="eml-label">.eml</span>
                    </a>
                    <button
                        class="btn icon-only" :class="{ pinned: message.isBaseline }"
                        :title="message.isBaseline
                            ? 'This is the baseline for this subject. Click to remove it.'
                            : 'Set as baseline: later versions with the same subject are compared with this one'"
                        @click="toggleBaseline"
                    >
                        <Flag class="icon" />
                    </button>
                    <button
                        class="btn icon-only" :class="{ pinned: message.pinned }"
                        :title="message.pinned ? 'Unpin' : 'Pin: keep it when cleaning up'" @click="togglePin"
                    >
                        <Pin class="icon" />
                    </button>
                    <button class="btn danger icon-only" title="Delete message" @click="$emit('delete')">
                        <Trash2 class="icon" />
                    </button>
                </div>
            </div>
            <div class="people">
                <AvatarBadge :name="sender.name" :seed="sender.address" :size="40" />
                <div class="people-text">
                    <div class="from-line">
                        <span class="from-name">{{ sender.name }}</span>
                        <span v-if="sender.name !== sender.address" class="from-address">
                            &lt;{{ sender.address }}&gt;
                        </span>
                    </div>
                    <div class="to-line">
                        to {{ message.to || message.envelopeTo.join(', ') }}
                        <template v-if="message.cc.length > 0"> · cc {{ addresses(message.cc) }}</template>
                    </div>
                </div>
                <div class="meta-right">
                    <span>{{ received }}</span>
                    <button class="details-toggle" :class="{ open: showDetails }" @click="showDetails = ! showDetails">
                        Details <ChevronDown class="icon-sm" />
                    </button>
                </div>
            </div>
            <dl v-if="showDetails" class="details">
                <dt>Envelope from</dt>
                <dd class="mono">{{ message.envelopeFrom || '—' }}</dd>
                <dt>Envelope to</dt>
                <dd class="mono">{{ message.envelopeTo.join(', ') }}</dd>
                <template v-if="message.replyTo.length > 0">
                    <dt>Reply-To</dt>
                    <dd>{{ addresses(message.replyTo) }}</dd>
                </template>
                <dt>Message-ID</dt>
                <dd class="mono">{{ message.messageId ?? '—' }}</dd>
                <template v-if="message.api">
                    <dt>Received via</dt>
                    <dd>{{ providerName(message.api.provider) }} API</dd>
                </template>
                <template v-else>
                    <dt>HELO</dt>
                    <dd class="mono">{{ message.helo || '—' }}</dd>
                </template>
                <dt>Size</dt>
                <dd>{{ formatSize(message.size) }}</dd>
            </dl>
            <nav ref="tabBar" class="tabs" role="tablist">
                <button :class="{ active: tab === 'preview' }" @click="select('preview')">
                    <Eye class="icon" /><span class="tab-label primary">Preview</span>
                </button>
                <button
                    :class="{ active: tab === 'compatibility' }"
                    @click="select('compatibility')"
                >
                    <ShieldCheck class="icon" /><span class="tab-label primary">Compatibility</span>
                    <span v-if="report && report.score !== null" class="tab-score" :class="scoreTone(report.score)">
                        {{ report.score }}%
                    </span>
                </button>
                <button
                    v-if="message.html !== null" :class="{ active: tab === 'html' }" title="HTML source"
                    @click="select('html')"
                >
                    <Code class="icon" /><span class="tab-label">HTML</span>
                </button>
                <button :class="{ active: tab === 'compare' }" @click="select('compare')">
                    <GitCompareArrows class="icon" /><span class="tab-label">Compare</span>
                </button>
                <button :class="{ active: tab === 'links' }" @click="select('links')">
                    <Link2 class="icon" /><span class="tab-label">Links &amp; codes</span>
                </button>
                <button :class="{ active: tab === 'text' }" title="Text" @click="select('text')">
                    <FileText class="icon" /><span class="tab-label">Text</span>
                </button>
                <button :class="{ active: tab === 'headers' }" title="Headers" @click="select('headers')">
                    <List class="icon" /><span class="tab-label">Headers</span>
                </button>
                <button :class="{ active: tab === 'raw' }" title="Raw source" @click="select('raw')">
                    <FileCode class="icon" /><span class="tab-label">Raw</span>
                </button>
                <button :class="{ active: tab === 'attachments' }" title="Attachments" @click="select('attachments')">
                    <Paperclip class="icon" /><span class="tab-label">Attachments</span>
                    <span v-if="files.length > 0" class="tab-count">{{ files.length }}</span>
                </button>
            </nav>
        </header>

        <section class="body">
            <div v-if="report?.baseline?.regressed" class="regression">
                <TrendingDown class="icon" />
                <div>
                    <strong>Worse than the baseline</strong>
                    <span>
                        <template v-if="report.baseline.scoreDelta !== null && report.baseline.scoreDelta < 0">
                            Score {{ report.baseline.scoreDelta }} points.
                        </template>
                        <template v-if="report.baseline.addedFeatures.length > 0">
                            New risky features: {{ report.baseline.addedFeatures.join(', ') }}.
                        </template>
                        <template v-if="report.baseline.errorDelta > 0">
                            {{ report.baseline.errorDelta }} more errors.
                        </template>
                    </span>
                </div>
                <button class="btn" @click="openBaselineComparison">Compare with baseline</button>
            </div>
            <div v-else-if="report?.baseline" class="baseline-ok">
                <Flag class="icon-sm" />No regression against the baseline for this subject.
                <button class="link" @click="openBaselineComparison">Compare</button>
            </div>
            <ApiCard
                v-if="message.api && (tab === 'preview' || tab === 'text')" :api="message.api"
                @search="$emit('search', $event)"
            />
            <CalendarCard
                v-if="(tab === 'preview' || tab === 'text') && hasEvents"
                :calendars="message.calendar"
            />
            <PreviewTab
                v-if="tab === 'preview'" :id="message.id" :info="info" :report="report" :sender="sender.name"
                :sender-seed="sender.address"
            />
            <CompareTab
                v-else-if="tab === 'compare'" :id="message.id" :info="info"
                :preferred-id="compareWith ?? report?.baseline?.id ?? null"
            />
            <LinksTab v-else-if="tab === 'links'" :id="message.id" />
            <CompatibilityTab
                v-else-if="tab === 'compatibility' && report" :report="report" :message-id="message.id"
                :line-of="lineOf" @show-source="showSource"
            />
            <SourceView
                v-else-if="tab === 'html'" :message-id="message.id" :view="sourceView" :report="report"
                :formatted="formatted" :target="sourceTarget" @update:formatted="setFormatted"
            />
            <div v-else-if="tab === 'text'" class="card text-card">
                <pre v-if="message.text">{{ message.text }}</pre>
                <p v-else-if="message.html === null && message.api?.template?.rendered === false" class="muted">
                    No body: {{ providerName(message.api.provider) }} fills it in from the template
                    {{ message.api.template.id }}.
                </p>
                <p v-else class="muted">This message has no plain-text part.</p>
            </div>
            <div v-else-if="tab === 'headers'" class="card table-card">
                <div class="table-tools">
                    <input v-model="headerFilter" class="filter-input" placeholder="Filter headers">
                    <span class="muted">{{ headers.length }} of {{ message.headers.length }}</span>
                </div>
                <table class="headers">
                    <tbody>
                        <tr v-for="([name, value], index) in headers" :key="index">
                            <th>{{ name }}</th>
                            <td class="mono">{{ value }}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <div v-else-if="tab === 'raw'" class="card raw-card">
                <div class="table-tools">
                    <span class="muted">{{ formatSize(message.size) }}</span>
                    <button class="btn" @click="copyRaw">
                        <Check v-if="copied" class="icon" /><Copy v-else class="icon" />{{ copied ? 'Copied' : 'Copy' }}
                    </button>
                </div>
                <pre class="raw">{{ raw ?? 'Loading…' }}</pre>
            </div>
            <div v-else-if="tab === 'attachments'">
                <div v-if="files.length === 0" class="empty-state">
                    <span class="empty-icon"><Paperclip class="icon" /></span>
                    <h3>No attachments</h3>
                </div>
                <div v-else class="files">
                    <a
                        v-for="file in files" :key="file.index" class="file card"
                        :href="`/api/messages/${message.id}/attachments/${file.index}`"
                    >
                        <span class="file-thumb">
                            <img
                                v-if="file.contentType.startsWith('image/')" :alt="file.filename ?? ''"
                                :src="`/api/messages/${message.id}/attachments/${file.index}`"
                            >
                            <FileText v-else class="icon" />
                        </span>
                        <span class="file-info">
                            <span class="file-name">{{ file.filename ?? `attachment-${file.index}` }}</span>
                            <span class="muted">
                                {{ file.contentType }} · {{ formatSize(file.size) }}
                                <template v-if="file.image">
                                    · {{ file.image.width }}×{{ file.image.height }} px
                                </template>
                            </span>
                            <span v-if="file.cid" class="badge accent">inline · cid:{{ file.cid }}</span>
                        </span>
                        <Download class="icon faint" />
                    </a>
                </div>
            </div>
        </section>
    </article>
    <div v-else class="loading">
        <div class="skeleton wide" />
        <div class="skeleton" />
        <div class="skeleton block" />
    </div>
</template>

<style scoped>
.message {
    display: flex;
    flex-direction: column;
    min-height: 100%;
}

.head {
    padding: 22px 28px 0;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
}

.head-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
}

h1 {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 21px;
    font-weight: 650;
    line-height: 1.3;
    letter-spacing: -0.015em;
}

.regression {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 16px;
    padding: 12px 14px;
    border: 1px solid var(--error);
    border-radius: var(--radius);
    background: var(--error-soft);
    color: var(--text);
    font-size: 13px;
}

.regression > .icon {
    color: var(--error-text);
}

.regression > div {
    display: flex;
    flex-direction: column;
    flex: 1;
}

.regression strong {
    color: var(--error-text);
}

.baseline-ok {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 16px;
    color: var(--success-text);
    font-size: 13px;
}

.baseline-ok .link {
    padding: 0;
    border: none;
    background: none;
    color: var(--accent-text);
    font-weight: 500;
}

.btn.pinned {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent-text);
}

.back {
    display: none;
    margin: -2px 2px 0 -8px;
}

.actions {
    display: flex;
    gap: 8px;
    flex-shrink: 0;
}

.people {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: 16px;
}

.people-text {
    flex: 1;
    min-width: 0;
}

.from-line {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
}

.from-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
}

.from-address,
.to-line {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
    font-size: 13px;
}

.meta-right {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    flex-shrink: 0;
    color: var(--muted);
    font-size: 12.5px;
}

.details-toggle {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 0;
    border: none;
    background: none;
    color: var(--accent-text);
    font-size: 12.5px;
    font-weight: 500;
}

.details-toggle .icon-sm {
    transition: transform 0.15s;
}

.details-toggle.open .icon-sm {
    transform: rotate(180deg);
}

.details {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 6px 18px;
    margin: 14px 0 0;
    padding: 12px 14px;
    border-radius: var(--radius-sm);
    background: var(--surface-2);
    border: 1px solid var(--border);
    font-size: 13px;
}

.details dt {
    color: var(--muted);
}

.details dd {
    margin: 0;
    word-break: break-all;
}

.tabs {
    display: flex;
    gap: 4px;
    margin-top: 18px;
    overflow-x: auto;
    scrollbar-width: none;
}

.tabs button {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 40px;
    padding: 0 9px;
    border: none;
    border-bottom: 2px solid transparent;
    background: none;
    color: var(--muted);
    font-size: 13.5px;
    font-weight: 500;
    white-space: nowrap;
    transition: color 0.12s, border-color 0.12s;
}

.tabs button:hover {
    color: var(--text);
}

.tabs button.active {
    color: var(--text);
    border-bottom-color: var(--accent);
}

.tabs button.active .icon {
    color: var(--accent);
}

.tab-score,
.tab-count {
    padding: 0 6px;
    border-radius: 5px;
    font-size: 11px;
    font-weight: 650;
    line-height: 18px;
    background: var(--subtle);
    color: var(--muted);
}

.tab-score.success {
    background: var(--success-soft);
    color: var(--success-text);
}

.tab-score.warning {
    background: var(--warning-soft);
    color: var(--warning-text);
}

.tab-score.error {
    background: var(--error-soft);
    color: var(--error-text);
}

.body {
    flex: 1;
    padding: 20px 28px 32px;
}

.text-card {
    padding: 20px 24px;
}

.text-card pre {
    margin: 0;
    max-width: 78ch;
    white-space: pre-wrap;
    word-break: break-word;
    font-family: var(--font);
    font-size: 14px;
    line-height: 1.6;
}

.table-card,
.raw-card {
    overflow: hidden;
}

.table-tools {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--surface-2);
}

.filter-input {
    width: 260px;
    height: 32px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    outline: none;
}

.filter-input:focus {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
}

.headers {
    width: 100%;
    border-collapse: collapse;
}

.headers th,
.headers td {
    padding: 8px 14px;
    border-bottom: 1px solid var(--border);
    vertical-align: top;
    text-align: left;
}

.headers tr:last-child th,
.headers tr:last-child td {
    border-bottom: none;
}

.headers th {
    width: 220px;
    font-weight: 600;
    font-size: 13px;
    color: var(--text-2);
}

.headers td {
    word-break: break-all;
    color: var(--text-2);
}

.raw {
    margin: 0;
    padding: 16px;
    max-height: 70vh;
    overflow: auto;
    white-space: pre-wrap;
    word-break: break-all;
    color: var(--text-2);
}

.files {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 12px;
}

.file {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px;
    color: var(--text);
    text-decoration: none;
    transition: border-color 0.12s, box-shadow 0.12s;
}

.file:hover {
    border-color: var(--border-strong);
    box-shadow: var(--shadow);
    text-decoration: none;
}

.file-thumb {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    flex-shrink: 0;
    overflow: hidden;
    border-radius: 8px;
    background: var(--subtle);
    color: var(--muted);
}

.file-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
}

.file-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
    font-size: 12.5px;
}

.file-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
    font-size: 13.5px;
}

.file-info .badge {
    align-self: flex-start;
    margin-top: 2px;
}

.load-error {
    margin: 24px;
    color: var(--error-text);
}

.loading {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 28px;
}

.skeleton {
    height: 14px;
    width: 40%;
    border-radius: 6px;
    background: linear-gradient(90deg, var(--subtle), var(--hover), var(--subtle));
    background-size: 200% 100%;
    animation: shimmer 1.2s infinite;
}

.skeleton.wide {
    width: 65%;
    height: 22px;
}

.skeleton.block {
    width: 100%;
    height: 240px;
    margin-top: 12px;
}

@keyframes shimmer {
    to {
        background-position: -200% 0;
    }
}

@media (max-width: 1320px) {
    .tabs button:not(.active) .tab-label:not(.primary) {
        display: none;
    }
}

@media (max-width: 1100px) {
    .tabs {
        mask-image: linear-gradient(to right, transparent, #000 12px, #000 calc(100% - 24px), transparent);
    }
}

@media (max-width: 900px) {
    .head {
        padding: 18px 18px 0;
    }

    .body {
        padding: 16px 18px 24px;
    }

    .people {
        flex-wrap: wrap;
        row-gap: 4px;
    }

    .meta-right {
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        width: 100%;
        padding-left: 52px;
    }
}

@media (max-width: 900px) {
    .back {
        display: inline-flex;
    }
}

@media (max-width: 760px) {
    .head {
        padding: 12px 12px 0;
    }

    .head-top {
        align-items: flex-start;
        gap: 8px;
    }

    h1 {
        flex: 1;
        min-width: 0;
        font-size: 17px;
    }

    .actions {
        gap: 4px;
    }

    .actions .btn {
        width: 32px;
        padding: 0;
    }

    .eml-label {
        display: none;
    }

    .people {
        margin-top: 10px;
    }

    .tabs {
        margin-top: 10px;
    }

    .body {
        padding: 12px 12px 24px;
    }

    .regression {
        flex-wrap: wrap;
    }

    .regression > div {
        flex-basis: calc(100% - 40px);
    }

    .tabs {
        margin-right: -12px;
        margin-left: -12px;
        padding: 0 12px;
    }

    .tabs button:not(.active) .tab-label {
        display: none;
    }

    .from-line {
        flex-wrap: wrap;
        column-gap: 6px;
        row-gap: 0;
    }

    .filter-input {
        width: 100%;
    }

    .headers th {
        width: 120px;
    }
}
</style>
