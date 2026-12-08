<script setup lang="ts">
import {
    BellRing,
    Check,
    ChevronDown,
    FileUp,
    Inbox,
    Mail,
    MailOpen,
    MessageSquareText,
    Minus,
    Paperclip,
    Pin,
    PinOff,
    Search,
    Trash2,
    TrendingDown,
    Upload,
    X,
} from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
    api,
    formatTime,
    importFile,
    parsePerson,
    providerName,
    scoreTone,
    send,
    sendJson,
    type Info,
    type MessageSummary,
    type Recipient,
    type Source,
} from '../api'
import AvatarBadge from '../components/AvatarBadge.vue'
import MessageDetail from '../components/MessageDetail.vue'
import TextMessageDetail from '../components/TextMessageDetail.vue'
import { onInboxEvent } from '../events'
import { KIND_NAMES, type MessageKind } from '../messaging'

const props = defineProps<{
    info: Info | null
}>()

type Filter = 'all' | 'unread' | 'pinned' | 'attachments'

const route = useRoute()
const router = useRouter()
const query = ref('')
const filter = ref<Filter>('all')
const project = ref(window.localStorage.getItem('postroom.project') ?? '')
const kind = ref<MessageKind | ''>('')
const selectedKind = ref<MessageKind | null>(null)
const sources = ref<Source[]>([])
const recipient = ref('')
const recipients = ref<Recipient[]>([])
const checked = ref<Set<string>>(new Set())
const lastChecked = ref<string | null>(null)
const dragging = ref(false)
const importing = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const messages = ref<MessageSummary[]>([])
const total = ref(0)
const loaded = ref(false)
const error = ref<string | null>(null)
const searchInput = ref<HTMLInputElement | null>(null)
const selectedId = computed(() => typeof route.params.id === 'string' ? route.params.id : null)
const smtpPort = computed(() => props.info?.smtpPort ?? 1025)
let timer: ReturnType<typeof setTimeout> | null = null
let unsubscribe: (() => void) | null = null

const FILTER_QUERY: Record<Filter, string> = {
    all: '',
    unread: 'is:unread',
    pinned: 'is:pinned',
    attachments: 'has:attachment',
}

const load = async () => {
    try {
        const params = new URLSearchParams({
            query: `${FILTER_QUERY[filter.value]} ${query.value}`.trim(),
            source: project.value,
            to: recipient.value,
            kind: kind.value,
            limit: '300',
        })
        const [result, sourceList, recipientList] = await Promise.all([api<{
            total: number
            messages: MessageSummary[]
        }>(`/api/messages?${params.toString()}`), api<Source[]>('/api/sources'),
        api<Recipient[]>(`/api/recipients?${new URLSearchParams({
            source: project.value,
        }).toString()}`)])

        sources.value = sourceList
        recipients.value = recipientList
        checked.value = new Set([...checked.value]
            .filter((id) => result.messages.some((message) => message.id === id)))

        messages.value = result.messages
        total.value = result.total
        error.value = null
    } catch (exception) {
        error.value = String(exception)
    } finally {
        loaded.value = true
    }
}

const scheduleLoad = () => {
    if (timer !== null) {
        clearTimeout(timer)
    }

    timer = setTimeout(load, 120)
}

const sender = (message: MessageSummary) => parsePerson(message.from, message.envelopeFrom)
const snippet = (message: MessageSummary) => message.snippet
    || `To ${message.to || message.envelopeTo.join(', ')}`
const open = (id: string) => router.push(`/messages/${id}`)
const KIND_ICONS = {
    sms: MessageSquareText,
    push: BellRing,
}
const searchLabel = computed(() => kind.value === '' ? 'Search messages' : `Search ${KIND_NAMES[kind.value]}`)

