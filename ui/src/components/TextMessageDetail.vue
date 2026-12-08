<script setup lang="ts">
import {
    ArrowLeft,
    BellRing,
    Braces,
    CircleAlert,
    Eye,
    FileCode,
    Info,
    MessageSquareText,
    Pin,
    Trash2,
    TriangleAlert,
} from 'lucide-vue-next'
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { api, providerName, send } from '../api'
import { prettyBody, type PushCheck, type TextMessage } from '../messaging'
import ApiCard from './ApiCard.vue'
import PushPreview from './PushPreview.vue'

const props = defineProps<{
    id: string
}>()

defineEmits<{
    delete: []
    search: [query: string]
}>()

type Tab = 'message' | 'data' | 'request'

const router = useRouter()
const message = ref<TextMessage | null>(null)
const error = ref<string | null>(null)
const tab = ref<Tab>('message')

const received = computed(() => message.value === null ? '' : new Date(message.value.createdAt).toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short',
}))
const sms = computed(() => message.value?.sms ?? null)
const push = computed(() => message.value?.push ?? null)
const checks = computed(() => push.value?.checks ?? [])
const dataEntries = computed(() => Object.entries(push.value?.data ?? {}))
const headers = computed(() => Object.entries(message.value?.request?.headers ?? {}))
const appName = computed(() => {
    const value = message.value

    if (value === null) {
        return ''
    }

    return value.source !== '' && value.source !== 'unknown' ? value.source : value.envelopeFrom || 'App'
})
const origin = computed(() => {
    const subject = message.value?.api?.account ?? ''

    if (subject.startsWith('https://')) {
        return subject.slice('https://'.length).split('/')[0]
    }

    return subject.replace(/^mailto:/, '') || 'example.test'
})
const payloadShare = computed(() => push.value === null
    ? 0
    : Math.min(100, Math.round(push.value.payloadBytes / push.value.limitBytes * 100)))
const savedParts = computed(() => sms.value?.withoutDiacritics !== null && sms.value !== null
    ? sms.value.parts - (sms.value.withoutDiacritics?.parts ?? sms.value.parts)
    : 0)
const keepsUnicode = computed(() => (sms.value?.unicodeCharacters ?? [])
    .filter((entry) => ! entry.replacement)
    .map((entry) => entry.char))
const checkIcon = (check: PushCheck) => check.level === 'error'
    ? CircleAlert
    : check.level === 'warning' ? TriangleAlert : Info

const togglePin = async () => {
    if (message.value === null) {
        return
    }

    message.value.pinned = ! message.value.pinned
    await send(`/api/messages/${props.id}`, 'PATCH', {
        pinned: message.value.pinned,
    })
}

const isGsmBreaker = (char: string): boolean => sms.value?.unicodeCharacters.some((entry) => entry.char === char)
    ?? false

const isExtended = (char: string): boolean => sms.value?.extendedCharacters.includes(char) ?? false

onMounted(async () => {
    try {
        message.value = await api<TextMessage>(`/api/messages/${props.id}`)
    } catch (exception) {
        error.value = String(exception)
    }
})
</script>

