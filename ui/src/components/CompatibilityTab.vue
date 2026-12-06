<script setup lang="ts">
import {
    ChevronRight,
    CircleAlert,
    CircleCheck,
    CalendarDays,
    ExternalLink,
    FileDown,
    FileText,
    Accessibility,
    Image,
    Inbox,
    Info as InfoIcon,
    Languages,
    Layers,
    Lightbulb,
    Link,
    MailCheck,
    Paperclip,
    Ruler,
    TriangleAlert,
    Wand2,
} from 'lucide-vue-next'
import { computed, nextTick, ref } from 'vue'
import {
    clientMeta,
    formatSize,
    scoreTone,
    type ClientIssue,
    type GeneralIssue,
    type Report,
    type Severity,
    type SupportLevel,
} from '../api'
import ClientTile from './ClientTile.vue'
import OutlookFixDialog from './OutlookFixDialog.vue'
import ScoreRing from './ScoreRing.vue'

const props = defineProps<{
    report: Report
    messageId: string
    lineOf: (offset: number) => number
}>()

const emit = defineEmits<{
    'show-source': [offset: number]
}>()

const view = ref<'clients' | 'matrix'>('clients')
const fixing = ref(false)
const worst = [...props.report.clients]
    .filter((client) => client.hasData)
    .sort((left, right) => (left.score ?? 100) - (right.score ?? 100))[0]
const selectedId = ref(worst?.id ?? props.report.clients[0]?.id ?? '')
const firstIssue = props.report.clients.find((client) => client.id === selectedId.value)?.issues[0]
const expanded = ref<Set<string>>(new Set(firstIssue === undefined
    ? []
    : [`${selectedId.value}:${firstIssue.slug}`]))
const selected = computed(() => props.report.clients.find((client) => client.id === selectedId.value) ?? null)
const dataClients = computed(() => props.report.clients.filter((client) => client.hasData))
const good = computed(() => dataClients.value.filter((client) => (client.score ?? 0) >= 90).length)
const struggling = computed(() => dataClients.value
    .filter((client) => client.errors > 0)
    .sort((left, right) => right.errors - left.errors)
    .slice(0, 2))

const SEVERITY_LABEL: Record<Severity, string> = {
    error: 'Not supported',
    warning: 'Partially supported',
    info: 'Unknown',
}

const SUPPORT_LABEL: Record<SupportLevel, string> = {
    supported: 'Supported',
    partial: 'Partial',
    unsupported: 'Not supported',
    unknown: 'Unknown',
}

const CATEGORIES: Array<{
    id: GeneralIssue['category']
    label: string
}> = [
    {
        id: 'inbox',
        label: 'Inbox preview',
    },
    {
        id: 'calendar',
        label: 'Calendar invite',
    },
    {
        id: 'links',
        label: 'Links',
    },
    {
        id: 'images',
        label: 'Images',
    },
    {
        id: 'text',
        label: 'Plain text',
    },
    {
        id: 'attachments',
        label: 'Attachments',
    },
    {
        id: 'size',
        label: 'Size',
    },
    {
        id: 'accessibility',
        label: 'Accessibility',
    },
    {
        id: 'deliverability',
        label: 'Deliverability',
    },
    {
        id: 'czech',
        label: 'Czech text',
    },
    {
        id: 'structure',
        label: 'Structure',
    },
]

const groups = computed(() => {
    const issues = selected.value?.issues ?? []

    return (['error', 'warning', 'info'] as Severity[])
        .map((severity) => ({
            severity,
            issues: issues.filter((issue) => issue.severity === severity),
        }))
        .filter((group) => group.issues.length > 0)
})

const general = computed(() => CATEGORIES
    .map((category) => ({
        ...category,
        issues: props.report.general.filter((issue) => issue.category === category.id),
    }))
    .filter((category) => ! ['calendar', 'czech'].includes(category.id) || category.issues.length > 0))

const meters = computed(() => [
    {
        label: 'HTML size',
        value: props.report.sizes.html,
        limit: 102 * 1024,
        hint: 'Gmail clips messages above 102 kB',
    },
    {
        label: '<style> size',
        value: props.report.sizes.style,
        limit: 16 * 1024,
        hint: 'Gmail ignores <style> blocks above 16 kB',
    },
])

