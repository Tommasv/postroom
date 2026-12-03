<script setup lang="ts">
import { CalendarDays, Clock, MapPin, Users } from 'lucide-vue-next'
import type { CalendarInfo } from '../api'

defineProps<{
    calendars: CalendarInfo[]
}>()

type CalendarEvent = CalendarInfo['events'][number]

const toDate = (value: string): Date => new Date(value.length === 10 ? `${value}T00:00:00` : value)

const day = (event: CalendarEvent) => event.start === null ? null : toDate(event.start)

const timeRange = (event: CalendarEvent): string => {
    if (event.start === null) {
        return 'No start time'
    }

    const start = toDate(event.start)
    const date = start.toLocaleDateString([], {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
    })

    if (event.allDay) {
        return `${date}, all day`
    }

    const time = (value: Date) => value.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
    })
    const end = event.end === null ? '' : ` – ${time(toDate(event.end))}`
    const zone = event.timezone === null || event.timezone === 'UTC' ? '' : ` (${event.timezone})`

    return `${date}, ${time(start)}${end}${zone}`
}

const STATUS: Record<string, string> = {
    ACCEPTED: 'accepted',
    DECLINED: 'declined',
    TENTATIVE: 'maybe',
    'NEEDS-ACTION': 'invited',
}
</script>

<template>
    <div class="calendars">
        <template v-for="(calendar, index) in calendars" :key="index">
            <article v-for="event in calendar.events" :key="event.uid ?? event.summary" class="event card">
                <div class="date-tile">
                    <template v-if="day(event)">
                        <span class="month">{{ day(event)?.toLocaleDateString([], { month: 'short' }) }}</span>
                        <span class="day">{{ day(event)?.getDate() }}</span>
                    </template>
                    <CalendarDays v-else class="icon" />
                </div>
                <div class="event-body">
                    <div class="event-title">
                        <strong>{{ event.summary || '(no title)' }}</strong>
                        <span v-if="calendar.method" class="badge accent">{{ calendar.method.toLowerCase() }}</span>
                        <span v-if="event.status === 'CANCELLED'" class="badge error">cancelled</span>
                    </div>
                    <div class="meta"><Clock class="icon-sm" />{{ timeRange(event) }}</div>
                    <div v-if="event.location" class="meta"><MapPin class="icon-sm" />{{ event.location }}</div>
                    <div v-if="event.organizer || event.attendees.length > 0" class="meta people">
                        <Users class="icon-sm" />
                        <span v-if="event.organizer" class="person organizer">
                            {{ event.organizer.name || event.organizer.email }} <span class="faint">organizer</span>
                        </span>
                        <span v-for="attendee in event.attendees" :key="attendee.email" class="person">
                            {{ attendee.name || attendee.email }}
                            <span v-if="attendee.status" class="faint">
                                {{ STATUS[attendee.status] ?? attendee.status.toLowerCase() }}
                            </span>
                        </span>
                    </div>
                    <p v-if="event.description" class="description">{{ event.description }}</p>
                </div>
            </article>
        </template>
    </div>
</template>

<style scoped>
.calendars {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-bottom: 12px;
}

.event {
    display: flex;
    gap: 14px;
    padding: 14px 16px;
}

.date-tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 56px;
    height: 60px;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface-2);
    color: var(--muted);
}

.month {
    width: 100%;
    padding: 2px 0;
    background: var(--error);
    color: #fff;
    font-size: 11px;
    font-weight: 700;
    text-align: center;
    text-transform: uppercase;
}

.day {
    padding-top: 2px;
    color: var(--text);
    font-size: 22px;
    font-weight: 700;
}

.event-body {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    font-size: 13px;
}

.event-title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    font-size: 14.5px;
}

.meta {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text-2);
}

.meta .icon-sm {
    color: var(--muted);
}

.people {
    flex-wrap: wrap;
}

.person {
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--subtle);
}

.person.organizer {
    background: var(--accent-soft);
}

.description {
    margin: 4px 0 0;
    white-space: pre-wrap;
    color: var(--muted);
}
</style>