<template>
    <p v-if="error" class="load-error">{{ error }}</p>
    <article v-else-if="message" class="message">
        <header class="head">
            <div class="head-top">
                <button class="btn ghost icon-only back" title="Back to the inbox" @click="router.push('/')">
                    <ArrowLeft class="icon" />
                </button>
                <h1>{{ message.subject || (message.kind === 'sms' ? '(empty SMS)' : '(no title)') }}</h1>
                <div class="actions">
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
                <span class="kind-icon" :class="message.kind">
                    <MessageSquareText v-if="message.kind === 'sms'" class="icon" />
                    <BellRing v-else class="icon" />
                </span>
                <div class="people-text">
                    <div class="from-line">
                        <span class="from-name">{{ message.envelopeFrom || 'Unknown sender' }}</span>
                        <span class="badge accent">{{ message.kind === 'sms' ? 'SMS' : 'Push' }}</span>
                    </div>
                    <div class="to-line mono">to {{ message.envelopeTo.join(', ') }}</div>
                </div>
                <div class="meta-right">
                    <span>{{ received }}</span>
                    <span>via {{ providerName(message.channel) }}</span>
                </div>
            </div>
            <nav class="tabs" role="tablist">
                <button :class="{ active: tab === 'message' }" @click="tab = 'message'">
                    <Eye class="icon" />{{ message.kind === 'sms' ? 'Message' : 'Preview' }}
                    <span v-if="checks.some((check) => check.level !== 'info')" class="tab-count warning">
                        {{ checks.filter((check) => check.level !== 'info').length }}
                    </span>
                </button>
                <button v-if="message.kind === 'push'" :class="{ active: tab === 'data' }" @click="tab = 'data'">
                    <Braces class="icon" />Data
                    <span v-if="dataEntries.length > 0" class="tab-count">{{ dataEntries.length }}</span>
                </button>
                <button :class="{ active: tab === 'request' }" @click="tab = 'request'">
                    <FileCode class="icon" />Request
                </button>
            </nav>
        </header>

        <div class="body">
            <ApiCard v-if="message.api && tab === 'message'" :api="message.api" @search="$emit('search', $event)" />

            <div v-if="tab === 'message' && sms" class="sms-layout">
                <div class="phone">
                    <div class="screen">
                        <div class="thread-head">
                            <span class="avatar">{{ (message.envelopeFrom || '?').slice(0, 1).toUpperCase() }}</span>
                            <span class="thread-name">{{ message.envelopeFrom || 'Unknown' }}</span>
                        </div>
                        <div class="thread">
                            <span class="stamp">Text message · {{ received }}</span>
                            <p v-if="sms.text" class="bubble">{{ sms.text }}</p>
                            <p v-for="url in sms.media" :key="url" class="bubble media mono">{{ url }}</p>
                        </div>
                    </div>
                </div>
                <div class="analysis">
                    <div class="stats">
                        <div class="stat card">
                            <span class="label">Characters</span>
                            <strong>{{ sms.characters }}</strong>
                        </div>
                        <div class="stat card">
                            <span class="label">Encoding</span>
                            <strong :class="sms.encoding === 'UCS-2' ? 'warn' : 'ok'">{{ sms.encoding }}</strong>
                        </div>
                        <div class="stat card">
                            <span class="label">Parts</span>
                            <strong :class="sms.parts > 1 ? 'warn' : 'ok'">{{ sms.parts }}</strong>
                        </div>
                        <div class="stat card">
                            <span class="label">Left in last part</span>
                            <strong>{{ sms.remaining }}</strong>
                        </div>
                    </div>
                    <p class="muted small">
                        {{ sms.encoding }} fits {{ sms.encoding === 'GSM-7' ? 160 : 70 }} characters in one SMS and
                        {{ sms.encoding === 'GSM-7' ? 153 : 67 }} in each part of a longer one.
                        Operators bill every part.
                    </p>
                    <div v-if="sms.unicodeCharacters.length > 0" class="callout warning">
                        <TriangleAlert class="icon" />
                        <div>
                            <strong>These characters switch the SMS to UCS-2</strong>
                            <div class="chars">
                                <span v-for="entry in sms.unicodeCharacters" :key="entry.char" class="char">
                                    <span class="mono">{{ entry.char }}</span>
                                    <span v-if="entry.count > 1" class="faint">×{{ entry.count }}</span>
                                    <span v-if="entry.replacement" class="faint">→ {{ entry.replacement }}</span>
                                </span>
                            </div>
                            <p v-if="sms.withoutDiacritics && sms.withoutDiacritics.encoding === 'UCS-2'" class="small">
                                Replacing them is not enough:
                                <span class="mono">{{ keepsUnicode.join(' ') }}</span>
                                {{ keepsUnicode.length === 1 ? 'has' : 'have' }} no GSM-7 replacement.
                            </p>
                            <p v-else-if="sms.withoutDiacritics" class="small">
                                With these replaced it would be GSM-7 in {{ sms.withoutDiacritics.parts }}
                                {{ sms.withoutDiacritics.parts === 1 ? 'part' : 'parts' }}{{ savedParts > 0
                                    ? `, ${savedParts} fewer per recipient.` : ', the same number of parts.' }}
                            </p>
                        </div>
                    </div>
                    <div v-if="sms.extendedCharacters.length > 0" class="callout info">
                        <Info class="icon" />
                        <div>
                            <span class="mono">{{ sms.extendedCharacters.join(' ') }}</span>
                            count as two characters in GSM-7.
                        </div>
                    </div>
                    <section v-if="sms.segments.length > 1" class="segments">
                        <h3 class="section-title">How the message is split</h3>
                        <ol>
                            <li v-for="(segment, index) in sms.segments" :key="index" class="segment card">
                                <span class="segment-head">
                                    <strong>Part {{ index + 1 }}</strong>
                                    <span class="faint">{{ [...segment].length }} characters</span>
                                </span>
                                <span class="segment-text">
                                    <template v-for="(char, position) in [...segment]" :key="position">
                                        <mark v-if="isGsmBreaker(char)" class="ucs">{{ char }}</mark>
                                        <mark v-else-if="isExtended(char)" class="ext">{{ char }}</mark>
                                        <template v-else>{{ char }}</template>
                                    </template>
                                </span>
                            </li>
                        </ol>
                    </section>
                </div>
            </div>

            <div v-else-if="tab === 'message' && push" class="push-layout">
                <section v-if="checks.length > 0" class="checks card">
                    <div v-for="(check, index) in checks" :key="index" class="check" :class="check.level">
                        <component :is="checkIcon(check)" class="icon" />
                        <div>
                            <strong>{{ check.title }}</strong>
                            <span class="muted">{{ check.detail }}</span>
                        </div>
                    </div>
                </section>
                <div class="size">
                    <span class="muted small">Payload {{ push.payloadBytes }} of {{ push.limitBytes }} bytes</span>
                    <span class="meter">
                        <span :class="{ over: payloadShare >= 100 }" :style="{ width: `${payloadShare}%` }" />
                    </span>
                </div>
                <PushPreview
                    :views="push.views" :app-name="appName" :origin="origin" :received-at="message.createdAt"
                />
                <p class="muted small note">
                    The previews approximate the default system look. Text that does not fit is cut off where the
                    device would cut it.
                </p>
            </div>

            <div v-else-if="tab === 'data' && push" class="card table-card">
                <table v-if="dataEntries.length > 0" class="kv">
                    <tbody>
                        <tr v-for="[key, value] in dataEntries" :key="key">
                            <th class="mono">{{ key }}</th>
                            <td class="mono">{{ typeof value === 'string' ? value : JSON.stringify(value) }}</td>
                        </tr>
                    </tbody>
                </table>
                <p v-else class="empty muted">No custom data in this notification.</p>
            </div>

            <div v-else-if="tab === 'request'" class="request">
                <div v-if="message.request" class="card table-card">
                    <div class="request-line mono">
                        <strong>{{ message.request.method }}</strong> {{ message.request.path }}
                    </div>
                    <table class="kv">
                        <tbody>
                            <tr v-for="[name, value] in headers" :key="name">
                                <th class="mono">{{ name }}</th>
                                <td class="mono">{{ value }}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
                <div class="card raw-card">
                    <pre class="raw mono">{{ prettyBody(message.body) || '(empty body)' }}</pre>
                </div>
                <p class="muted small">Authorization headers are not stored.</p>
            </div>
        </div>
    </article>