const removeAll = async () => {
    const scope = project.value === '' ? 'all messages' : `all messages from ${project.value}`

    if (! window.confirm(`Delete ${scope}? Pinned messages are kept. This cannot be undone.`)) {
        return
    }

    const params = new URLSearchParams({
        source: project.value,
        keepPinned: '1',
    })

    await send(`/api/messages?${params.toString()}`, 'DELETE')
    await router.push('/')
}

const allChecked = computed(() => messages.value.length > 0 && checked.value.size === messages.value.length)
const checkedMessages = computed(() => messages.value.filter((message) => checked.value.has(message.id)))

const toggleCheck = (message: MessageSummary, range = false) => {
    const next = new Set(checked.value)
    const index = messages.value.findIndex((candidate) => candidate.id === message.id)
    const anchor = messages.value.findIndex((candidate) => candidate.id === lastChecked.value)
    const value = ! next.has(message.id)

    if (range && anchor !== -1) {
        for (const candidate of messages.value.slice(Math.min(anchor, index), Math.max(anchor, index) + 1)) {
            if (value) {
                next.add(candidate.id)
            } else {
                next.delete(candidate.id)
            }
        }
    } else if (value) {
        next.add(message.id)
    } else {
        next.delete(message.id)
    }

    checked.value = next
    lastChecked.value = message.id
}

const toggleAll = () => {
    checked.value = allChecked.value ? new Set() : new Set(messages.value.map((message) => message.id))
}

const bulk = async (action: 'delete' | 'read' | 'unread' | 'pin' | 'unpin', ids = [...checked.value]) => {
    if (ids.length === 0) {
        return
    }

    if (action === 'delete' && ids.length > 1 && ! window.confirm(`Delete ${ids.length} messages?`)) {
        return
    }

    await sendJson('/api/messages/bulk', 'POST', {
        ids,
        action,
    })
    checked.value = new Set()

    if (action === 'delete' && selectedId.value !== null && ids.includes(selectedId.value)) {
        await router.push('/')
    }
}

const itemClass = (message: MessageSummary) => ({
    selected: message.id === selectedId.value,
    unread: ! message.read,
    checked: checked.value.has(message.id),
    selecting: checked.value.size > 0,
})

const recipientLabel = (item: Recipient) => `${item.address} · ${item.count}`

const sourceLabel = (item: Source) => `${item.source || 'unknown'} · ${item.count}`
    + (item.unread > 0 ? ` (${item.unread} new)` : '')

const togglePin = async (message: MessageSummary) => {
    message.pinned = ! message.pinned
    await send(`/api/messages/${message.id}`, 'PATCH', {
        pinned: message.pinned,
    })
}

const importFiles = async (files: FileList | File[]) => {
    importing.value = true

    try {
        let last: string | null = null

        for (const file of files) {
            last = await importFile(file)
        }

        if (last !== null) {
            await router.push(`/messages/${last}`)
        }
    } catch (exception) {
        error.value = String(exception)
    } finally {
        importing.value = false
    }
}

const onDragOver = (event: DragEvent) => {
    if (event.dataTransfer?.types.includes('Files') === true) {
        event.preventDefault()
        dragging.value = true
    }
}

const onDrop = (event: DragEvent) => {
    event.preventDefault()
    dragging.value = false

    if (event.dataTransfer !== null && event.dataTransfer.files.length > 0) {
        importFiles(event.dataTransfer.files)
    }
}

const onPicked = (event: Event) => {
    const input = event.target as HTMLInputElement

    if (input.files !== null) {
        importFiles(input.files)
    }

    input.value = ''
}

const removeSelected = async () => {
    if (selectedId.value === null) {
        return
    }

    const index = messages.value.findIndex((message) => message.id === selectedId.value)
    const next = messages.value[index + 1] ?? messages.value[index - 1]

    await send(`/api/messages/${selectedId.value}`, 'DELETE')
    await router.push(next === undefined ? '/' : `/messages/${next.id}`)
}

