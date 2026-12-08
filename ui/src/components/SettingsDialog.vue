<script setup lang="ts">
import { ChevronRight, RotateCw, X } from 'lucide-vue-next'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { api, sendJson, type SeznamState, type SettingsResponse } from '../api'

const emit = defineEmits<{
    close: []
    seznam: []
    messaging: []
}>()

const seznam = ref<SeznamState | null>(null)

const settings = ref<SettingsResponse | null>(null)
const maxMessages = ref(1000)
const maxAgeDays = ref(7)
const hosts = ref('')
const templateFolders = ref('')
const editorUrl = ref('')
const saving = ref(false)
const saved = ref(false)
const rechecking = ref(false)
const rechecked = ref<number | null>(null)

const apply = (response: SettingsResponse) => {
    settings.value = response
    maxMessages.value = response.values.maxMessages
    maxAgeDays.value = Math.round(response.values.maxAgeDays * 10) / 10
    hosts.value = response.values.extraLocalHosts.join('\n')
    templateFolders.value = response.values.templateFolders.join('\n')
    editorUrl.value = response.values.editorUrl
}

const save = async () => {
    saving.value = true

    try {
        apply(await sendJson<SettingsResponse>('/api/settings', 'PUT', {
            maxMessages: maxMessages.value,
            maxAgeDays: maxAgeDays.value,
            extraLocalHosts: hosts.value.split(/[\s,]+/).filter((host) => host !== ''),
            templateFolders: templateFolders.value.split('\n').map((entry) => entry.trim())
                .filter((entry) => entry !== ''),
            editorUrl: editorUrl.value,
        }))
        saved.value = true
        setTimeout(() => {
            saved.value = false
        }, 1500)
    } finally {
        saving.value = false
    }
}

const recheck = async () => {
    rechecking.value = true

    try {
        rechecked.value = (await sendJson<{
            rechecked: number
        }>('/api/messages/recheck', 'POST', {})).rechecked
    } finally {
        rechecking.value = false
    }
}

const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
        emit('close')
    }
}

onMounted(async () => {
    window.addEventListener('keydown', onKey)
    apply(await api<SettingsResponse>('/api/settings'))
    seznam.value = await api<SeznamState>('/api/seznam')
})

onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
    <div class="backdrop" @mousedown.self="emit('close')">
        <div class="dialog card" role="dialog" aria-modal="true" aria-labelledby="settings-title">
            <header>
                <h2 id="settings-title">Settings</h2>
                <button class="btn ghost icon-only" title="Close" @click="emit('close')"><X class="icon" /></button>
            </header>
            <div v-if="settings" class="body">
                <section>
                    <h3>Retention</h3>
                    <p class="muted">Older messages are deleted automatically. Pinned messages are always kept.</p>
                    <div class="row">
                        <label class="field">
                            <span>Keep at most</span>
                            <span class="input-with-unit">
                                <input v-model.number="maxMessages" type="number" min="10" max="100000">
                                <span class="unit">messages</span>
                            </span>
                        </label>
                        <label class="field">
                            <span>Delete after</span>
                            <span class="input-with-unit">
                                <input v-model.number="maxAgeDays" type="number" min="1" max="3650">
                                <span class="unit">days</span>
                            </span>
                        </label>
                    </div>
                </section>
                <section>
                    <h3>Local and development hosts</h3>
                    <p class="muted">
                        Links and images pointing here are reported as unreachable for recipients, and images from these
                        hosts load in previews. One pattern per line, e.g. <code>*.dev.example</code>.
                    </p>
                    <textarea v-model="hosts" rows="4" placeholder="*.dev.example" spellcheck="false" />
                    <p class="faint small">Always included: {{ settings.builtInLocalHosts.join(', ') }}</p>
                </section>
                <section>
                    <h3>Templates</h3>
                    <p class="muted">
                        Folders with your email templates, mounted read-only into Postroom. A finding in the HTML tab
                        then shows the template line it comes from. One folder per line; add
                        <code>=/path/on/your/computer</code> when the folder is mounted under another path.
                    </p>
                    <textarea
                        v-model="templateFolders" rows="3" spellcheck="false"
                        placeholder="/templates=/home/me/project/app/templates"
                    />
                    <label class="field wide">
                        <span>Editor link</span>
                        <input
                            v-model="editorUrl" type="text" spellcheck="false"
                            :placeholder="settings.defaults.editorUrl"
                        >
                    </label>
                    <p class="faint small">
                        <code>{file}</code> and <code>{line}</code> are replaced, e.g.
                        <code>vscode://file{file}:{line}</code> for VS Code.
                    </p>
                </section>
                <section>
                    <h3>Seznam Email</h3>
                    <p class="muted">
                        <template v-if="seznam?.profile">
                            Checked against your own test from {{ seznam.profile.testedAt }}
                            ({{ Object.keys(seznam.profile.results).length }} of {{ seznam.tests.length }} features).
                        </template>
                        <template v-else>
                            No public support data exists. Test it once in your own mailbox to check emails against
                            your results.
                        </template>
                    </p>
                    <button class="btn" @click="emit('seznam')">
                        {{ seznam?.profile ? 'Edit the Seznam Email profile' : 'Test Seznam Email' }}
                        <ChevronRight class="icon" />
                    </button>
                </section>
                <section>
                    <h3>SMS and push</h3>
                    <p class="muted">
                        Addresses for each provider, the certificate authority for HTTPS interception and Web Push
                        subscriptions.
                    </p>
                    <button class="btn" @click="emit('messaging')">
                        Set up SMS and push
                        <ChevronRight class="icon" />
                    </button>
                </section>
                <section>
                    <h3>Re-check messages</h3>
                    <p class="muted">Run all checks again, e.g. after changing local hosts.</p>
                    <button class="btn" :disabled="rechecking" @click="recheck">
                        <RotateCw class="icon" :class="{ spin: rechecking }" />Re-check all messages
                    </button>
                    <span v-if="rechecked !== null" class="muted small">&nbsp;{{ rechecked }} messages checked.</span>
                </section>
            </div>
            <footer>
                <button class="btn" @click="emit('close')">Close</button>
                <button class="btn primary" :disabled="saving" @click="save">{{ saved ? 'Saved' : 'Save' }}</button>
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
    width: min(560px, 100%);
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

h3 {
    margin: 0 0 4px;
    font-size: 13.5px;
}

section p {
    margin: 0 0 10px;
    font-size: 13px;
}

.small {
    font-size: 12px;
}

.row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
}

.field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12.5px;
    color: var(--muted);
}

.input-with-unit {
    display: flex;
    align-items: center;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
}

.field.wide {
    margin-top: 10px;
}

.field.wide input {
    height: 34px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    outline: none;
    background: var(--surface);
    color: var(--text);
    font-family: var(--mono);
    font-size: 12.5px;
}

.input-with-unit:focus-within,
.field.wide input:focus,
textarea:focus {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
}

.input-with-unit input {
    flex: 1;
    min-width: 0;
    height: 34px;
    padding: 0 10px;
    border: none;
    outline: none;
    background: transparent;
}

.unit {
    padding: 0 10px;
    color: var(--muted);
    font-size: 12.5px;
}

textarea {
    width: 100%;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    font-family: var(--mono);
    font-size: 12.5px;
    outline: none;
    resize: vertical;
}

.spin {
    animation: spin 0.8s linear infinite;
}

@media (max-width: 760px) {
    .backdrop {
        padding: 12px;
    }

    .row {
        grid-template-columns: minmax(0, 1fr);
    }

    .dialog {
        max-height: calc(100dvh - 24px);
    }
}

@keyframes spin {
    to {
        transform: rotate(360deg);
    }
}
</style>