</template>

<style scoped>
.message {
    display: flex;
    flex-direction: column;
    min-height: 100%;
}

.load-error {
    padding: 24px 28px;
    color: var(--error-text);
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
    overflow-wrap: anywhere;
    font-size: 21px;
    font-weight: 650;
    line-height: 1.3;
    letter-spacing: -0.015em;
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

.btn.pinned {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent-text);
}

.people {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: 16px;
}

.kind-icon {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: 50%;
}

.kind-icon.sms {
    background: var(--success-soft);
    color: var(--success-text);
}

.kind-icon.push {
    background: var(--info-soft);
    color: var(--info-text);
}

.people-text {
    flex: 1;
    min-width: 0;
}

.from-line {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
}

.from-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
}

.to-line {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
    font-size: 12.5px;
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

.tab-count {
    padding: 0 6px;
    border-radius: 5px;
    background: var(--subtle);
    color: var(--muted);
    font-size: 11px;
    font-weight: 650;
    line-height: 18px;
}

.tab-count.warning {
    background: var(--warning-soft);
    color: var(--warning-text);
}

.body {
    flex: 1;
    padding: 20px 28px 32px;
}

.small {
    font-size: 12.5px;
}

.sms-layout {
    display: flex;
    align-items: flex-start;
    gap: 28px;
}

.phone {
    flex-shrink: 0;
    width: 300px;
    padding: 10px;
    border-radius: 46px;
    background: #111114;
    box-shadow: 0 0 0 1px #2a2a30, var(--shadow-lg);
}

.screen {
    display: flex;
    flex-direction: column;
    height: 520px;
    overflow: hidden;
    border-radius: 37px;
    background: #fff;
    color: #111;
    font-family: -apple-system, "SF Pro Text", "Inter Variable", system-ui, sans-serif;
}

.thread-head {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 40px 12px 10px;
    border-bottom: 1px solid #e5e5ea;
    background: #f7f7f9;
}

.avatar {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: linear-gradient(160deg, #a3a3ad, #7c7c86);
    color: #fff;
    font-size: 18px;
    font-weight: 600;
}

.thread-name {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
}

.thread {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    flex: 1;
    padding: 14px 12px;
    overflow-y: auto;
}

.stamp {
    align-self: center;
    color: #8e8e93;
    font-size: 11px;
}

.bubble {
    max-width: 82%;
    margin: 0;
    padding: 8px 12px;
    border-radius: 18px;
    background: #e9e9eb;
    font-size: 15px;
    line-height: 1.3;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
}

.bubble.media {
    font-size: 11px;
}

.analysis {
    display: flex;
    flex-direction: column;
    gap: 12px;
    flex: 1;
    min-width: 0;
}

.stats {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
}

.stat {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 12px 14px;
}

.stat .label {
    color: var(--muted);
    font-size: 12px;
}

.stat strong {
    font-size: 22px;
    font-weight: 650;
}

.stat strong.ok {
    color: var(--success-text);
}

.stat strong.warn {
    color: var(--warning-text);
}

.analysis p {
    margin: 0;
}

.chars {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 8px 0;
}

.char {
    display: inline-flex;
    gap: 4px;
    padding: 2px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    font-size: 13px;
}

.segments ol {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
}

.segment {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 10px 12px;
}

.segment-head {
    display: flex;
    justify-content: space-between;
    font-size: 12.5px;
}

.segment-text {
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    font-size: 13.5px;
}

mark {
    border-radius: 3px;
    padding: 0 1px;
}

mark.ucs {
    background: var(--warning-soft);
    color: var(--warning-text);
    box-shadow: inset 0 -2px 0 var(--warning);
}

mark.ext {
    background: var(--info-soft);
    color: var(--info-text);
}

.push-layout {
    display: flex;
    flex-direction: column;
    gap: 16px;
}

.checks {
    display: flex;
    flex-direction: column;
}

.check {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
    font-size: 13px;
}

.check:last-child {
    border-bottom: none;
}

.check > div {
    display: flex;
    flex-direction: column;
    gap: 1px;
}

.check.error .icon {
    color: var(--error);
}

.check.warning .icon {
    color: var(--warning);
}

.check.info .icon {
    color: var(--info);
}

.size {
    display: flex;
    align-items: center;
    gap: 12px;
}

.meter {
    position: relative;
    width: 180px;
    height: 6px;
    overflow: hidden;
    border-radius: 3px;
    background: var(--subtle);
}

.meter span {
    position: absolute;
    inset: 0 auto 0 0;
    border-radius: 3px;
    background: var(--success);
}

.meter span.over {
    background: var(--error);
}

.note {
    margin: 0;
}

.table-card,
.raw-card {
    overflow: hidden;
}

.request {
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.request-line {
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--surface-2);
    font-size: 13px;
    overflow-wrap: anywhere;
}

.kv {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
}

.kv th,
.kv td {
    padding: 8px 14px;
    border-bottom: 1px solid var(--border);
    vertical-align: top;
    text-align: left;
    overflow-wrap: anywhere;
}

.kv tr:last-child th,
.kv tr:last-child td {
    border-bottom: none;
}

.kv th {
    width: 220px;
    color: var(--text-2);
    font-weight: 600;
}

.kv td {
    color: var(--text-2);
}

.empty {
    margin: 0;
    padding: 16px;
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

@media (max-width: 1200px) {
    .sms-layout {
        flex-direction: column;
        align-items: stretch;
    }

    .phone {
        align-self: center;
    }
}

@media (max-width: 900px) {
    .head {
        padding: 18px 18px 0;
    }

    .body {
        padding: 16px 18px 24px;
    }

    .back {
        display: inline-flex;
    }

    .people {
        flex-wrap: wrap;
        row-gap: 4px;
    }

    .meta-right {
        flex-direction: row;
        justify-content: space-between;
        width: 100%;
        padding-left: 52px;
    }
}

@media (max-width: 760px) {
    .head {
        padding: 12px 12px 0;
    }

    h1 {
        font-size: 17px;
    }

    .body {
        padding: 12px;
    }

    .stats {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .phone {
        width: 270px;
    }

    .screen {
        height: 460px;
    }

    .kv th {
        width: 120px;
    }
}
</style>