const move = (step: number) => {
    if (messages.value.length === 0) {
        return
    }

    const index = messages.value.findIndex((message) => message.id === selectedId.value)
    const next = messages.value[Math.min(messages.value.length - 1, Math.max(0, index + step))]

    open(next.id)
    window.setTimeout(() => document.querySelector('.message-item.selected')?.scrollIntoView({
        block: 'nearest',
    }), 50)
}

const onKey = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement

    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
        if (event.key === 'Escape') {
            target.blur()
        }

        return
    }

    const current = messages.value.find((message) => message.id === selectedId.value)
    const targets = checked.value.size > 0 ? [...checked.value] : current === undefined ? [] : [current.id]

    if (event.key === '/') {
        event.preventDefault()
        searchInput.value?.focus()
    } else if (event.key === 'x' && current !== undefined) {
        toggleCheck(current)
    } else if (event.key === 'Escape') {
        checked.value = new Set()
    } else if (event.key === '#' || event.key === 'Delete') {
        bulk('delete', targets)
    } else if (event.key === 'p' && targets.length > 0) {
        const pinned = messages.value
            .filter((message) => targets.includes(message.id))
            .every((message) => message.pinned)

        bulk(pinned ? 'unpin' : 'pin', targets)
    } else if (event.key === 'u' && targets.length > 0) {
        bulk('unread', targets)
    } else if (event.key === 'j' || event.key === 'ArrowDown') {
        event.preventDefault()
        move(1)
    } else if (event.key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault()
        move(-1)
    }
}

watch([query, filter, project, recipient, kind], scheduleLoad)

watch(project, () => {
    recipient.value = ''
})

watch(project, (value) => window.localStorage.setItem('postroom.project', value))

watch(selectedId, async (id) => {
    const message = messages.value.find((candidate) => candidate.id === id)

    if (id === null) {
        selectedKind.value = null
    } else if (message === undefined) {
        selectedKind.value = null

        const kind = await api<MessageSummary>(`/api/messages/${id}`)
            .then((summary) => summary.kind)
            .catch(() => 'email' as const)

        if (selectedId.value === id) {
            selectedKind.value = kind
        }
    } else {
        selectedKind.value = message.kind
    }

    if (message !== undefined && ! message.read) {
        message.read = true
        await send(`/api/messages/${message.id}`, 'PATCH', {
            read: true,
        })
    }
}, {
    immediate: true,
})

onMounted(() => {
    load()
    unsubscribe = onInboxEvent(scheduleLoad)
    window.addEventListener('keydown', onKey)
})

onBeforeUnmount(() => {
    unsubscribe?.()
    window.removeEventListener('keydown', onKey)
})
</script>

