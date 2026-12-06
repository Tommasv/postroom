<script setup lang="ts">
import { ChevronDown, ChevronUp, ExternalLink, FileSearch, Lightbulb, ListTree, WrapText, X } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api, clientMeta, type ClientReport, type Report, type Severity, type TemplateSearch } from '../api'
import type { SourceView } from '../format'

const props = defineProps<{
    messageId: string
    view: SourceView
    report: Report | null
    formatted: boolean
    target: {
        offset: number
        seq: number
    } | null
}>()

const emit = defineEmits<{
    'update:formatted': [value: boolean]
}>()

type Token = {
    kind: 'plain' | 'tag' | 'attr' | 'string' | 'comment'
    text: string
}

type Mark = {
    start: number
    end: number
    offset: number
    length: number
    severity: Severity
    slug: string
}

type Segment = {
    start: number
    end: number
    severity: Severity
    marks: number[]
}

type Piece = {
    kind: Token['kind']
    text: string
    segment: number
}

const RANK: Record<Severity, number> = {
    error: 0,
    warning: 1,
    info: 2,
}

const SEVERITY_LABEL: Record<Severity, string> = {
    error: 'Not supported',
    warning: 'Partial',
    info: 'Unknown',
}

const CLIENTS_KEY = 'postroom.sourceClients'
const SEVERITIES_KEY = 'postroom.sourceSeverities'

const container = ref<HTMLElement | null>(null)
const wrap = ref(true)
const ATTRIBUTE = /^(\s+)|^([\w:@.-]+)(?=\s*=)|^("[^"]*"|'[^']*')|^(\/?>)|^(=)|^([^\s>="']+)/

const tokenize = (line: string, state: {
    comment: boolean
    tag: boolean
}): Token[] => {
    const tokens: Token[] = []
    let index = 0

    while (index < line.length) {
        const rest = line.slice(index)

        if (state.comment) {
            const end = rest.indexOf('-->')
            const text = end === -1 ? rest : rest.slice(0, end + 3)

            tokens.push({
                kind: 'comment',
                text,
            })
            index += text.length
            state.comment = end === -1
            continue
        }

        if (state.tag) {
            const match = ATTRIBUTE.exec(rest)

            if (match === null) {
                tokens.push({
                    kind: 'plain',
                    text: rest[0],
                })
                index++
                continue
            }

            const kind: Token['kind'] = match[2] !== undefined || match[6] !== undefined
                ? 'attr'
                : match[3] !== undefined ? 'string' : match[4] !== undefined ? 'tag' : 'plain'

            tokens.push({
                kind,
                text: match[0],
            })
            index += match[0].length
            state.tag = match[4] === undefined
            continue
        }

        const open = rest.indexOf('<')

        if (open === -1) {
            tokens.push({
                kind: 'plain',
                text: rest,
            })
            break
        }

        if (open > 0) {
            tokens.push({
                kind: 'plain',
                text: rest.slice(0, open),
            })
            index += open
            continue
        }

        if (rest.startsWith('<!--')) {
            state.comment = true
            continue
        }

        const tag = /^<\/?[\w:!-]+/.exec(rest)

        if (tag === null) {
            tokens.push({
                kind: 'plain',
                text: '<',
            })
            index++
            continue
        }

        tokens.push({
            kind: 'tag',
            text: tag[0],
        })
        index += tag[0].length
        state.tag = true
    }

    return tokens
}

const readList = <T extends string>(key: string, fallback: T[]): T[] => {
    const stored = window.localStorage.getItem(key)

    return stored === null ? fallback : stored.split(',').filter((value) => value !== '') as T[]
}

const clients = computed<ClientReport[]>(() => props.report?.clients ?? [])
const hiddenClients = ref<string[]>(readList(CLIENTS_KEY, []))
const severities = ref<Severity[]>(readList<Severity>(SEVERITIES_KEY, ['error', 'warning']))

