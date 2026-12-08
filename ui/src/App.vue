<script setup lang="ts">
import { Bell, BellOff, Check, Copy, Mail, Monitor, Moon, Settings, Sun } from 'lucide-vue-next'
import { computed, onMounted, ref } from 'vue'
import { api, copyText, type Info } from './api'
import FaultsMenu from './components/FaultsMenu.vue'
import MessagingDialog from './components/MessagingDialog.vue'
import SeznamDialog from './components/SeznamDialog.vue'
import SettingsDialog from './components/SettingsDialog.vue'
import { live } from './events'
import { notificationsEnabled, toggleNotifications } from './notifications'
import { cycleTheme, themeMode } from './theme'

const info = ref<Info | null>(null)
const copied = ref(false)
const showSettings = ref(false)
const showSeznam = ref(false)
const showMessaging = ref(false)

const openSeznam = () => {
    showSettings.value = false
    showSeznam.value = true
}

const openMessaging = () => {
    showSettings.value = false
    showMessaging.value = true
}

const smtpAddress = computed(() => `${window.location.hostname}:${info.value?.smtpPort ?? 1025}`)
const themeLabel = computed(() => ({
    system: 'Theme: system',
    light: 'Theme: light',
    dark: 'Theme: dark',
})[themeMode.value])

const copySmtp = async () => {
    await copyText(smtpAddress.value)
    copied.value = true
    setTimeout(() => {
        copied.value = false
    }, 1500)
}

onMounted(async () => {
    info.value = await api<Info>('/api/info')
})
</script>

<template>
    <header class="topbar">
        <RouterLink to="/" class="brand">
            <span class="logo"><Mail class="icon" /></span>
            <span class="brand-name">Postroom</span>
            <span class="brand-tag">local inbox</span>
        </RouterLink>
        <div class="topbar-right">
            <button class="chip" title="Copy SMTP address" @click="copySmtp">
                <span class="chip-label">SMTP</span>
                <span class="mono">{{ smtpAddress }}</span>
                <Check v-if="copied" class="icon-sm ok" />
                <Copy v-else class="icon-sm faint" />
            </button>
            <FaultsMenu />
            <span class="live" :class="{ on: live }" :title="live ? 'Receiving live updates' : 'Reconnecting…'">
                <span class="dot" /><span class="live-label">{{ live ? 'Live' : 'Offline' }}</span>
            </span>
            <button
                class="btn ghost icon-only"
                :title="notificationsEnabled ? 'Desktop notifications on' : 'Notify me about new mail'"
                @click="toggleNotifications"
            >
                <Bell v-if="notificationsEnabled" class="icon bell-on" />
                <BellOff v-else class="icon" />
            </button>
            <button class="btn ghost icon-only" title="Settings" @click="showSettings = true">
                <Settings class="icon" />
            </button>
            <button class="btn ghost icon-only" :title="themeLabel" @click="cycleTheme">
                <Monitor v-if="themeMode === 'system'" class="icon" />
                <Sun v-else-if="themeMode === 'light'" class="icon" />
                <Moon v-else class="icon" />
            </button>
        </div>
    </header>
    <RouterView :info="info" />
    <SettingsDialog
        v-if="showSettings" @close="showSettings = false" @seznam="openSeznam" @messaging="openMessaging"
    />
    <SeznamDialog v-if="showSeznam" @close="showSeznam = false" />
    <MessagingDialog v-if="showMessaging" :info="info" @close="showMessaging = false" />
</template>

<style scoped>
.topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    height: 56px;
    padding: 0 16px 0 18px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
}

.brand {
    display: flex;
    align-items: center;
    gap: 10px;
    color: var(--text);
    text-decoration: none;
}

.logo {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 8px;
    background: linear-gradient(135deg, #6e6ef7, #4a3fd1);
    color: #fff;
    box-shadow: 0 2px 6px rgb(91 91 214 / 0.35);
}

.brand-name {
    font-weight: 700;
    font-size: 15px;
    letter-spacing: -0.01em;
}

.brand-tag {
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--subtle);
    color: var(--muted);
    font-size: 11.5px;
    font-weight: 500;
}

.topbar-right {
    display: flex;
    align-items: center;
    gap: 8px;
}

.chip {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 30px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface-2);
    color: var(--text-2);
    font-size: 12.5px;
}

.chip:hover {
    border-color: var(--border-strong);
}

.chip-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    letter-spacing: 0.04em;
}

.ok {
    color: var(--success);
}

.bell-on {
    color: var(--accent-text);
}

.live {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 10px;
    border-radius: 999px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--muted);
}

.live .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--faint);
}

.live.on {
    color: var(--success-text);
    background: var(--success-soft);
}

.live.on .dot {
    background: var(--success);
    box-shadow: 0 0 0 0 rgb(48 164 108 / 0.6);
    animation: pulse 2s infinite;
}

@keyframes pulse {
    70% {
        box-shadow: 0 0 0 6px rgb(48 164 108 / 0);
    }

    100% {
        box-shadow: 0 0 0 0 rgb(48 164 108 / 0);
    }
}

@media (max-width: 760px) {
    .topbar {
        padding: 0 8px 0 12px;
        gap: 8px;
    }

    .brand-tag,
    .chip,
    .live-label {
        display: none;
    }

    .topbar-right {
        gap: 2px;
    }

    .live {
        padding: 0 8px;
    }
}
</style>
