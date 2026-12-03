<script setup lang="ts">
import { WrapText } from 'lucide-vue-next'
import { computed, nextTick, ref, watch } from 'vue'

const props = defineProps<{
    source: string
    highlight: number | null
    markers: Map<number, 'error' | 'warning' | 'info'>
}>()

type Token = {
    kind: 'plain' | 'tag' | 'attr' | 'string' | 'comment'
    text: string
}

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

const lines = computed(() => {
    const state = {
        comment: false,
        tag: false,
    }

    return props.source.split('\n').map((line) => tokenize(line, state))
})

watch(() => props.highlight, async (line) => {
    if (line === null) {
        return
    }

    await nextTick()
    container.value?.querySelector(`[data-line="${line}"]`)?.scrollIntoView({
        block: 'center',
        behavior: 'smooth',
    })
}, {
    immediate: true,
})
</script>

<template>
    <div class="card source-card">
        <div class="source-tools">
            <span class="muted">{{ lines.length }} lines</span>
            <span v-if="markers.size > 0" class="legend">
                <i class="marker error" />not supported <i class="marker warning" />partial
            </span>
            <button class="btn ghost" :class="{ on: wrap }" @click="wrap = ! wrap">
                <WrapText class="icon" />Wrap
            </button>
        </div>
        <div ref="container" class="source mono" :class="{ wrap }">
            <div
                v-for="(tokens, index) in lines" :key="index" :data-line="index + 1" class="row"
                :class="{ highlighted: highlight === index + 1 }"
            >
                <span class="gutter">
                    <i v-if="markers.has(index + 1)" class="marker" :class="markers.get(index + 1)" />
                    {{ index + 1 }}
                </span>
                <span class="code"><span
                    v-for="(token, position) in tokens" :key="position" :class="token.kind"
                >{{ token.text }}</span></span>
            </div>
        </div>
    </div>
</template>

<style scoped>
.source-card {
    overflow: hidden;
}

.source-tools {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 8px 10px 8px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--surface-2);
    font-size: 12.5px;
}

.legend {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--muted);
}

.source-tools .btn {
    margin-left: auto;
    height: 28px;
}

.btn.on {
    color: var(--accent-text);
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

.row.highlighted {
    background: var(--line-highlight);
    box-shadow: inset 3px 0 0 var(--warning);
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
    top: 50%;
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

@media (max-width: 760px) {
    .legend {
        display: none;
    }
}
</style>