<template>
    <div
        class="inbox" :class="{ 'has-selection': selectedId !== null }" @dragover="onDragOver"
        @dragleave.self="dragging = false" @drop="onDrop"
    >
        <div v-if="dragging" class="drop-overlay" @dragleave="dragging = false">
            <div class="drop-card">
                <FileUp class="drop-icon" />
                <strong>Drop to check</strong>
                <span class="muted">.eml messages or .html templates. Nothing is sent anywhere.</span>
            </div>
        </div>
        <aside class="sidebar">
            <div class="sidebar-head">
                <div class="title-row">
                    <h2>Inbox <span class="count">{{ total }}</span></h2>
                    <span class="head-actions">
                        <button
                            class="btn ghost icon-only" title="Import an .eml or .html file" :disabled="importing"
                            @click="fileInput?.click()"
                        >
                            <Upload class="icon" />
                        </button>
                        <input
                            ref="fileInput" type="file" accept=".eml,.html,.htm,message/rfc822,text/html" multiple
                            hidden @change="onPicked"
                        >
                        <button
                            class="btn ghost icon-only danger" title="Delete all messages" :disabled="total === 0"
                            @click="removeAll"
                        >
                            <Trash2 class="icon" />
                        </button>
                    </span>
                </div>
                <div class="scopes">
                    <div class="select scope">
                        <select v-model="kind" aria-label="Type">
                            <option value="">All types</option>
                            <option value="email">{{ KIND_NAMES.email }}</option>
                            <option value="sms">{{ KIND_NAMES.sms }}</option>
                            <option value="push">{{ KIND_NAMES.push }}</option>
                        </select>
                        <ChevronDown class="icon-sm chevron" />
                    </div>
                    <div v-if="sources.length > 1 || project !== ''" class="select scope">
                        <select v-model="project" aria-label="Project">
                            <option value="">All projects</option>
                            <option v-for="item in sources" :key="item.source" :value="item.source">
                                {{ sourceLabel(item) }}
                            </option>
                        </select>
                        <ChevronDown class="icon-sm chevron" />
                    </div>
                    <div v-if="recipients.length > 1 || recipient !== ''" class="select scope">
                        <select v-model="recipient" aria-label="Recipient">
                            <option value="">All recipients</option>
                            <option v-for="item in recipients" :key="item.address" :value="item.address">
                                {{ recipientLabel(item) }}
                            </option>
                        </select>
                        <ChevronDown class="icon-sm chevron" />
                    </div>
                </div>
                <label class="search">
                    <Search class="icon" />
                    <input
                        ref="searchInput" v-model="query" type="search" :placeholder="searchLabel"
                        :aria-label="searchLabel"
                    >
                    <span class="kbd">/</span>
                </label>
                <div v-if="checked.size > 0" class="bulk-bar">
                    <button
                        class="check-box" :class="{ on: allChecked }" :title="allChecked ? 'Select none' : 'Select all'"
                        @click="toggleAll"
                    >
                        <Check v-if="allChecked" class="icon-sm" /><Minus v-else class="icon-sm" />
                    </button>
                    <span class="bulk-count">{{ checked.size }} selected</span>
                    <span class="bulk-actions">
                        <button class="btn ghost icon-only" title="Mark as read" @click="bulk('read')">
                            <MailOpen class="icon" />
                        </button>
                        <button class="btn ghost icon-only" title="Mark as unread (u)" @click="bulk('unread')">
                            <Mail class="icon" />
                        </button>
                        <button
                            v-if="checkedMessages.every((message) => message.pinned)" class="btn ghost icon-only"
                            title="Unpin (p)" @click="bulk('unpin')"
                        >
                            <PinOff class="icon" />
                        </button>
                        <button v-else class="btn ghost icon-only" title="Pin (p)" @click="bulk('pin')">
                            <Pin class="icon" />
                        </button>
                        <button class="btn ghost icon-only danger" title="Delete (#)" @click="bulk('delete')">
                            <Trash2 class="icon" />
                        </button>
                        <button class="btn ghost icon-only" title="Clear selection (Esc)" @click="checked = new Set()">
                            <X class="icon" />
                        </button>
                    </span>
                </div>
                <div v-else class="segmented filters">
                    <button :class="{ active: filter === 'all' }" @click="filter = 'all'">All</button>
                    <button :class="{ active: filter === 'unread' }" @click="filter = 'unread'">Unread</button>
                    <button :class="{ active: filter === 'pinned' }" @click="filter = 'pinned'">
                        <Pin class="icon-sm" />Pinned
                    </button>
                    <button :class="{ active: filter === 'attachments' }" @click="filter = 'attachments'">
                        <Paperclip class="icon-sm" />Attachments
                    </button>
                </div>
            </div>
            <p v-if="error" class="list-error">{{ error }}</p>
            <ul v-if="messages.length > 0" class="messages scroll">
                <li v-for="message in messages" :key="message.id">
                    <button
                        class="message-item"
                        :class="itemClass(message)"
                        @click="$event.shiftKey || $event.metaKey || $event.ctrlKey
                            ? toggleCheck(message, $event.shiftKey) : open(message.id)"
                    >
                        <span class="avatar-slot">
                            <span
                                v-if="message.kind !== 'email'" class="kind-badge" :class="message.kind"
                                :title="KIND_NAMES[message.kind]"
                            >
                                <component :is="KIND_ICONS[message.kind]" class="icon" />
                            </span>
                            <AvatarBadge
                                v-else :name="sender(message).name" :seed="sender(message).address" :size="34"
                            />
                            <span
                                class="check-box overlay" :class="{ on: checked.has(message.id) }" role="checkbox"
                                :aria-checked="checked.has(message.id)" tabindex="0" title="Select (x)"
                                @click.stop="toggleCheck(message, $event.shiftKey)"
                                @keydown.space.prevent.stop="toggleCheck(message)"
                            >
                                <Check v-if="checked.has(message.id)" class="icon-sm" />
                            </span>
                        </span>
                        <span class="item-body">
                            <span class="item-row">
                                <span class="sender">{{ sender(message).name }}</span>
                                <span class="time">{{ formatTime(message.createdAt) }}</span>
                            </span>
                            <span class="item-row">
                                <span class="subject">{{ message.subject || '(no subject)' }}</span>
                                <span v-if="message.regressed" class="regressed" title="Worse than its baseline">
                                    <TrendingDown class="icon-sm" />
                                </span>
                                <span
                                    v-if="message.score !== null" class="score" :class="scoreTone(message.score)"
                                    :title="`Client compatibility ${message.score}%`"
                                >
                                    {{ message.score }}%
                                </span>
                            </span>
                            <span class="item-row">
                                <span class="snippet">{{ snippet(message) }}</span>
                                <span
                                    v-if="message.channel !== 'smtp'" class="via"
                                    :title="`Sent through the ${providerName(message.channel)} API`"
                                >
                                    {{ providerName(message.channel) }}
                                </span>
                                <span v-if="project === '' && message.source !== ''" class="source">
                                    {{ message.source }}
                                </span>
                                <Paperclip v-if="message.attachments > 0" class="icon-sm faint" />
                                <span
                                    class="pin" :class="{ on: message.pinned }" role="button" tabindex="0"
                                    :title="message.pinned ? 'Unpin (kept when cleaning up)' : 'Pin to keep it'"
                                    @click.stop="togglePin(message)" @keydown.enter.stop="togglePin(message)"
                                >
                                    <Pin class="icon-sm" />
                                </span>
                            </span>
                        </span>
                    </button>
                </li>
            </ul>
            <div v-else-if="loaded && (query !== '' || filter !== 'all' || kind !== '')" class="empty-state">
                <span class="empty-icon"><Search class="icon" /></span>
                <h3>No matches</h3>
                <p>Try <code>to:</code>, <code>from:</code> or <code>subject:</code> in the search.</p>
            </div>
            <div v-else-if="loaded" class="empty-state">
                <span class="empty-icon"><Inbox class="icon" /></span>
                <h3>Waiting for messages</h3>
                <p>
                    Point your app's SMTP at this inbox, or drop an .eml or .html file here to check it.
                    SMS and push notifications arrive through the provider APIs described in the README.
                </p>
                <dl class="smtp-help">
                    <dt>Host</dt>
                    <dd class="mono">localhost <span class="faint">or the container name</span></dd>
                    <dt>Port</dt>
                    <dd class="mono">{{ smtpPort }}</dd>
                    <dt>Auth / TLS</dt>
                    <dd>none needed</dd>
                </dl>
            </div>
            <div class="sidebar-foot faint">
                <span class="kbd">j</span><span class="kbd">k</span> move · <span class="kbd">x</span> select ·
                <span class="kbd">#</span> delete · <span class="kbd">/</span> search
            </div>
        </aside>
        <main class="detail scroll">
            <TextMessageDetail
                v-if="selectedId && selectedKind !== null && selectedKind !== 'email'" :id="selectedId"
                :key="`text-${selectedId}`" @delete="removeSelected" @search="query = $event"
            />
            <MessageDetail
                v-else-if="selectedId && selectedKind === 'email'" :id="selectedId" :key="selectedId" :info="info"
                @delete="removeSelected"
                @search="query = $event"
            />
            <div v-else-if="! selectedId" class="empty-state full">
                <span class="empty-icon"><MailOpen class="icon" /></span>
                <h3>No message selected</h3>
                <p>
                    Pick a message to see how an email renders in mail clients,
                    or how an SMS or push looks on a phone.
                </p>
            </div>
        </main>
    </div>
