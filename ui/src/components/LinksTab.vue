<script setup lang="ts">
import { Check, Copy, ExternalLink, KeyRound, Link2 } from 'lucide-vue-next'
import { onMounted, ref } from 'vue'
import { api, copyText, type ExtractedCode, type ExtractedLink } from '../api'

const props = defineProps<{
    id: string
}>()

const links = ref<ExtractedLink[]>([])
const codes = ref<ExtractedCode[]>([])
const copied = ref<string | null>(null)

const copy = async (value: string) => {
    await copyText(value)
    copied.value = value
    setTimeout(() => {
        copied.value = null
    }, 1500)
}

onMounted(async () => {
    [links.value, codes.value] = await Promise.all([
        api<ExtractedLink[]>(`/api/messages/${props.id}/links`),
        api<ExtractedCode[]>(`/api/messages/${props.id}/codes`),
    ])
})
</script>

<template>
    <div class="links-tab">
        <section class="card block">
            <h3 class="section-title"><KeyRound class="icon" />Codes</h3>
            <p v-if="codes.length === 0" class="muted">No one-time codes found.</p>
            <div v-else class="codes">
                <button
                    v-for="code in codes" :key="code.code" class="code" :title="code.context"
                    @click="copy(code.code)"
                >
                    <span class="mono">{{ code.code }}</span>
                    <Check v-if="copied === code.code" class="icon-sm ok" />
                    <Copy v-else class="icon-sm faint" />
                </button>
            </div>
        </section>
        <section class="card block">
            <h3 class="section-title"><Link2 class="icon" />Links <span class="faint">{{ links.length }}</span></h3>
            <p v-if="links.length === 0" class="muted">No links in this message.</p>
            <ul v-else class="links">
                <li v-for="(link, index) in links" :key="index">
                    <span class="link-text">
                        <strong>{{ link.text || (link.source === 'text' ? 'Plain-text link' : '(no text)') }}</strong>
                        <span class="mono url">{{ link.url }}</span>
                    </span>
                    <span class="badge">{{ link.source }}</span>
                    <button class="btn ghost icon-only" title="Copy URL" @click="copy(link.url)">
                        <Check v-if="copied === link.url" class="icon ok" />
                        <Copy v-else class="icon" />
                    </button>
                    <a
                        class="btn ghost icon-only" :href="link.url" target="_blank" rel="noreferrer noopener"
                        title="Open in a new tab"
                    >
                        <ExternalLink class="icon" />
                    </a>
                </li>
            </ul>
        </section>
        <p class="faint small">
            Tests can read the same data from <code>/api/messages/{{ id }}/links</code> and <code>/codes</code>.
        </p>
    </div>
</template>

<style scoped>
.links-tab {
    display: flex;
    flex-direction: column;
    gap: 16px;
}

.block {
    padding: 16px 18px;
}

.ok {
    color: var(--success);
}

.small {
    margin: 0;
    font-size: 12px;
}

.codes {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}

.code {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    height: 38px;
    padding: 0 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-2);
    font-size: 16px;
    font-weight: 600;
    letter-spacing: 0.08em;
}

.code:hover {
    border-color: var(--accent);
}

.links {
    margin: 0;
    padding: 0;
    list-style: none;
}

.links li {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 0;
    border-top: 1px solid var(--border);
}

.links li:first-child {
    border-top: none;
}

.link-text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    font-size: 13px;
}

.url {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
}
</style>