watch(hiddenClients, (value) => window.localStorage.setItem(CLIENTS_KEY, value.join(',')))
watch(severities, (value) => window.localStorage.setItem(SEVERITIES_KEY, value.join(',')))

const toggleClient = (id: string) => {
    hiddenClients.value = hiddenClients.value.includes(id)
        ? hiddenClients.value.filter((candidate) => candidate !== id)
        : [...hiddenClients.value, id]
}

const toggleSeverity = (severity: Severity) => {
    severities.value = severities.value.includes(severity)
        ? severities.value.filter((candidate) => candidate !== severity)
        : [...severities.value, severity]
}

const visibleClients = computed(() => clients.value.filter((client) => ! hiddenClients.value.includes(client.id)))

const marks = computed<Mark[]>(() => {
    const result: Mark[] = []

    for (const client of visibleClients.value) {
        for (const issue of client.issues) {
            if (! severities.value.includes(issue.severity)) {
                continue
            }

            for (const [offset, length] of issue.ranges) {
                const start = props.view.toView(offset)
                const end = Math.max(start + 1, props.view.toView(offset + length - 1) + 1)

                result.push({
                    start,
                    end,
                    offset,
                    length,
                    severity: issue.severity,
                    slug: issue.slug,
                })
            }
        }
    }

    return result
})

const segments = computed<Segment[]>(() => {
    const events: Array<[number, number, number]> = []

    marks.value.forEach((mark, index) => {
        events.push([mark.start, 1, index], [mark.end, -1, index])
    })
    events.sort((left, right) => left[0] - right[0] || left[1] - right[1])

    const result: Segment[] = []
    const active = new Set<number>()
    let position = 0

    for (const [at, type, index] of events) {
        if (at > position && active.size > 0) {
            const covering = [...active]
            const severity = covering
                .map((mark) => marks.value[mark].severity)
                .sort((left, right) => RANK[left] - RANK[right])[0]
            const previous = result.at(-1)
            const same = previous !== undefined && previous.end === position
                && previous.marks.length === covering.length
                && previous.marks.every((mark) => active.has(mark))

            if (same) {
                previous.end = at
            } else {
                result.push({
                    start: position,
                    end: at,
                    severity,
                    marks: covering,
                })
            }
        }

        position = at

        if (type === 1) {
            active.add(index)
        } else {
            active.delete(index)
        }
    }

    return result
})

const spots = computed(() => {
    const result: number[] = []
    let lastSlugs = ''
    let lastEnd = -1

    segments.value.forEach((segment, index) => {
        const slugs = [...new Set(segment.marks.map((mark) => marks.value[mark].slug))].sort().join(' ')

        if (segment.start !== lastEnd || slugs !== lastSlugs) {
            result.push(index)
        }

        lastSlugs = slugs
        lastEnd = segment.end
    })

    return result
})

const spotOf = (segment: number): number => {
    let found = -1

    spots.value.forEach((spot, index) => {
        if (spot <= segment) {
            found = index
        }
    })

    return found
}

const lineStarts = computed(() => {
    const starts = [0]
    const text = props.view.text

    for (let index = 0; index < text.length; index++) {
        if (text.charCodeAt(index) === 10) {
            starts.push(index + 1)
        }
    }

    return starts
})

const lineOfOffset = (offset: number): number => {
    let low = 0
    let high = lineStarts.value.length - 1

    while (low < high) {
        const middle = Math.ceil((low + high) / 2)

        if (lineStarts.value[middle] <= offset) {
            low = middle
        } else {
            high = middle - 1
        }
    }

    return low
}

const firstSegmentAfter = (offset: number): number => {
    let low = 0
    let high = segments.value.length

    while (low < high) {
        const middle = Math.floor((low + high) / 2)

        if (segments.value[middle].end <= offset) {
            low = middle + 1
        } else {
            high = middle
        }
    }

    return low
}

