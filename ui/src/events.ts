import { ref } from 'vue'

export type InboxEventData = {
    type: string
    id?: string
    ids?: string[]
}

export const live = ref(false)

const listeners = new Set<(event: InboxEventData) => void>()
const source = new EventSource('/api/events')

source.onopen = () => {
    live.value = true
}

source.onerror = () => {
    live.value = false
}

for (const type of ['created', 'deleted', 'updated', 'faults']) {
    source.addEventListener(type, (event) => {
        const data = JSON.parse((event as MessageEvent<string>).data) as InboxEventData

        for (const listener of listeners) {
            listener(data)
        }
    })
}

export const onInboxEvent = (listener: (event: InboxEventData) => void): (() => void) => {
    listeners.add(listener)

    return () => listeners.delete(listener)
}