</template>

<style scoped>
.inbox {
    position: relative;
    flex: 1;
    display: grid;
    grid-template-columns: 360px minmax(0, 1fr);
    min-height: 0;
}

.sidebar {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--surface);
    border-right: 1px solid var(--border);
}

.sidebar-head {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 14px 12px;
    border-bottom: 1px solid var(--border);
}

.title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
}

h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: 16px;
    font-weight: 650;
    letter-spacing: -0.01em;
}

.count {
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--subtle);
    color: var(--muted);
    font-size: 12px;
    font-weight: 600;
}

.search {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 36px;
    padding: 0 8px 0 10px;
    border: 1px solid var(--border);
    border-radius: 9px;
    background: var(--surface-2);
    color: var(--muted);
    transition: border-color 0.12s, box-shadow 0.12s;
}

.search:focus-within {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
}

.search input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--text);
}

.search input::placeholder {
    color: var(--faint);
}

.filters {
    align-self: flex-start;
}

.head-actions {
    display: flex;
    gap: 2px;
}

.scopes {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
    gap: 8px;
}

.scope {
    display: flex;
    min-width: 0;
}

.scope select {
    width: 100%;
    min-width: 0;
    text-overflow: ellipsis;
}

.bulk-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 34px;
    padding: 0 4px 0 8px;
    border-radius: 9px;
    background: var(--accent-soft);
}