const lines = computed(() => {
    const state = {
        comment: false,
        tag: false,
    }
    const text = props.view.text
    const starts = lineStarts.value

    return starts.map((lineStart, lineIndex) => {
        const lineEnd = lineIndex + 1 < starts.length ? starts[lineIndex + 1] - 1 : text.length
        const tokens = tokenize(text.slice(lineStart, lineEnd), state)
        const pieces: Piece[] = []
        let segment = firstSegmentAfter(lineStart)
        let position = lineStart
        let marked = null as Severity | null

        for (const token of tokens) {
            const tokenEnd = position + token.text.length

            while (position < tokenEnd) {
                while (segment < segments.value.length && segments.value[segment].end <= position) {
                    segment++
                }

                const current = segments.value[segment]
                const inside = current !== undefined && current.start <= position
                const end = inside
                    ? Math.min(tokenEnd, current.end)
                    : Math.min(tokenEnd, current?.start ?? tokenEnd)

                pieces.push({
                    kind: token.kind,
                    text: text.slice(position, end),
                    segment: inside ? segment : -1,
                })

                if (inside && (marked === null || RANK[current.severity] < RANK[marked])) {
                    marked = current.severity
                }

                position = end
            }
        }

        return {
            pieces,
            marked,
        }
    })
})

const active = ref<number | null>(null)
const popover = ref<{
    segment: number
    top: number
    left: number
    pinned: boolean
} | null>(null)
let hoverTimer: ReturnType<typeof setTimeout> | null = null
let closeTimer: ReturnType<typeof setTimeout> | null = null

const clearTimers = () => {
    for (const timer of [hoverTimer, closeTimer]) {
        if (timer !== null) {
            clearTimeout(timer)
        }
    }

    hoverTimer = null
    closeTimer = null
}

const popoverItems = computed(() => {
    if (popover.value === null) {
        return []
    }

    const segment = segments.value[popover.value.segment]

    if (segment === undefined) {
        return []
    }

    const slugs = [...new Set(segment.marks.map((mark) => marks.value[mark].slug))]

    return slugs.map((slug) => {
        const entries = visibleClients.value
            .map((client) => ({
                client,
                issue: client.issues.find((issue) => issue.slug === slug && severities.value.includes(issue.severity)),
            }))
            .filter((entry) => entry.issue !== undefined)
            .map((entry) => ({
                id: entry.client.id,
                meta: clientMeta(entry.client.id, entry.client.name),
                severity: entry.issue?.severity ?? 'info',
                note: entry.issue?.notes[0] ?? null,
            }))
            .sort((left, right) => RANK[left.severity] - RANK[right.severity])
        const issue = visibleClients.value
            .flatMap((client) => client.issues)
            .find((candidate) => candidate.slug === slug)

        return {
            slug,
            title: issue?.title ?? slug,
            url: issue?.url ?? null,
            fix: issue?.fix ?? null,
            entries,
        }
    }).sort((left, right) => RANK[left.entries[0]?.severity ?? 'info'] - RANK[right.entries[0]?.severity ?? 'info'])
})

const openPopover = (segment: number, element: HTMLElement, pinned: boolean) => {
    const rect = element.getBoundingClientRect()
    const width = Math.min(380, window.innerWidth - 24)
    const below = rect.bottom + 8
    const fitsBelow = below + 260 < window.innerHeight

    popover.value = {
        segment,
        top: fitsBelow ? below : Math.max(12, rect.top - 8),
        left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
        pinned,
    }
    nextTick(() => {
        const panel = document.querySelector<HTMLElement>('.mark-popover')

        if (panel !== null && ! fitsBelow) {
            panel.style.top = `${Math.max(12, rect.top - panel.offsetHeight - 8)}px`
        }
    })
}

const templateSearch = ref<{
    segment: number
    loading: boolean
    result: TemplateSearch | null
} | null>(null)

const keepPopoverInView = () => nextTick(() => {
    const panel = document.querySelector<HTMLElement>('.mark-popover')

    if (panel !== null && popover.value !== null) {
        popover.value.top = Math.max(12, Math.min(panel.getBoundingClientRect().top,
            window.innerHeight - panel.offsetHeight - 12))
    }
})

