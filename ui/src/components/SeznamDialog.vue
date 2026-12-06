<script setup lang="ts">
import { Download, FileUp, Inbox, Info as InfoIcon, Trash2, X } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { api, type SeznamProfile, type SeznamResult, type SeznamState } from '../api'

const emit = defineEmits<{
    close: []
}>()

type Answer = SeznamResult | ''

const ANSWERS: Array<{
    value: Answer
    label: string
}> = [
    {
        value: 'y',
        label: 'Works',
    },
    {
        value: 'a',
        label: 'Partly',
    },
    {
        value: 'n',
        label: 'Doesn\'t',
    },
    {
        value: '',
        label: 'Not tested',
    },
]

const router = useRouter()
const state = ref<SeznamState | null>(null)
const answers = ref<Record<string, Answer>>({})
const testedAt = ref(new Date().toISOString().slice(0, 10))
const saving = ref(false)
const message = ref<string | null>(null)
const error = ref<string | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

const answered = computed(() => Object.values(answers.value).filter((answer) => answer !== '').length)

const apply = (profile: SeznamProfile | null) => {
    answers.value = Object.fromEntries((state.value?.tests ?? [])
        .map((test) => [test.slug, profile?.results[test.slug] ?? '']))
    testedAt.value = profile?.testedAt ?? new Date().toISOString().slice(0, 10)
}

const request = async <T>(path: string, method: string, body?: unknown): Promise<T> => {
    const response = await fetch(path, {
        method,
        headers: body === undefined ? {} : {
            'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    })
    const payload = await response.json() as T & {
        error?: string
    }

    if (! response.ok) {
        throw new Error(payload.error ?? `${response.status} ${response.statusText}`)
    }

    return payload
}

const store = async (profile: SeznamProfile | null) => {
    saving.value = true
    error.value = null
    message.value = null

    try {
        const result = profile === null
            ? await request<{
                profile: null
                rechecked: number
            }>('/api/seznam/profile', 'DELETE')
            : await request<{
                profile: SeznamProfile
                rechecked: number
            }>('/api/seznam/profile', 'PUT', profile)

        if (state.value !== null) {
            state.value.profile = result.profile
        }

        apply(result.profile)
        message.value = `${result.profile === null ? 'Profile deleted' : 'Saved'}. ${result.rechecked} messages `
            + 're-checked.'
    } catch (exception) {
        error.value = exception instanceof Error ? exception.message : String(exception)
    } finally {
        saving.value = false
    }
}

const save = () => store({
    testedAt: testedAt.value,
    results: Object.fromEntries(Object.entries(answers.value)
        .filter((entry): entry is [string, SeznamResult] => entry[1] !== '')),
})

const remove = () => {
    if (window.confirm('Delete the Seznam Email profile? Seznam is then checked with general rules only.')) {
        store(null)
    }
}

const importProfile = async (event: Event) => {
    const file = (event.target as HTMLInputElement).files?.[0]

    if (file === undefined) {
        return
    }

    try {
        await store(JSON.parse(await file.text()) as SeznamProfile)
    } catch (exception) {
        error.value = `The file is not a profile: ${exception instanceof Error ? exception.message : exception}`
    } finally {
        (event.target as HTMLInputElement).value = ''
    }
}

const openInInbox = async () => {
    const result = await request<{
        id: string
    }>('/api/seznam/test/import', 'POST')

    emit('close')
    await router.push(`/messages/${result.id}`)
}

const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
        emit('close')
    }
}

onMounted(async () => {
    window.addEventListener('keydown', onKey)
    state.value = await api<SeznamState>('/api/seznam')
    apply(state.value.profile)
})

onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
    <div class="backdrop" @mousedown.self="emit('close')">
        <div class="dialog card" role="dialog" aria-modal="true" aria-labelledby="seznam-title">
            <header>
                <h2 id="seznam-title">Seznam Email profile</h2>
                <button class="btn ghost icon-only" title="Close" @click="emit('close')"><X class="icon" /></button>
            </header>
            <div v-if="state" class="body">
                <div class="callout info">
                    <InfoIcon class="icon-sm" />
                    <span>
                        There is no public data on what Seznam Email supports. Test it once in your own mailbox and
                        Postroom will check every email against your results. Postroom sends nothing; you send the
                        test email yourself.
                    </span>
                </div>
                <section>
                    <h3><span class="step">1</span>Send the test email to your Seznam mailbox</h3>
                    <div class="actions">
                        <a class="btn" href="/api/seznam/test.eml" download>
                            <Download class="icon" />Download test email (.eml)
                        </a>
                        <button class="btn ghost" @click="openInInbox">
                            <Inbox class="icon" />See how it should look
                        </button>
                    </div>
                    <p class="muted">
                        Send it from an app that keeps the HTML as it is: in Apple Mail open the file and choose
                        Message › Send Again; in Thunderbird open it and choose Edit as New Message. Or upload it over
                        the SMTP server of any account you have:
                    </p>
                    <pre class="mono command">curl --ssl-reqd --url smtps://smtp.example.test:465 --user you@example.test \
  --mail-from you@example.test --mail-rcpt you@seznam.cz --upload-file postroom-seznam-test.eml</pre>
                    <p class="muted">Then open the email in Seznam Email in your browser.</p>
                </section>
                <section>
                    <h3><span class="step">2</span>Write down what you see</h3>
                    <p class="muted">
                        Every box starts red. Compare each row with the email in Seznam Email.
                        {{ answered }} of {{ state.tests.length }} answered.
                    </p>
                    <ol class="tests">
                        <li v-for="(test, index) in state.tests" :key="test.slug" class="test">
                            <span class="number">{{ index + 1 }}</span>
                            <span class="test-text">
                                <strong>{{ test.title }}</strong>
                                <span class="muted">Works when: {{ test.expect }}</span>
                            </span>
                            <span class="segmented" role="radiogroup" :aria-label="test.title">
                                <button
                                    v-for="answer in ANSWERS" :key="answer.value" role="radio"
                                    :aria-checked="answers[test.slug] === answer.value"
                                    :class="[{ active: answers[test.slug] === answer.value }, `answer-${answer.value}`]"
                                    @click="answers[test.slug] = answer.value"
                                >
                                    {{ answer.label }}
                                </button>
                            </span>
                        </li>
                    </ol>
                    <label class="field">
                        <span>Tested on</span>
                        <input v-model="testedAt" type="date" required>
                    </label>
                </section>
                <p v-if="error" class="status error" role="alert">{{ error }}</p>
                <p v-else-if="message" class="status" role="status">{{ message }}</p>
            </div>
            <footer>
                <div class="secondary">
                    <input ref="fileInput" type="file" accept="application/json,.json" hidden @change="importProfile">
                    <button class="btn ghost" title="Load a profile exported from Postroom" @click="fileInput?.click()">
                        <FileUp class="icon" />Import
                    </button>
                    <a v-if="state?.profile" class="btn ghost" href="/api/seznam/profile.json" download>
                        <Download class="icon" />Export
                    </a>
                    <button v-if="state?.profile" class="btn ghost danger" :disabled="saving" @click="remove">
                        <Trash2 class="icon" />Delete
                    </button>
                </div>
                <button class="btn" @click="emit('close')">Close</button>
                <button class="btn primary" :disabled="saving || answered === 0 || testedAt === ''" @click="save">
                    Save profile
                </button>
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
    flex-wrap: wrap;
    border-top: 1px solid var(--border);
}

