<script setup lang="ts">
import { Check, Copy, Download, Plus, Trash2, X } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api, copyText, sendJson, type Info } from '../api'
import type { WebPushSubscription } from '../messaging'

const props = defineProps<{
    info: Info | null
}>()

const emit = defineEmits<{
    close: []
}>()

const BASE_KEY = 'postroom.webpushBase'

const base = ref(window.localStorage.getItem(BASE_KEY) ?? window.location.origin)
const label = ref('')
const applicationServerKey = ref('')
const subscriptions = ref<WebPushSubscription[]>([])
const creating = ref(false)
const error = ref<string | null>(null)
const copied = ref<string | null>(null)

const address = computed(() => base.value.replace(/\/+$/, '') || window.location.origin)
const tlsPort = computed(() => props.info?.tlsPort ?? null)
const pushBase = computed(() => {
    if (tlsPort.value === null) {
        return address.value
    }

    try {
        return `https://${new window.URL(address.value).hostname}${tlsPort.value === 443 ? '' : `:${tlsPort.value}`}`
    } catch {
        return address.value
    }
})
const hosts = computed(() => props.info?.interceptedHosts ?? [])
const aliases = computed(() => hosts.value.map((host) => `                    - ${host}`).join('\n'))
const composeSnippet = computed(() => `services:
    postroom:
        networks:
            default:
                aliases:
${aliases.value}`)

const ADDRESSES = computed(() => [
    {
        service: 'Amazon SNS',
        setting: `endpoint: '${address.value}'`,
    },
    {
        service: 'Vonage',
        setting: `restHost / apiHost: '${address.value}'`,
    },
    {
        service: 'GoSMS',
        setting: `API base: '${address.value}/'`,
    },
    {
        service: 'Twilio, Firebase, APNs',
        setting: 'no address setting in the SDKs: use HTTPS interception below',
    },
])

const flash = async (key: string, text: string) => {
    await copyText(text)
    copied.value = key
    window.setTimeout(() => {
        if (copied.value === key) {
            copied.value = null
        }
    }, 1500)
}

const load = async () => {
    try {
        subscriptions.value = await api<WebPushSubscription[]>(
            `/api/webpush/subscriptions?${new URLSearchParams({
                base: pushBase.value,
            }).toString()}`,
        )
        error.value = null
    } catch (exception) {
        error.value = exception instanceof Error ? exception.message : String(exception)
    }
}

const saveBase = () => {
    window.localStorage.setItem(BASE_KEY, address.value)
    load()
}

const create = async () => {
    creating.value = true
    error.value = null

    try {
        const created = await sendJson<WebPushSubscription>('/api/webpush/subscriptions', 'POST', {
            label: label.value,
            applicationServerKey: applicationServerKey.value,
            base: pushBase.value,
        })

        subscriptions.value = [created, ...subscriptions.value]
        label.value = ''
        applicationServerKey.value = ''
    } catch (exception) {
        error.value = exception instanceof Error ? exception.message : String(exception)
    } finally {
        creating.value = false
    }
}

const remove = async (subscription: WebPushSubscription) => {
    if (! window.confirm(`Delete the subscription ${subscription.label || subscription.id}? `
        + 'Pushes sent to it then get 404.')) {
        return
    }

    const response = await fetch(`/api/webpush/subscriptions/${subscription.id}`, {
        method: 'DELETE',
    })

    if (response.ok) {
        subscriptions.value = subscriptions.value.filter((candidate) => candidate.id !== subscription.id)
    }
}

const subscriptionJson = (subscription: WebPushSubscription) => JSON.stringify(subscription.subscription, null, 4)

const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
        emit('close')
    }
}

onMounted(() => {
    window.addEventListener('keydown', onKey)
    load()
})

onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
    <div class="backdrop" @mousedown.self="emit('close')">
        <div class="dialog card" role="dialog" aria-modal="true" aria-labelledby="messaging-title">
            <header>
                <h2 id="messaging-title">SMS and push setup</h2>
                <button class="btn ghost icon-only" title="Close" @click="emit('close')"><X class="icon" /></button>
            </header>
            <div class="body">
                <section>
                    <h3><span class="step">1</span>Address Postroom from your app</h3>
                    <p class="muted">
                        The address your app's container uses to reach Postroom. Postroom only receives; nothing is
                        delivered to a phone.
                    </p>
                    <div class="base-row">
                        <input
                            v-model="base" type="url" spellcheck="false" aria-label="Postroom address"
                            placeholder="http://postroom:8025" @change="saveBase"
                        >
                    </div>
                    <dl class="addresses">
                        <template v-for="item in ADDRESSES" :key="item.service">
                            <dt>{{ item.service }}</dt>
                            <dd class="mono">{{ item.setting }}</dd>
                        </template>
                    </dl>
                </section>
                <section>
                    <h3><span class="step">2</span>HTTPS interception</h3>
                    <p v-if="tlsPort === null" class="callout warning">
                        HTTPS interception is off. Set <code>POSTROOM_TLS_LISTEN_PORT</code> to turn it on.
                    </p>
                    <template v-else>
                        <p class="muted">
                            Postroom answers HTTPS on port {{ tlsPort }} with certificates from its own local
                            authority. Give Postroom the provider host names in your Docker network and trust the
                            authority in your app's container (<code>NODE_EXTRA_CA_CERTS</code> for Node,
                            <code>update-ca-certificates</code> for PHP and most others).
                        </p>
                        <div class="actions">
                            <a class="btn" href="/api/ca.pem" download>
                                <Download class="icon" />Download the certificate authority
                            </a>
                            <button class="btn ghost" @click="flash('compose', composeSnippet)">
                                <Check v-if="copied === 'compose'" class="icon ok" /><Copy v-else class="icon" />
                                Copy compose aliases
                            </button>
                        </div>
                        <pre class="mono command">{{ composeSnippet }}</pre>
                    </template>
                </section>
                <section>
                    <h3><span class="step">3</span>Web Push subscriptions</h3>
                    <p class="muted">
                        Store one in your app instead of a browser's subscription. Pushes sent to it are decrypted
                        and shown in the inbox. With a VAPID public key, Postroom also checks the signature.
                    </p>
                    <form class="create" @submit.prevent="create">
                        <label class="field">
                            <span>Label</span>
                            <input v-model="label" type="text" maxlength="100" placeholder="Test browser">
                        </label>
                        <label class="field grow">
                            <span>VAPID public key <span class="faint">(optional)</span></span>
                            <input
                                v-model="applicationServerKey" type="text" spellcheck="false" class="mono"
                                placeholder="BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LF…"
                            >
                        </label>
                        <button class="btn primary" type="submit" :disabled="creating">
                            <Plus class="icon" />Create
                        </button>
                    </form>
                    <p v-if="error" class="status error" role="alert">{{ error }}</p>
                    <ul v-if="subscriptions.length > 0" class="subscriptions">
                        <li v-for="subscription in subscriptions" :key="subscription.id" class="subscription">
                            <div class="subscription-head">
                                <span class="subscription-title">
                                    <strong>{{ subscription.label || 'Unnamed subscription' }}</strong>
                                    <span class="faint small">
                                        {{ subscription.applicationServerKey === null
                                            ? 'Any VAPID key' : 'VAPID key checked' }}
                                    </span>
                                </span>
                                <button
                                    class="btn ghost" title="Copy the subscription JSON"
                                    @click="flash(subscription.id, subscriptionJson(subscription))"
                                >
                                    <Check v-if="copied === subscription.id" class="icon ok" />
                                    <Copy v-else class="icon" />Copy JSON
                                </button>
                                <button
                                    class="btn ghost icon-only danger" title="Delete"
                                    @click="remove(subscription)"
                                >
                                    <Trash2 class="icon" />
                                </button>
                            </div>
                            <pre class="mono command wrap">{{ subscriptionJson(subscription) }}</pre>
                        </li>
                    </ul>
                    <p v-else class="faint small">No subscriptions yet.</p>
                </section>
            </div>
            <footer>
                <button class="btn" @click="emit('close')">Close</button>
            </footer>
        </div>
    </div>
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
    width: min(760px, 100%);
    min-width: 0;
    max-height: calc(100dvh - 48px);
    box-shadow: var(--shadow-lg);
}

header,
footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 14px 18px;
}

header {
    border-bottom: 1px solid var(--border);
}

footer {
    justify-content: flex-end;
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
    gap: 22px;
    padding: 18px;
    overflow-y: auto;
}

section {
    min-width: 0;
}

h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 10px;
    font-size: 13.5px;
}

.step {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--accent-soft);
    color: var(--accent-text);
    font-size: 11.5px;
    font-weight: 700;
}

section p {
    margin: 0 0 10px;
    font-size: 13px;
}

input {
    width: 100%;
    min-width: 0;
    height: 34px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
}

input:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
}

.base-row {
    margin-bottom: 12px;
}

.addresses {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 6px 14px;
    margin: 0;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    font-size: 12.5px;
}

.addresses dt {
    color: var(--muted);
}

.addresses dd {
    margin: 0;
    overflow-wrap: anywhere;
}

.actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 12px;
}

.command {
    margin: 0;
    padding: 10px 12px;
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-2);
    color: var(--text-2);
    font-size: 12px;
    white-space: pre;
}

.command.wrap {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}

.create {
    display: flex;
    align-items: flex-end;
    gap: 8px;
    margin-bottom: 12px;
}

.field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    font-size: 12.5px;
    color: var(--muted);
}

.field.grow {
    flex: 1;
}

.subscriptions {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
}

.subscription {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
}

.subscription-head {
    display: flex;
    align-items: center;
    gap: 6px;
}

.subscription-title {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    font-size: 13px;
}

.small {
    font-size: 12px;
}

.ok {
    color: var(--success-text);
}

.status {
    margin: 0 0 10px;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    font-size: 13px;
}

.status.error {
    background: var(--error-soft);
    color: var(--error-text);
}

@media (max-width: 760px) {
    .backdrop {
        padding: 12px;
    }

    .dialog {
        max-height: calc(100dvh - 24px);
    }

    .create {
        flex-direction: column;
        align-items: stretch;
    }

    .addresses {
        grid-template-columns: minmax(0, 1fr);
        gap: 2px;
    }

    .addresses dd + dt {
        margin-top: 8px;
    }
}
</style>