const findTemplate = async () => {
    const segment = popover.value === null ? undefined : segments.value[popover.value.segment]
    const mark = segment === undefined ? undefined : marks.value[segment.marks[0]]

    if (popover.value === null || mark === undefined) {
        return
    }

    const current = popover.value.segment

    popover.value.pinned = true
    templateSearch.value = {
        segment: current,
        loading: true,
        result: null,
    }
    keepPopoverInView()

    const result = await api<TemplateSearch>(`/api/messages/${props.messageId}/template?offset=${mark.offset}`
        + `&length=${mark.length}`)

    if (templateSearch.value?.segment === current) {
        templateSearch.value = {
            segment: current,
            loading: false,
            result,
        }
        keepPopoverInView()
    }
}

const closePopover = () => {
    popover.value = null
    templateSearch.value = null
}

const segmentElement = (event: MouseEvent): HTMLElement | null => event.target instanceof HTMLElement
    ? event.target.closest<HTMLElement>('[data-segment]')
    : null

const onEnter = (event: MouseEvent) => {
    const element = segmentElement(event)

    if (element === null || popover.value?.pinned === true) {
        return
    }

    clearTimers()
    hoverTimer = setTimeout(() => openPopover(Number(element.dataset.segment), element, false), 180)
}

const onLeave = () => {
    clearTimers()

    if (popover.value !== null && ! popover.value.pinned) {
        closeTimer = setTimeout(closePopover, 250)
    }
}

const keepPopover = () => {
    clearTimers()

    if (popover.value !== null) {
        popover.value.pinned = true
    }
}

const onClick = (event: MouseEvent) => {
    const element = segmentElement(event)

    if (element === null) {
        return
    }

    const segment = Number(element.dataset.segment)

    active.value = spotOf(segment)
    openPopover(segment, element, true)
}

const reveal = async (spotIndex: number, open: boolean) => {
    const segment = spots.value[spotIndex]

    if (segment === undefined) {
        return
    }

    active.value = spotIndex
    await nextTick()

    const element = container.value?.querySelector<HTMLElement>(`[data-segment="${segment}"]`)

    element?.scrollIntoView({
        block: 'center',
        behavior: 'smooth',
    })

    if (open && element !== null && element !== undefined) {
        setTimeout(() => openPopover(segment, element, true), 350)
    } else {
        closePopover()
    }
}

const step = (direction: 1 | -1) => {
    const count = spots.value.length

    if (count === 0) {
        return
    }

    reveal(active.value === null
        ? (direction === 1 ? 0 : count - 1)
        : (active.value + direction + count) % count, false)
}

const activeSegments = computed(() => {
    if (active.value === null) {
        return new Set<number>()
    }

    const first = spots.value[active.value]
    const next = spots.value[active.value + 1] ?? segments.value.length

    return new Set(Array.from({
        length: Math.max(0, next - first),
    }, (_, index) => first + index))
})

watch(() => props.target?.seq, async () => {
    if (props.target === null) {
        return
    }

    await nextTick()

    const position = props.view.toView(props.target.offset)
    const segment = firstSegmentAfter(position)
    const spot = spotOf(segment)

    if (spot >= 0 && segments.value[segment]?.start <= position + 1) {
        await reveal(spot, true)

        return
    }

    active.value = null
    container.value?.querySelector(`[data-line="${lineOfOffset(position) + 1}"]`)?.scrollIntoView({
        block: 'center',
        behavior: 'smooth',
    })
}, {
    immediate: true,
})

watch(segments, () => {
    active.value = null
    closePopover()
})

const onKey = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement

    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || event.metaKey || event.ctrlKey) {
        return
    }

    if (event.key === 'n' || event.key === 'N') {
        step(event.shiftKey ? -1 : 1)
    } else if (event.key === 'Escape') {
        closePopover()
    }
}

