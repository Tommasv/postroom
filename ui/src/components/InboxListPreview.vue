<script setup lang="ts">
import { EyeOff, Info as InfoIcon } from 'lucide-vue-next'
import { computed } from 'vue'
import { initials, avatarHue, type Report } from '../api'

const props = defineProps<{
    report: Report
    sender: string
    senderSeed: string
}>()

const subject = computed(() => props.report.inbox.subject || '(no subject)')
const preheader = computed(() => props.report.inbox.preheader)
const avatar = computed(() => ({
    background: `hsl(${avatarHue(props.senderSeed)} 70% 92%)`,
    color: `hsl(${avatarHue(props.senderSeed)} 55% 34%)`,
}))
const clip = (text: string, length: number) => text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text
</script>

<template>
    <div class="inbox-preview">
        <div class="facts card">
            <div>
                <span class="label">Subject</span>
                <span>{{ subject }}</span>
                <span class="faint">{{ subject.length }} characters</span>
            </div>
            <div>
                <span class="label">Preview text</span>
                <span>{{ preheader || '— empty —' }}</span>
                <span class="faint">
                    <template v-if="report.inbox.hidden">
                        <EyeOff class="icon-sm" /> starts with a hidden preheader
                    </template>
                    <template v-else>taken from the first visible text</template>
                </span>
            </div>
        </div>

        <div class="mocks">
            <section class="mock">
                <h4>Webmail · desktop list</h4>
                <div class="web-row">
                    <span class="web-sender">{{ sender }}</span>
                    <span class="web-line"><strong>{{ subject }}</strong><span class="web-dash"> – </span><span
                        class="web-preview"
                    >{{ preheader }}</span></span>
                    <span class="web-time">10:42</span>
                </div>
                <div class="web-row ghost">
                    <span class="web-sender">Another sender</span>
                    <span class="web-line"><strong>Earlier message</strong><span class="web-dash"> – </span>
                        <span class="web-preview">Shown for scale</span></span>
                    <span class="web-time">09:15</span>
                </div>
            </section>

            <section class="mock">
                <h4>Phone · mail app</h4>
                <div class="phone-list">
                    <div class="phone-row">
                        <span class="dot" />
                        <div class="phone-body">
                            <div class="phone-top">
                                <strong>{{ clip(sender, 26) }}</strong>
                                <span class="faint">10:42</span>
                            </div>
                            <div class="phone-subject">{{ clip(subject, 40) }}</div>
                            <div class="phone-preview">{{ preheader }}</div>
                        </div>
                    </div>
                </div>
            </section>

            <section class="mock">
                <h4>Desktop client · reading pane list</h4>
                <div class="desk-row">
                    <span class="desk-avatar" :style="avatar">{{ initials(sender) }}</span>
                    <div class="desk-body">
                        <div class="desk-top">
                            <strong>{{ sender }}</strong>
                            <span class="faint">10:42</span>
                        </div>
                        <div class="desk-subject">{{ subject }}</div>
                        <div class="desk-preview">{{ preheader }}</div>
                    </div>
                </div>
            </section>
        </div>

        <div class="callout">
            <InfoIcon class="icon" />
            <span>
                Generic inbox layouts to judge truncation of the subject and preview text. Real clients cut at
                different lengths depending on window width and font.
            </span>
        </div>
    </div>
</template>

<style scoped>
.inbox-preview {
    display: flex;
    flex-direction: column;
    gap: 14px;
}

.facts {
    display: grid;
    grid-template-columns: 1fr 2fr;
    gap: 16px;
    padding: 14px 16px;
}

.facts > div {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    font-size: 13px;
}

.facts .faint {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
}

.label {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--muted);
}

.mocks {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 360px;
    gap: 14px;
}

.mock {
    padding: 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background-color: var(--surface-2);
    background-image: radial-gradient(var(--canvas-dot) 1px, transparent 1px);
    background-size: 16px 16px;
}

.mock:first-child {
    grid-column: 1 / -1;
}

h4 {
    margin: 0 0 10px;
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
}

.web-row {
    display: grid;
    grid-template-columns: 180px minmax(0, 1fr) 50px;
    align-items: center;
    gap: 12px;
    height: 40px;
    padding: 0 14px;
    border-bottom: 1px solid #eceff1;
    background: #ffffff;
    color: #202124;
    font: 14px Arial, sans-serif;
}

.web-row:first-of-type {
    border-radius: 8px 8px 0 0;
    font-weight: 700;
}

.web-row.ghost {
    border-radius: 0 0 8px 8px;
    color: #5f6368;
    font-weight: 400;
}

.web-sender,
.web-line {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.web-line strong {
    font-weight: inherit;
}

.web-dash,
.web-preview {
    font-weight: 400;
    color: #5f6368;
}

.web-time {
    text-align: right;
    font-size: 12px;
}

.phone-list {
    width: 330px;
    max-width: 100%;
    margin: 0 auto;
    padding: 4px 0;
    border-radius: 18px;
    background: #ffffff;
    color: #111111;
    font: 15px -apple-system, "Helvetica Neue", Arial, sans-serif;
}

.phone-row {
    display: flex;
    gap: 8px;
    padding: 10px 14px 10px 8px;
}

.dot {
    flex-shrink: 0;
    width: 9px;
    height: 9px;
    margin-top: 6px;
    border-radius: 50%;
    background: #0a84ff;
}

.phone-body {
    flex: 1;
    min-width: 0;
}

.phone-top,
.desk-top {
    display: flex;
    justify-content: space-between;
    gap: 8px;
}

.phone-top .faint,
.desk-top .faint {
    font-size: 13px;
    color: #8e8e93;
}

.phone-subject {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.phone-preview {
    display: -webkit-box;
    overflow: hidden;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    color: #8e8e93;
    font-size: 14px;
    line-height: 1.3;
}

.desk-row {
    display: flex;
    gap: 10px;
    padding: 10px 12px;
    border-left: 3px solid #0f6cbd;
    border-radius: 6px;
    background: #ffffff;
    color: #242424;
    font: 14px "Segoe UI", Arial, sans-serif;
}

.desk-avatar {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    font-size: 12px;
    font-weight: 600;
}

.desk-body {
    flex: 1;
    min-width: 0;
}

.desk-subject {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: #0f6cbd;
    font-weight: 600;
}

.desk-preview {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: #616161;
    font-size: 13px;
}

@media (max-width: 1100px) {
    .mocks {
        grid-template-columns: minmax(0, 1fr);
    }
}

@media (max-width: 760px) {
    .facts {
        grid-template-columns: minmax(0, 1fr);
    }

    .web-row {
        grid-template-columns: 90px minmax(0, 1fr) 40px;
        gap: 8px;
        padding: 0 10px;
        font-size: 13px;
    }
}
</style>
