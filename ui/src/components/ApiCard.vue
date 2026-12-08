<script setup lang="ts">
import { Check, ChevronDown, Copy, Layers, Send, Tag, TriangleAlert } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { copyText, providerName, type ApiDetails } from '../api'

const props = defineProps<{
    api: ApiDetails
}>()

const emit = defineEmits<{
    search: [query: string]
}>()

const ACCOUNT_LABELS: Record<string, string> = {
    mailgun: 'Domain',
    twilio: 'Account',
    fcm: 'Project',
    apns: 'Topic',
    webpush: 'VAPID subject',
}

const OPEN_KEY = 'postroom.apiCardOpen'
const open = ref(window.localStorage.getItem(OPEN_KEY) !== '0')
const copied = ref(false)
const metadata = computed(() => Object.entries(props.api.metadata))
const options = computed(() => Object.entries(props.api.options))
const variables = computed(() => props.api.template === null
    ? ''
    : JSON.stringify(props.api.template.variables, null, 2))

const toggle = () => {
    open.value = ! open.value
    window.localStorage.setItem(OPEN_KEY, open.value ? '1' : '0')
}

const copyId = async () => {
    await copyText(props.api.messageId)
    copied.value = true
    setTimeout(() => {
        copied.value = false
    }, 1500)
}

const format = (value: unknown): string => typeof value === 'string' ? value : JSON.stringify(value)
</script>

<template>
    <section class="api-card card" :class="{ open }">
        <button class="summary" :aria-expanded="open" @click="toggle">
            <span class="icon-box"><Send class="icon-sm" /></span>
            <span class="summary-text">
                <span class="title">Sent through the {{ providerName(api.provider) }} API</span>
                <span class="operation mono">{{ api.operation }}</span>
            </span>
            <span class="chips">
                <span v-if="api.batch" class="chip">
                    <Layers class="icon-xs" />{{ api.batch.index }} of {{ api.batch.size }}
                </span>
                <span v-if="api.template" class="chip">Template</span>
                <span v-if="api.tags.length > 0" class="chip"><Tag class="icon-xs" />{{ api.tags.length }}</span>
            </span>
            <ChevronDown class="icon-sm chevron" />
        </button>
        <div v-if="open" class="content">
            <dl class="grid">
                <dt>Message ID</dt>
                <dd class="with-action">
                    <span class="mono value">{{ api.messageId }}</span>
                    <button class="copy" :title="copied ? 'Copied' : 'Copy the ID the API returned'" @click="copyId">
                        <Check v-if="copied" class="icon-xs" /><Copy v-else class="icon-xs" />
                    </button>
                </dd>
                <template v-if="api.account">
                    <dt>{{ ACCOUNT_LABELS[api.provider] ?? 'Key' }}</dt>
                    <dd class="mono value">{{ api.account }}</dd>
                </template>
                <template v-if="api.batch">
                    <dt>Batch</dt>
                    <dd>
                        Message {{ api.batch.index }} of {{ api.batch.size }} from one request.
                        <button class="link" @click="emit('search', `batch:${api.batch.id}`)">
                            Show the whole batch
                        </button>
                    </dd>
                </template>
                <template v-if="api.tags.length > 0">
                    <dt>Tags</dt>
                    <dd class="tags">
                        <span v-for="tag in api.tags" :key="tag" class="tag">{{ tag }}</span>
                    </dd>
                </template>
                <template v-for="[key, value] in metadata" :key="`m-${key}`">
                    <dt class="mono key">{{ key }}</dt>
                    <dd class="mono value">{{ value }}</dd>
                </template>
                <template v-for="[key, value] in options" :key="`o-${key}`">
                    <dt>{{ key }}</dt>
                    <dd class="mono value">{{ format(value) }}</dd>
                </template>
            </dl>
            <div v-if="api.template" class="template">
                <div class="template-head">
                    <strong>Template</strong>
                    <span class="mono">{{ api.template.id }}</span>
                </div>
                <p v-if="api.template.rendered" class="muted small">
                    Filled in by Postroom with the variables below.
                </p>
                <p v-else class="notice">
                    <TriangleAlert class="icon-sm" />
                    <span>
                        The provider fills in this template, so Postroom only has the variables below. The preview and
                        checks show just what the app sent.
                    </span>
                </p>
                <pre v-if="variables !== '{}'" class="variables">{{ variables }}</pre>
                <p v-else class="muted small">No variables.</p>
            </div>
        </div>
    </section>
</template>

<style scoped>
.icon-xs {
    width: 12px;
    height: 12px;
    flex-shrink: 0;
}

.link {
    padding: 0;
    border: none;
    background: none;
    color: var(--accent-text);
    font-weight: 500;
}

.api-card {
    margin-bottom: 12px;
    overflow: hidden;
}

.summary {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 10px 12px;
    border: 0;
    background: none;
    color: var(--text);
    text-align: left;
}

.summary:hover {
    background: var(--subtle);
}

.icon-box {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: var(--accent-soft);
    color: var(--accent-text);
}

.summary-text {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 8px;
    min-width: 0;
    flex: 1;
}

.title {
    font-weight: 600;
    font-size: 13.5px;
}

.operation {
    color: var(--muted);
    font-size: 12px;
}

.chips {
    display: flex;
    gap: 6px;
    flex-shrink: 0;
}

.chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    background: var(--subtle);
    color: var(--text-2);
    font-size: 11.5px;
    font-weight: 500;
}

.chevron {
    flex-shrink: 0;
    color: var(--muted);
    transition: transform 0.15s;
}

.open .chevron {
    transform: rotate(180deg);
}

.content {
    display: grid;
    gap: 12px;
    padding: 4px 12px 12px 50px;
}

.grid {
    display: grid;
    grid-template-columns: minmax(90px, max-content) minmax(0, 1fr);
    gap: 6px 16px;
    margin: 0;
    font-size: 13px;
}

dt {
    color: var(--muted);
}

dd {
    margin: 0;
    min-width: 0;
}

.value {
    overflow-wrap: anywhere;
}

.key {
    overflow-wrap: anywhere;
}

.with-action {
    display: flex;
    align-items: flex-start;
    gap: 6px;
}

.copy {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    width: 22px;
    height: 22px;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--muted);
}

.copy:hover {
    background: var(--subtle);
    color: var(--text);
}

.tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}

.tag {
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent-text);
    font-size: 12px;
}

.template {
    display: grid;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
}

.template-head {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: baseline;
    font-size: 13px;
}

.notice {
    display: flex;
    gap: 8px;
    margin: 0;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--warning-soft);
    color: var(--warning-text);
    font-size: 12.5px;
}

.notice .icon-sm {
    flex-shrink: 0;
    margin-top: 1px;
}

.variables {
    max-height: 260px;
    margin: 0;
    padding: 10px;
    overflow: auto;
    border-radius: var(--radius-sm);
    background: var(--subtle);
    font-size: 12px;
}

.small {
    margin: 0;
    font-size: 12.5px;
}

@media (max-width: 640px) {
    .content {
        padding-left: 12px;
    }

    .grid {
        grid-template-columns: minmax(0, 1fr);
        gap: 2px;
    }

    dd {
        margin-bottom: 6px;
    }

    .operation {
        display: none;
    }
}
</style>