const onOutside = (event: MouseEvent) => {
    const target = event.target as HTMLElement

    if (popover.value?.pinned === true && target.closest('.mark-popover, [data-segment]') === null) {
        closePopover()
    }
}

onMounted(() => {
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onOutside)
})

onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKey)
    window.removeEventListener('mousedown', onOutside)
    clearTimers()
})
</script>

<template>
    <div class="card source-card">
        <div class="source-tools">
            <div class="tool-row">
                <span class="muted count">{{ lines.length }} lines</span>
                <span v-if="report" class="legend" role="group" aria-label="Show findings">
                    <button
                        v-for="severity in (['error', 'warning', 'info'] as Severity[])" :key="severity"
                        class="legend-item" :class="{ off: ! severities.includes(severity) }"
                        :aria-pressed="severities.includes(severity)" @click="toggleSeverity(severity)"
                    >
                        <i class="marker" :class="severity" />{{ SEVERITY_LABEL[severity] }}
                    </button>
                </span>
                <span class="spacer" />
                <span v-if="report" class="nav">
                    <span class="muted nav-count">
                        <template v-if="spots.length === 0">No findings</template>
                        <template v-else-if="active === null">{{ spots.length }} findings</template>
                        <template v-else>{{ active + 1 }} / {{ spots.length }}</template>
                    </span>
                    <button
                        class="btn ghost icon-only" title="Previous finding (Shift+N)" :disabled="spots.length === 0"
                        @click="step(-1)"
                    >
                        <ChevronUp class="icon" />
                    </button>
                    <button
                        class="btn ghost icon-only" title="Next finding (N)" :disabled="spots.length === 0"
                        @click="step(1)"
                    >
                        <ChevronDown class="icon" />
                    </button>
                </span>
                <button
                    class="btn ghost" :class="{ on: formatted }" :aria-pressed="formatted"
                    title="Put every tag and CSS rule on its own line (only in this view; the email is unchanged)"
                    @click="emit('update:formatted', ! formatted)"
                >
                    <ListTree class="icon" /><span class="label">Format</span>
                </button>
                <button
                    class="btn ghost" :class="{ on: wrap }" :aria-pressed="wrap" title="Wrap long lines"
                    @click="wrap = ! wrap"
                >
                    <WrapText class="icon" /><span class="label">Wrap</span>
                </button>
            </div>
            <div v-if="report" class="client-row" role="group" aria-label="Clients shown in the code">
                <button
                    v-for="client in clients" :key="client.id" class="client-chip"
                    :class="{ off: hiddenClients.includes(client.id) }"
                    :aria-pressed="! hiddenClients.includes(client.id)" :title="client.name"
                    @click="toggleClient(client.id)"
                >
                    <span class="client-letter" :style="{ background: clientMeta(client.id, client.name).color }">
                        {{ clientMeta(client.id, client.name).letter }}
                    </span>
                    {{ clientMeta(client.id, client.name).product }}
                    <span class="faint">{{ clientMeta(client.id, client.name).platform }}</span>
                </button>
            </div>
        </div>
        <div
            ref="container" class="source mono" :class="{ wrap }" @mouseover="onEnter" @mouseout="onLeave"
            @click="onClick"
        >
            <div
                v-for="(line, index) in lines" :key="index" :data-line="index + 1" class="row"
            >
                <span class="gutter">
                    <i v-if="line.marked" class="marker" :class="line.marked" />
                    {{ index + 1 }}
                </span>
                <span class="code"><span
                    v-for="(piece, position) in line.pieces" :key="position" :class="[piece.kind, piece.segment >= 0
                        ? ['mark', segments[piece.segment].severity, { current: activeSegments.has(piece.segment) }]
                        : null]"
                    :data-segment="piece.segment >= 0 ? piece.segment : undefined"
                >{{ piece.text }}</span></span>
            </div>
        </div>
        <Teleport to="body">
            <div
                v-if="popover && popoverItems.length > 0" class="mark-popover card"
                :style="{ top: `${popover.top}px`, left: `${popover.left}px` }" role="dialog"
                @mouseenter="keepPopover"
            >
                <button class="btn ghost icon-only close" title="Close (Esc)" @click="closePopover">
                    <X class="icon-sm" />
                </button>
                <section v-for="item in popoverItems" :key="item.slug" class="pop-item">
                    <h4>{{ item.title }}</h4>
                    <ul>
                        <li v-for="entry in item.entries" :key="entry.id">
                            <span class="client-letter" :style="{ background: entry.meta.color }">
                                {{ entry.meta.letter }}
                            </span>
                            <span class="pop-client">
                                <strong>{{ entry.meta.product }}</strong>
                                <span class="faint">{{ entry.meta.platform }}</span>
                                <span class="badge" :class="entry.severity">{{ SEVERITY_LABEL[entry.severity] }}</span>
                                <span v-if="entry.note" class="pop-note">{{ entry.note }}</span>
                            </span>
                        </li>
                    </ul>
                    <p v-if="item.fix" class="pop-fix"><Lightbulb class="icon-sm" />{{ item.fix }}</p>
                    <a v-if="item.url" :href="item.url" target="_blank" rel="noreferrer" class="pop-link">
                        caniemail <ExternalLink class="icon-sm" />
                    </a>
                </section>
                <section class="pop-template">
                    <button
                        v-if="templateSearch?.segment !== popover.segment" class="btn ghost small"
                        @click="findTemplate"
                    >
                        <FileSearch class="icon-sm" />Find in template
                    </button>
                    <p v-else-if="templateSearch.loading" class="muted">Searching the templates…</p>
                    <p v-else-if="! templateSearch.result?.configured" class="muted">
                        Add your template folders in Settings to find the line in your template.
                    </p>
                    <p v-else-if="templateSearch.result.matches.length === 0" class="muted">
                        No template line contains this code. It may come from a variable or a component.
                    </p>
                    <template v-else>
                        <h5>In your templates</h5>
                        <ul class="template-matches">
                            <li v-for="match in templateSearch.result.matches" :key="`${match.file}:${match.line}`">
                                <a :href="match.url" class="mono" :title="match.file">
                                    {{ match.relative }}:{{ match.line }}
                                </a>
                                <span class="mono faint">{{ match.text }}</span>
                            </li>
                        </ul>
                    </template>
                </section>
            </div>
        </Teleport>
    </div>