.bulk-count {
    font-size: 13px;
    font-weight: 600;
    color: var(--accent-text);
}

.bulk-actions {
    display: flex;
    margin-left: auto;
}

.bulk-actions .btn {
    width: 30px;
    height: 30px;
}

.avatar-slot {
    position: relative;
    flex-shrink: 0;
    width: 34px;
    height: 34px;
}

.kind-badge {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 50%;
}

.kind-badge.sms {
    background: var(--success-soft);
    color: var(--success-text);
}

.kind-badge.push {
    background: var(--accent-soft);
    color: var(--accent-text);
}

.kind-badge .icon {
    width: 17px;
    height: 17px;
}

.check-box {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 1.5px solid var(--border-strong);
    border-radius: 6px;
    background: var(--surface);
    color: var(--accent-text);
}

.check-box.on {
    border-color: var(--accent);
    background: var(--accent);
    color: #fff;
}

.check-box.overlay {
    position: absolute;
    inset: 0;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    opacity: 0;
    transition: opacity 0.1s;
}

.message-item:hover .check-box.overlay,
.message-item.selecting .check-box.overlay,
.check-box.overlay:focus-visible {
    opacity: 1;
}

.message-item.checked {
    background: var(--accent-soft);
}

.via {
    flex-shrink: 0;
    padding: 0 6px;
    border-radius: 5px;
    background: var(--accent-soft);
    color: var(--accent-text);
    font-size: 11px;
    font-weight: 500;
    line-height: 18px;
    white-space: nowrap;
}

.source {
    flex-shrink: 0;
    max-width: 90px;
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 0 6px;
    border-radius: 5px;
    background: var(--subtle);
    color: var(--muted);
    font-size: 11px;
    line-height: 18px;
}

.pin {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    width: 20px;
    height: 20px;
    border-radius: 5px;
    color: var(--faint);
    opacity: 0;
    transition: opacity 0.1s;
}

.message-item:hover .pin,
.pin:focus-visible,
.pin.on {
    opacity: 1;
}

