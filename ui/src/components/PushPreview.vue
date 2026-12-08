<script setup lang="ts">
import { BellOff, ChevronDown, Lock } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { PLATFORM_NAMES, type PushPlatform, type PushView } from '../messaging'

const props = defineProps<{
    views: Partial<Record<PushPlatform, PushView>>
    appName: string
    origin: string
    receivedAt: string
}>()

const expanded = ref(false)
const platforms = computed(() => (['ios', 'android', 'web'] as PushPlatform[])
    .filter((platform) => props.views[platform] !== undefined))
const date = computed(() => new Date(props.receivedAt))
const clock = computed(() => date.value.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
}))
const day = computed(() => date.value.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
}))
const initial = computed(() => (props.appName.trim()[0] ?? 'A').toUpperCase())
const view = (platform: PushPlatform): PushView => props.views[platform] as PushView
</script>

<template>
    <div class="previews">
        <figure v-for="platform in platforms" :key="platform" class="preview" :class="platform">
            <figcaption>
                <span>{{ PLATFORM_NAMES[platform] }}</span>
                <span v-if="platform === 'android' && ! view(platform).silent" class="segmented small">
                    <button :class="{ active: ! expanded }" @click="expanded = false">Collapsed</button>
                    <button :class="{ active: expanded }" @click="expanded = true">Expanded</button>
                </span>
                <span v-else-if="platform === 'ios'" class="faint">Lock screen</span>
                <span v-else class="faint">Desktop notification</span>
            </figcaption>
            <div v-if="platform !== 'web'" class="phone">
                <div class="screen" :class="platform">
                    <div class="status">
                        <Lock v-if="platform === 'ios'" class="lock" />
                        <span v-else>{{ clock }}</span>
                    </div>
                    <div class="clock">
                        <span class="day">{{ day }}</span>
                        <span class="time">{{ clock }}</span>
                    </div>
                    <div v-if="view(platform).silent" class="silent">
                        <BellOff class="icon-sm" />
                        <span>Silent notification: nothing is shown</span>
                    </div>
                    <div v-else-if="platform === 'ios'" class="note ios-note">
                        <span class="app-icon">{{ initial }}</span>
                        <span class="note-body">
                            <span class="note-top">
                                <strong class="line-1">{{ view(platform).title || appName }}</strong>
                                <span class="when">now</span>
                            </span>
                            <span v-if="view(platform).subtitle" class="line-1 subtitle">
                                {{ view(platform).subtitle }}
                            </span>
                            <span v-if="view(platform).body" class="clamp-4">{{ view(platform).body }}</span>
                        </span>
                        <img
                            v-if="view(platform).image.startsWith('https://')" class="thumb" :src="view(platform).image"
                            alt="" referrerpolicy="no-referrer"
                        >
                    </div>
                    <div v-else class="note android-note" :class="{ expanded }">
                        <span class="note-top">
                            <span class="small-icon">{{ initial }}</span>
                            <span class="app">{{ appName }}</span>
                            <span class="when">· now</span>
                            <ChevronDown class="chevron" />
                        </span>
                        <span class="android-content">
                            <span class="android-text">
                                <strong class="line-1">{{ view(platform).title || appName }}</strong>
                                <span v-if="view(platform).body" :class="expanded ? 'clamp-8' : 'line-1'">
                                    {{ view(platform).body }}
                                </span>
                            </span>
                            <img
                                v-if="! expanded && view(platform).image.startsWith('https://')" class="thumb"
                                :src="view(platform).image" alt="" referrerpolicy="no-referrer"
                            >
                        </span>
                        <img
                            v-if="expanded && view(platform).image.startsWith('https://')" class="big-image"
                            :src="view(platform).image" alt="" referrerpolicy="no-referrer"
                        >
                    </div>
                </div>
            </div>
            <div v-else class="desktop">
                <div v-if="view(platform).silent" class="silent light">
                    <BellOff class="icon-sm" />
                    <span>No title or text: the service worker decides what to show</span>
                </div>
                <div v-else class="web-note">
                    <span class="web-icon">
                        <img
                            v-if="view(platform).icon.startsWith('https://')" :src="view(platform).icon" alt=""
                            referrerpolicy="no-referrer"
                        >
                        <template v-else>{{ initial }}</template>
                    </span>
                    <span class="web-text">
                        <strong class="line-1">{{ view(platform).title || '(no title)' }}</strong>
                        <span class="origin line-1">{{ origin }}</span>
                        <span v-if="view(platform).body" class="clamp-3">{{ view(platform).body }}</span>
                    </span>
                </div>
            </div>
        </figure>
    </div>
</template>

<style scoped>
.previews {
    display: flex;
    flex-wrap: wrap;
    gap: 28px;
}

.preview {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: 0;
}

figcaption {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-height: 28px;
    font-size: 13px;
    font-weight: 600;
}

figcaption .faint {
    font-weight: 400;
}

.segmented.small button {
    height: 24px;
    padding: 0 8px;
    font-size: 12px;
}