</template>

<style scoped>
.source-card {
    overflow: hidden;
}

.source-tools {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 10px 8px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--surface-2);
    font-size: 12.5px;
}

.tool-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 14px;
}

.spacer {
    flex: 1;
}

.legend {
    display: inline-flex;
    align-items: center;
    gap: 4px;
}

.legend-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 8px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: transparent;
    color: var(--text-2);
    font-size: 12.5px;
}

.legend-item:hover {
    background: var(--hover);
}

.legend-item.off {
    color: var(--faint);
    text-decoration: line-through;
}

.legend-item.off .marker {
    opacity: 0.35;
}

.nav {
    display: inline-flex;
    align-items: center;
    gap: 2px;
}

.nav-count {
    margin-right: 4px;
    font-variant-numeric: tabular-nums;
}

.source-tools .btn {
    height: 28px;
}

.source-tools .btn.icon-only {
    width: 28px;
}

.btn.on {
    color: var(--accent-text);
}

.client-row {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    padding-bottom: 2px;
    scrollbar-width: thin;
}

.client-chip {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 9px 0 4px;
    border: 1px solid var(--border);
    border-radius: 13px;
    background: var(--surface);
    color: var(--text-2);
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
}

.client-chip:hover {
    border-color: var(--border-strong);
}

.client-chip.off {
    background: transparent;
    border-style: dashed;
    color: var(--faint);
}

.client-chip.off .client-letter {
    filter: grayscale(1);
    opacity: 0.4;
}