.pin:hover {
    background: var(--subtle);
    color: var(--text);
}

.pin.on {
    color: var(--accent-text);
}

.drop-overlay {
    position: absolute;
    inset: 0;
    z-index: 30;
    display: grid;
    place-items: center;
    background: rgb(91 91 214 / 0.12);
    backdrop-filter: blur(2px);
}

.drop-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 32px 48px;
    border: 2px dashed var(--accent);
    border-radius: 16px;
    background: var(--surface);
    box-shadow: var(--shadow-lg);
    pointer-events: none;
}

.drop-icon {
    width: 32px;
    height: 32px;
    color: var(--accent);
}

.messages {
    flex: 1;
    margin: 0;
    padding: 6px;
    list-style: none;
}

.message-item {
    display: flex;
    gap: 11px;
    width: 100%;
    padding: 10px 10px;
    border: none;
    border-radius: 9px;
    background: transparent;
    text-align: left;
    color: var(--text);
    transition: background 0.1s;
}

.message-item:hover {
    background: var(--hover);
}

.message-item.selected {
    background: var(--accent-soft);
}

.item-body {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    flex: 1;
}

.item-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
}

.sender,
.subject,
.snippet {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.sender {
    font-size: 13.5px;
    font-weight: 500;
    color: var(--text-2);
}

.unread .sender {
    font-weight: 650;
    color: var(--text);
}

.time {
    flex-shrink: 0;
    font-size: 12px;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
}

.unread .time {
    color: var(--accent-text);
    font-weight: 600;
}

.subject {
    font-size: 13px;
    color: var(--text-2);
}

.unread .subject {
    font-weight: 600;
    color: var(--text);
}

.snippet {
    flex: 1;
    min-width: 0;
    font-size: 12.5px;
    color: var(--muted);
}

.score {
    flex-shrink: 0;
    padding: 0 6px;
    border-radius: 5px;
    font-size: 11px;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    line-height: 18px;
}

.regressed {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    width: 20px;
    height: 18px;
    border-radius: 5px;
    background: var(--error-soft);
    color: var(--error-text);
}

.score.success {
    background: var(--success-soft);
    color: var(--success-text);
}

.score.warning {
    background: var(--warning-soft);
    color: var(--warning-text);
}

.score.error {
    background: var(--error-soft);
    color: var(--error-text);
}

.list-error {
    margin: 10px 14px;
    color: var(--error-text);
}

.smtp-help {
    display: grid;
    grid-template-columns: max-content auto;
    gap: 6px 14px;
    margin: 14px 0 0;
    padding: 12px 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
    text-align: left;
    font-size: 13px;
}

.smtp-help dt {
    color: var(--muted);
}

.smtp-help dd {
    margin: 0;
    color: var(--text);
}

.sidebar-foot {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 10px 14px;
    border-top: 1px solid var(--border);
    font-size: 12px;
    margin-top: auto;
}

.detail {
    min-height: 0;
    background: var(--bg);
}

.empty-state.full {
    height: 100%;
}

@media (max-width: 1100px) {
    .inbox {
        grid-template-columns: 310px minmax(0, 1fr);
    }
}

@media (max-width: 1100px) {
    .sidebar-foot {
        display: none;
    }
}

@media (max-width: 900px) {
    .inbox {
        grid-template-columns: minmax(0, 1fr);
    }

    .sidebar {
        border-right: none;
    }

    .inbox.has-selection .sidebar,
    .inbox:not(.has-selection) .detail {
        display: none;
    }

    .sidebar-head {
        padding: 12px;
    }

    .filters {
        max-width: 100%;
        overflow-x: auto;
        scrollbar-width: none;
    }

    .sidebar-foot {
        display: none;
    }
}

@media (hover: none) {
    .pin {
        opacity: 1;
    }

    .sidebar-foot {
        display: none;
    }
}
</style>