.secondary {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-right: auto;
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

section {
    min-width: 0;
}

section p {
    margin: 0 0 10px;
    font-size: 13px;
}

.actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 12px;
}

.command {
    margin: 0 0 10px;
    padding: 10px 12px;
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-2);
    color: var(--text-2);
    font-size: 12px;
    white-space: pre;
}

.tests {
    display: flex;
    flex-direction: column;
    margin: 0 0 14px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    list-style: none;
}

.test {
    display: grid;
    grid-template-columns: 24px minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
}

.test + .test {
    border-top: 1px solid var(--border);
}

.number {
    color: var(--faint);
    font-size: 12.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    text-align: right;
}

.test-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    font-size: 13px;
}

.test-text .muted {
    font-size: 12.5px;
}

.segmented button.active.answer-y {
    color: var(--success-text);
}

.segmented button.active.answer-a {
    color: var(--warning-text);
}

.segmented button.active.answer-n {
    color: var(--error-text);
}

.field {
    display: inline-flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12.5px;
    color: var(--muted);
}

.field input {
    height: 34px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
}

.status {
    margin: 0;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--success-soft);
    color: var(--success-text);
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

    .test {
        grid-template-columns: 24px minmax(0, 1fr);
    }

    .test .segmented {
        grid-column: 2;
        display: flex;
        width: 100%;
    }

    .test .segmented button {
        flex: 1;
        justify-content: center;
        padding: 0 4px;
    }
}
</style>