.client-letter {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    color: #fff;
    font-size: 10.5px;
    font-weight: 700;
}

.source {
    padding: 8px 0;
    overflow-x: auto;
    line-height: 1.65;
}

.row {
    display: flex;
    min-width: max-content;
}

.source.wrap .row {
    min-width: 0;
}

.row:hover {
    background: var(--hover);
}

.gutter {
    position: relative;
    flex-shrink: 0;
    width: 64px;
    padding-right: 14px;
    text-align: right;
    color: var(--faint);
    user-select: none;
}

.marker {
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 50%;
}

.gutter .marker {
    position: absolute;
    left: 12px;
    top: 0.825em;
    margin-top: -3.5px;
}

.marker.error {
    background: var(--error);
}

.marker.warning {
    background: var(--warning);
}

.marker.info {
    background: var(--info);
}

.code {
    padding-right: 16px;
    white-space: pre;
    color: var(--text-2);
}

.source.wrap .code {
    white-space: pre-wrap;
    word-break: break-all;
}

.tag {
    color: var(--code-tag);
}

.attr {
    color: var(--code-attr);
}

.string {
    color: var(--code-string);
}

.comment {
    color: var(--code-comment);
    font-style: italic;
}

.mark {
    cursor: pointer;
    border-radius: 2px;
    text-decoration: underline wavy;
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
    text-decoration-skip-ink: none;
}

.mark.error {
    background: color-mix(in srgb, var(--error) 14%, transparent);
    text-decoration-color: var(--error);
}

.mark.warning {
    background: color-mix(in srgb, var(--warning) 16%, transparent);
    text-decoration-color: var(--warning);
}

.mark.info {
    background: color-mix(in srgb, var(--info) 12%, transparent);
    text-decoration-color: var(--info);
}

.mark.current {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
}

.mark-popover {
    position: fixed;
    z-index: 50;
    width: min(380px, calc(100vw - 24px));
    max-height: min(420px, calc(100vh - 24px));
    overflow-y: auto;
    padding: 12px 14px;
    box-shadow: var(--shadow-lg);
    font-size: 13px;
}

.mark-popover .close {
    position: absolute;
    top: 6px;
    right: 6px;
    width: 26px;
    height: 26px;
}

.pop-item + .pop-item {
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
}

.pop-item h4 {
    margin: 0 28px 8px 0;
    font-size: 13.5px;
    font-weight: 600;
}

.pop-item ul {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
}

.pop-item li {
    display: flex;
    gap: 8px;
}

.pop-client {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 6px;
    min-width: 0;
}

.pop-note {
    flex-basis: 100%;
    color: var(--muted);
    font-size: 12.5px;
}

.pop-fix {
    display: flex;
    gap: 6px;
    margin: 10px 0 0;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--accent-soft);
    color: var(--text-2);
    font-size: 12.5px;
}

.pop-fix .icon-sm {
    margin-top: 2px;
    color: var(--accent-text);
}

.pop-template {
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
}

.pop-template p {
    margin: 0;
    font-size: 12.5px;
}

.pop-template h5 {
    margin: 0 0 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
}

.pop-template .btn.small {
    height: 26px;
    padding: 0 8px;
    font-size: 12px;
}

.template-matches {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
}

.template-matches li {
    display: flex;
    flex-direction: column;
    min-width: 0;
    font-size: 12px;
}

.template-matches span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.pop-link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-top: 8px;
    font-size: 12.5px;
}

@media (max-width: 760px) {
    .source-tools {
        padding: 8px 10px;
    }

    .tool-row {
        gap: 6px;
    }

    .legend {
        flex-basis: 100%;
    }

    .legend-item {
        padding: 0 6px;
    }

    .count,
    .label {
        display: none;
    }

    .source-tools .btn:not(.icon-only) {
        width: 28px;
        padding: 0;
    }

    .gutter {
        width: 44px;
        padding-right: 10px;
    }

    .gutter .marker {
        left: 4px;
    }
}
</style>
