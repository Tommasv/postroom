import { ref } from 'vue'
import type { Router } from 'vue-router'
import { api, type MessageSummary } from './api'
import { onInboxEvent } from './events'

const STORAGE_KEY = 'deadletter.notifications'

export const notificationsEnabled = ref(window.localStorage.getItem(STORAGE_KEY) === 'on'
    && window.Notification !== undefined && window.Notification.permission === 'granted')

export const toggleNotifications = async () => {
    if (notificationsEnabled.value) {
        notificationsEnabled.value = false
        window.localStorage.setItem(STORAGE_KEY, 'off')

        return
    }

    if (window.Notification === undefined) {
        window.alert('This browser does not support notifications.')

        return
    }

    const permission = await window.Notification.requestPermission()

    notificationsEnabled.value = permission === 'granted'
    window.localStorage.setItem(STORAGE_KEY, notificationsEnabled.value ? 'on' : 'off')
}

export const startNotifications = (router: Router) => onInboxEvent(async (event) => {
    if (! notificationsEnabled.value || event.type !== 'created' || event.id === undefined) {
        return
    }

    const message = await api<MessageSummary>(`/api/messages/${event.id}`)
    const notification = new window.Notification(message.subject || '(no subject)', {
        body: `${message.from || message.envelopeFrom}${message.source === '' ? '' : ` · ${message.source}`}`,
        icon: '/favicon.svg',
        tag: message.id,
    })

    notification.onclick = () => {
        window.focus()
        router.push(`/messages/${message.id}`)
        notification.close()
    }
})