const issuesSection = ref<HTMLElement | null>(null)

const selectClient = async (id: string) => {
    selectedId.value = id

    if (window.matchMedia('(max-width: 760px)').matches) {
        await nextTick()
        issuesSection.value?.scrollIntoView({
            behavior: 'smooth',
            block: 'start',
        })
    }
}

const hint = (issue: ClientIssue) => issue.fix ?? issue.notes[0] ?? ''

const key = (issue: ClientIssue) => `${selectedId.value}:${issue.slug}`

const toggle = (issue: ClientIssue) => {
    const next = new Set(expanded.value)
    const id = key(issue)

    if (next.has(id)) {
        next.delete(id)
    } else {
        next.add(id)
    }

    expanded.value = next
}

const label = (id: string, name: string) => clientMeta(id, name)

const meterTone = (value: number, limit: number) => {
    if (value > limit) {
        return 'error'
    }

    return value > limit * 0.85 ? 'warning' : 'success'
}
</script>

<template>
    <div class="compat">
        <div v-if="! report.hasHtml" class="callout info">
            <InfoIcon class="icon" />
            <span>
                Plain-text message: there is no HTML to check against mail clients, only the content checks below.
            </span>
        </div>
        <section v-if="report.hasHtml" class="summary card">
            <ScoreRing :score="report.score" :size="76" :stroke="7" />
            <div class="summary-text">
                <h2>Compatibility score</h2>
                <p v-if="report.score === null" class="muted">No HTML to check.</p>
                <p v-else>
                    Renders well in <strong>{{ good }} of {{ dataClients.length }}</strong> clients.
                    <template v-if="struggling.length > 0">
                        Most problems in
                        <template v-for="(client, index) in struggling" :key="client.id">
                            <strong>{{ client.name }}</strong>{{ index < struggling.length - 1 ? ' and ' : '' }}
                        </template>.
                    </template>
                </p>
                <p class="faint small">
                    Based on caniemail data from {{ report.caniemailUpdatedAt.slice(0, 10) }}: what each client is known
                    to support, not a screenshot.
                </p>
            </div>
            <a class="btn" :href="`/api/messages/${messageId}/report.md`" title="Download the checks as Markdown">
                <FileDown class="icon" />Export
            </a>
            <div class="segmented">
                <button :class="{ active: view === 'clients' }" @click="view = 'clients'">By client</button>
                <button :class="{ active: view === 'matrix' }" @click="view = 'matrix'">Feature matrix</button>
            </div>
        </section>

        <template v-if="report.hasHtml && view === 'clients'">
            <section class="clients">
                <button
                    v-for="client in report.clients" :key="client.id" class="client card"
                    :class="{ active: client.id === selectedId }" @click="selectClient(client.id)"
                >
                    <span class="client-head">
                        <ClientTile :id="client.id" :name="client.name" :size="30" />
                        <span class="client-name">
                            <strong>{{ label(client.id, client.name).product }}</strong>
                            <span class="muted">{{ label(client.id, client.name).platform }}</span>
                        </span>
                        <span v-if="client.score !== null" class="client-score" :class="scoreTone(client.score)">
                            {{ client.score }}%
                        </span>
                    </span>
                    <span v-if="client.score !== null" class="bar">
                        <span :class="scoreTone(client.score)" :style="{ width: `${client.score}%` }" />
                    </span>
                    <span v-else class="bar empty" />
                    <span class="client-foot">
                        <span v-if="! client.hasData" class="badge">No data</span>
                        <template v-else-if="client.errors + client.warnings === 0">
                            <CircleCheck class="icon-sm ok" /><span class="muted">No known issues</span>
                        </template>
                        <template v-else>
                            <span v-if="client.errors > 0" class="badge error">{{ client.errors }} not supported</span>
                            <span v-if="client.warnings > 0" class="badge warning">{{ client.warnings }} partial</span>
                        </template>
                        <span v-if="client.infos > 0" class="badge info">{{ client.infos }} unknown</span>
                    </span>
                </button>
            </section>

            <section v-if="selected" ref="issuesSection" class="issues card">
                <header class="issues-head">
                    <ClientTile :id="selected.id" :name="selected.name" :size="36" />
                    <div>
                        <h3>{{ selected.name }}</h3>
                        <span class="muted">
                            {{ selected.issues.length }} {{ selected.issues.length === 1 ? 'feature' : 'features' }} to
                            review
                        </span>
                    </div>
                    <button
                        v-if="selected.id === 'outlook-windows' && selected.issues.length > 0" class="btn fix-button"
                        title="Fix for Outlook" @click="fixing = true"
                    >
                        <Wand2 class="icon" /><span>Fix for Outlook</span>
                    </button>
                    <ScoreRing v-if="selected.score !== null" :score="selected.score" :size="46" :stroke="5" />
                </header>
                <div v-if="selected.dataNote" class="callout" :class="selected.hasData ? 'info' : 'warning'">
                    <InfoIcon class="icon" /><span>{{ selected.dataNote }}</span>
                </div>
                <div v-if="selected.issues.length === 0" class="empty-state">
                    <span class="empty-icon"><CircleCheck class="icon ok" /></span>
                    <h3>Nothing to fix here</h3>
                    <p>Every HTML and CSS feature this email uses is supported by {{ selected.name }}.</p>
                </div>
                <div v-for="group in groups" :key="group.severity" class="group">
                    <h4 :class="group.severity">
                        <CircleAlert v-if="group.severity === 'error'" class="icon-sm" />
                        <TriangleAlert v-else-if="group.severity === 'warning'" class="icon-sm" />
                        <InfoIcon v-else class="icon-sm" />
                        {{ SEVERITY_LABEL[group.severity] }}
                        <span class="faint">{{ group.issues.length }}</span>
                    </h4>
                    <div
                        v-for="issue in group.issues" :key="issue.slug" class="issue"
                        :class="[issue.severity, { open: expanded.has(key(issue)) }]"
                    >
                        <button class="issue-row" @click="toggle(issue)">
                            <ChevronRight class="icon-sm chevron" />
                            <code class="feature">{{ issue.title }}</code>
                            <span v-if="! expanded.has(key(issue))" class="hint">{{ hint(issue) }}</span>
                            <span class="issue-meta">
                                <span class="muted">{{ issue.count }}×</span>
                                <span v-if="issue.locations[0]" class="line-chip mono" title="First occurrence">
                                    line {{ lineOf(issue.locations[0].offset) }}
                                </span>
                            </span>
                        </button>
                        <div v-if="expanded.has(key(issue))" class="issue-body">
                            <ul v-if="issue.notes.length > 0" class="notes">
                                <li v-for="note in issue.notes" :key="note">{{ note }}</li>
                            </ul>
                            <div v-if="issue.fix" class="fix">
                                <Lightbulb class="icon" />
                                <div><strong>How to fix</strong><p>{{ issue.fix }}</p></div>
                            </div>
                            <div class="locations">
                                <button
                                    v-for="(location, index) in issue.locations" :key="index" class="location"
                                    @click="emit('show-source', location.offset)"
                                >
                                    <span class="mono line-no">{{ lineOf(location.offset) }}</span>
                                    <span class="mono snippet">{{ location.snippet }}</span>
                                </button>
                                <span v-if="issue.count > issue.locations.length" class="faint small">
                                    and {{ issue.count - issue.locations.length }} more
                                </span>
                            </div>
                            <div class="issue-foot faint small">
                                <span v-if="issue.testedVersion && selected?.id === 'seznam'">
                                    Your own test from {{ issue.testedVersion }}
                                </span>
                                <span v-else-if="issue.testedVersion">Tested in version {{ issue.testedVersion }}</span>
                                <span v-else-if="issue.slug.startsWith('outlook-')">
                                    Postroom rule for the Word engine of Outlook for Windows
                                </span>
                                <a v-if="issue.url" :href="issue.url" target="_blank" rel="noreferrer noopener">
                                    caniemail <ExternalLink class="icon-sm" />
                                </a>
                            </div>
                        </div>
                    </div>
                </div>
            </section>
        </template>

        <section v-else-if="report.hasHtml" class="matrix card">
            <div v-if="report.features.length === 0" class="empty-state">
                <span class="empty-icon"><CircleCheck class="icon ok" /></span>
                <h3>All features are supported everywhere</h3>
            </div>
            <div v-else class="matrix-scroll">
                <table>
                    <thead>
                        <tr>
                            <th class="feature-col">Feature</th>
                            <th v-for="client in dataClients" :key="client.id" :title="client.name">
                                <span class="matrix-client">
                                    <ClientTile :id="client.id" :name="client.name" :size="22" />
                                    <span>{{ label(client.id, client.name).platform }}</span>
                                </span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="feature in report.features" :key="feature.slug">
                            <td class="feature-col">
                                <code class="feature">{{ feature.title }}</code>
                                <button class="line-chip mono" @click="emit('show-source', feature.firstOffset)">
                                    line {{ lineOf(feature.firstOffset) }}
                                </button>
                            </td>
                            <td v-for="client in dataClients" :key="client.id" class="cell">
                                <span
                                    class="dot" :class="feature.support[client.id] ?? 'none'"
                                    :title="`${client.name}: ${feature.support[client.id]
                                        ? SUPPORT_LABEL[feature.support[client.id] as SupportLevel] : 'No data'}`"
                                />
                            </td>
                        </tr>
                    </tbody>
                </table>
                <div class="legend">
                    <span><i class="dot supported" />Supported</span>
                    <span><i class="dot partial" />Partial</span>
                    <span><i class="dot unsupported" />Not supported</span>
                    <span><i class="dot unknown" />Unknown</span>
                </div>
            </div>
        </section>
        <section class="content card">
            <header class="content-head">
                <h3>Content checks</h3>
                <span class="faint small">Checked offline: no link or image from the email is requested.</span>
            </header>
            <div class="meters">
                <div v-for="meter in meters" :key="meter.label" class="meter">
                    <div class="meter-top">
                        <span>{{ meter.label }}</span>
                        <span class="mono">
                            {{ formatSize(meter.value) }} <span class="faint">/ {{ formatSize(meter.limit) }}</span>
                        </span>
                    </div>
                    <span class="bar">
                        <span
                            :class="meterTone(meter.value, meter.limit)"
                            :style="{ width: `${Math.min(100, meter.value / meter.limit * 100)}%` }"
                        />
                    </span>
                    <span class="faint small">{{ meter.hint }}</span>
                </div>
                <div class="meter">
                    <div class="meter-top">
                        <span>Whole message</span>
                        <span class="mono">{{ formatSize(report.sizes.message) }}</span>
                    </div>
                    <span class="faint small">Attachments {{ formatSize(report.sizes.attachments) }}</span>
                </div>
            </div>
            <div class="categories">
                <div v-for="category in general" :key="category.id" class="category">
                    <h4>
                        <Inbox v-if="category.id === 'inbox'" class="icon-sm" />
                        <CalendarDays v-else-if="category.id === 'calendar'" class="icon-sm" />
                        <Link v-else-if="category.id === 'links'" class="icon-sm" />
                        <Image v-else-if="category.id === 'images'" class="icon-sm" />
                        <Ruler v-else-if="category.id === 'size'" class="icon-sm" />
                        <FileText v-else-if="category.id === 'text'" class="icon-sm" />
                        <Paperclip v-else-if="category.id === 'attachments'" class="icon-sm" />
                        <Accessibility v-else-if="category.id === 'accessibility'" class="icon-sm" />
                        <MailCheck v-else-if="category.id === 'deliverability'" class="icon-sm" />
                        <Languages v-else-if="category.id === 'czech'" class="icon-sm" />
                        <Layers v-else class="icon-sm" />
                        {{ category.label }}
                    </h4>
                    <p v-if="category.issues.length === 0" class="all-good">
                        <CircleCheck class="icon-sm ok" />Looks good
                    </p>
                    <div v-for="issue in category.issues" :key="issue.id" class="check" :class="issue.severity">
                        <CircleAlert v-if="issue.severity === 'error'" class="icon-sm sev" />
                        <TriangleAlert v-else-if="issue.severity === 'warning'" class="icon-sm sev" />
                        <InfoIcon v-else class="icon-sm sev" />
                        <div class="check-body">
                            <strong>{{ issue.title }}</strong>
                            <p>{{ issue.detail }}</p>
                            <p v-if="issue.fix" class="check-fix">{{ issue.fix }}</p>
                            <div v-if="issue.locations.length > 0" class="chips">
                                <button
                                    v-for="(location, index) in issue.locations.slice(0, 12)" :key="index"
                                    class="line-chip mono" :title="location.snippet"
                                    @click="emit('show-source', location.offset)"
                                >
                                    line {{ lineOf(location.offset) }}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </section>
        <OutlookFixDialog
            v-if="fixing" :message-id="messageId" @close="fixing = false"
            @show-source="(offset) => emit('show-source', offset)"
        />
    </div>
</template>

<style scoped>
.compat {
    display: flex;
    flex-direction: column;
    gap: 16px;
}

.small {
    font-size: 12px;
}

.ok {
    color: var(--success);
}

.summary {
    display: flex;
    align-items: center;
    gap: 20px;
    padding: 18px 20px;
}

.summary-text {
    flex: 1;
    min-width: 0;
}

.summary h2 {
    margin: 0 0 2px;
    font-size: 16px;
    font-weight: 650;
}

.summary p {
    margin: 0 0 2px;
    color: var(--text-2);
}

.clients {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 10px;
}

.client {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    text-align: left;
    transition: border-color 0.12s, box-shadow 0.12s;
}

.client:hover {
    border-color: var(--border-strong);
    box-shadow: var(--shadow);
}

.client.active {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
}

.client-head {
    display: flex;
    align-items: center;
    gap: 10px;
}

.client-name {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    line-height: 1.25;
    font-size: 13px;
}

.client-name .muted {
    font-size: 12px;
}

.client-score {
    font-size: 15px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
}

.client-score.success {
    color: var(--success-text);
}

.client-score.warning {
    color: var(--warning-text);
}

.client-score.error {
    color: var(--error-text);
}

.bar {
    display: block;
    height: 5px;
    overflow: hidden;
    border-radius: 3px;
    background: var(--subtle);
}

.bar > span {
    display: block;
    height: 100%;
    border-radius: 3px;
}

.bar .success {
    background: var(--success);
}

.bar .warning {
    background: var(--warning);
}

.bar .error {
    background: var(--error);
}

.client-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    min-height: 20px;
    font-size: 12px;
}

.issues {
    padding: 18px 20px;
}

.issues-head {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 14px;
}

.issues-head > div {
    flex: 1;
}

.issues-head h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 650;
}

.issues-head .muted {
    font-size: 12.5px;
}

.fix-button {
    flex-shrink: 0;
}

.issues > .callout {
    margin-bottom: 14px;
}

.group + .group {
    margin-top: 18px;
}

h4 {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0 0 8px;
    font-size: 12px;
    font-weight: 650;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--muted);
}

h4.error {
    color: var(--error-text);
}

h4.warning {
    color: var(--warning-text);
}

h4.info {
    color: var(--info-text);
}

.issue {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    transition: border-color 0.12s;
}

.issue + .issue {
    margin-top: 6px;
}

.issue.open {
    border-color: var(--border-strong);
}

.issue-row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 9px 12px;
    border: none;
    background: none;
    text-align: left;
}

.issue-row:hover {
    background: var(--hover);
}

.chevron {
    color: var(--faint);
    transition: transform 0.15s;
}

.issue.open .chevron {
    transform: rotate(90deg);
}

.feature {
    padding: 2px 7px;
    border-radius: 5px;
    background: var(--subtle);
    color: var(--text);
    font-size: 12.5px;
    font-weight: 500;
}

.issue.error .feature {
    background: var(--error-soft);
    color: var(--error-text);
}

.issue.warning .feature {
    background: var(--warning-soft);
    color: var(--warning-text);
}

.hint {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
    font-size: 12.5px;
}

.issue-meta {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-left: auto;
    font-size: 12px;
}

.line-chip {
    padding: 1px 7px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: var(--surface-2);
    color: var(--muted);
    font-size: 11.5px;
    white-space: nowrap;
}

button.line-chip:hover {
    border-color: var(--accent);
    color: var(--accent-text);
}

.issue-body {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 4px 14px 14px 36px;
}

.notes {
    margin: 0;
    padding-left: 16px;
    color: var(--text-2);
    font-size: 13px;
}

.fix {
    display: flex;
    gap: 10px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--accent-soft);
    font-size: 13px;
}

.fix .icon {
    margin-top: 1px;
    color: var(--accent-text);
}

.fix strong {
    color: var(--accent-text);
}

.fix p {
    margin: 2px 0 0;
    color: var(--text-2);
}

.locations {
    display: flex;
    flex-direction: column;
    gap: 4px;
}

.location {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 5px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface-2);
    text-align: left;
    overflow: hidden;
}

.location:hover {
    border-color: var(--accent);
}

.line-no {
    flex-shrink: 0;
    min-width: 34px;
    color: var(--accent-text);
    font-weight: 600;
}

.snippet {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-2);
}

.issue-foot {
    display: flex;
    gap: 14px;
}

.issue-foot a {
    display: inline-flex;
    align-items: center;
    gap: 3px;
}

.matrix {
    overflow: hidden;
}

.matrix-scroll {
    overflow-x: auto;
}

.matrix table {
    width: 100%;
    border-collapse: collapse;
}

.matrix th,
.matrix td {
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
    text-align: center;
    vertical-align: middle;
}

.matrix th {
    background: var(--surface-2);
    font-size: 11px;
    font-weight: 500;
    color: var(--muted);
}

.matrix .feature-col {
    position: sticky;
    left: 0;
    min-width: 240px;
    text-align: left;
    background: var(--surface);
}

.matrix th.feature-col {
    background: var(--surface-2);
}

.matrix td.feature-col {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}

.matrix-client {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
}

.dot {
    display: inline-block;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--subtle);
}

.dot.supported {
    background: var(--success);
}

.dot.partial {
    background: var(--warning);
}

.dot.unsupported {
    background: var(--error);
}

.dot.unknown {
    background: var(--faint);
}

.legend {
    display: flex;
    gap: 16px;
    padding: 10px 14px;
    font-size: 12px;
    color: var(--muted);
}

.legend span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
}

.legend .dot {
    width: 9px;
    height: 9px;
}

.content {
    padding: 18px 20px;
}

.content-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 14px;
}

.content-head h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 650;
}

.meters {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: 12px;
    margin-bottom: 18px;
}

.meter {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-2);
}

.meter-top {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
    font-weight: 500;
}

.categories {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr));
    gap: 18px 24px;
}

.category h4 {
    color: var(--text-2);
}

.all-good {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    color: var(--muted);
    font-size: 13px;
}

.check {
    display: flex;
    gap: 10px;
    padding: 10px 0;
    border-top: 1px solid var(--border);
}

.check:first-of-type {
    border-top: none;
    padding-top: 0;
}

.sev {
    margin-top: 3px;
}

.check.error .sev {
    color: var(--error);
}

.check.warning .sev {
    color: var(--warning);
}

.check.info .sev {
    color: var(--info);
}

.check-body {
    flex: 1;
    min-width: 0;
    font-size: 13px;
}

.check-body p {
    margin: 2px 0 0;
    color: var(--text-2);
}

.check-body .check-fix {
    color: var(--muted);
}

.chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 6px;
}

@media (max-width: 900px) {
    .summary {
        flex-wrap: wrap;
    }
}

@media (max-width: 760px) {
    .summary,
    .issues,
    .content {
        padding: 14px;
    }

    .summary {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr);
        gap: 14px;
    }

    .summary > .btn,
    .summary > .segmented {
        grid-column: 1 / -1;
        justify-self: start;
    }

    .clients {
        grid-template-columns: minmax(0, 1fr);
        gap: 8px;
    }

    .hint {
        display: none;
    }

    .fix-button span {
        display: none;
    }

    .content-head {
        flex-direction: column;
        gap: 2px;
    }

    .issue-body {
        padding: 4px 12px 12px;
    }

    .matrix .feature-col {
        min-width: 180px;
    }
}
</style>