.phone {
    width: 300px;
    padding: 10px;
    border-radius: 46px;
    background: #111114;
    box-shadow: 0 0 0 1px #2a2a30, var(--shadow-lg);
}

.screen {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 560px;
    overflow: hidden;
    border-radius: 37px;
    color: #fff;
}

.screen.ios {
    background: linear-gradient(160deg, #3a4a8c 0%, #6b4f9e 45%, #c06c84 100%);
    font-family: -apple-system, "SF Pro Text", "Inter Variable", system-ui, sans-serif;
}

.screen.android {
    background: linear-gradient(170deg, #1f3b3a 0%, #24504a 50%, #3f6b52 100%);
    font-family: Roboto, "Google Sans", "Inter Variable", system-ui, sans-serif;
}

.status {
    display: flex;
    justify-content: center;
    height: 34px;
    padding-top: 12px;
    font-size: 12px;
    font-weight: 600;
}

.android .status {
    justify-content: flex-start;
    padding-left: 22px;
}

.lock {
    width: 15px;
    height: 15px;
}

.clock {
    display: flex;
    flex-direction: column;
    align-items: center;
    margin: 4px 0 22px;
}

.android .clock {
    align-items: flex-start;
    padding-left: 22px;
    flex-direction: column-reverse;
}

.day {
    font-size: 15px;
    font-weight: 500;
    opacity: 0.9;
}

.time {
    font-size: 72px;
    font-weight: 600;
    line-height: 1;
    letter-spacing: -0.02em;
}

.android .time {
    font-size: 64px;
    font-weight: 400;
}

.note {
    margin: 0 8px;
    color: #111;
}

.ios-note {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 11px 12px;
    border-radius: 20px;
    background: rgb(246 246 248 / 0.82);
    backdrop-filter: blur(20px);
    font-size: 14px;
    line-height: 1.3;
}

.app-icon,
.small-icon,
.web-icon {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    overflow: hidden;
    background: linear-gradient(145deg, #5b5bd6, #8e4ec6);
    color: #fff;
    font-weight: 700;
}

.app-icon {
    width: 36px;
    height: 36px;
    border-radius: 9px;
    font-size: 17px;
}

.note-body {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
}

.note-top {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
}

.note-top strong {
    flex: 1;
}

.when {
    flex-shrink: 0;
    color: #6b6b73;
    font-size: 12.5px;
}

.subtitle {
    font-weight: 500;
}

.thumb {
    width: 38px;
    height: 38px;
    flex-shrink: 0;
    border-radius: 7px;
    object-fit: cover;
}

.android-note {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px 14px 14px;
    border-radius: 24px;
    background: #f3f5f3;
    font-size: 14px;
    line-height: 1.35;
}

.android-note .note-top {
    align-items: center;
    font-size: 12px;
    color: #45474a;
}

.small-icon {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    font-size: 11px;
}

.app {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.chevron {
    width: 16px;
    height: 16px;
    margin-left: auto;
    transition: transform 0.15s;
}

.expanded .chevron {
    transform: rotate(180deg);
}

.android-content {
    display: flex;
    gap: 10px;
    padding-left: 28px;
}

.android-text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    color: #45474a;
}

.android-text strong {
    color: #1b1c1e;
    font-weight: 500;
}

.big-image {
    width: calc(100% - 28px);
    max-height: 140px;
    margin-left: 28px;
    border-radius: 12px;
    object-fit: cover;
}

.silent {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 10px;
    padding: 12px 14px;
    border: 1px dashed rgb(255 255 255 / 0.5);
    border-radius: 18px;
    color: rgb(255 255 255 / 0.9);
    font-size: 13px;
}

.silent.light {
    margin: 0;
    border-color: var(--border-strong);
    color: var(--muted);
}

.desktop {
    width: 360px;
    padding: 18px;
    border-radius: var(--radius);
    background: repeating-linear-gradient(45deg, var(--subtle) 0 10px, var(--surface-2) 10px 20px);
    border: 1px solid var(--border);
}

.web-note {
    display: flex;
    gap: 12px;
    padding: 12px;
    border-radius: 14px;
    background: var(--surface);
    box-shadow: var(--shadow-lg);
    font-size: 13.5px;
    line-height: 1.35;
}

.web-icon {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    font-size: 17px;
}

.web-icon img {
    width: 100%;
    height: 100%;
    object-fit: cover;
}

.web-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
}

.origin {
    color: var(--muted);
    font-size: 12px;
}

.line-1 {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.clamp-3,
.clamp-4,
.clamp-8 {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    overflow-wrap: anywhere;
    white-space: pre-line;
}

.clamp-3 {
    -webkit-line-clamp: 3;
    line-clamp: 3;
}

.clamp-4 {
    -webkit-line-clamp: 4;
    line-clamp: 4;
}

.clamp-8 {
    -webkit-line-clamp: 8;
    line-clamp: 8;
}

@media (max-width: 760px) {
    .previews {
        justify-content: center;
    }

    .phone {
        width: 270px;
    }

    .screen {
        height: 500px;
    }

    .desktop {
        width: 100%;
        max-width: 360px;
    }
}
</style>
