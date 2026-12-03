export type CalendarPerson = {
    name: string
    email: string
    status: string | null
    role: string | null
}

export type CalendarEvent = {
    uid: string | null
    summary: string
    start: string | null
    end: string | null
    allDay: boolean
    timezone: string | null
    location: string
    description: string
    status: string | null
    sequence: number | null
    organizer: CalendarPerson | null
    attendees: CalendarPerson[]
}

export type CalendarInfo = {
    method: string | null
    partMethod: string | null
    timezones: string[]
    events: CalendarEvent[]
    problems: string[]
}

type Property = {
    name: string
    params: Record<string, string>
    value: string
}

const unfold = (text: string): string[] => text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter((line) => line !== '')

const parseLine = (line: string): Property | null => {
    const match = /^([A-Za-z0-9-]+)((?:;[^:;=]+=(?:"[^"]*"|[^:;]*))*):(.*)$/.exec(line)

    if (match === null) {
        return null
    }

    const params: Record<string, string> = {}

    for (const param of match[2].matchAll(/;([^:;=]+)=("([^"]*)"|[^:;]*)/g)) {
        params[param[1].toUpperCase()] = param[3] ?? param[2]
    }

    return {
        name: match[1].toUpperCase(),
        params,
        value: match[3],
    }
}

const unescape = (value: string): string => value
    .replace(/\\n/gi, '\n')
    .replace(/\\([,;\\])/g, '$1')

const parseDate = (property: Property | undefined): {
    iso: string | null
    allDay: boolean
    timezone: string | null
} => {
    if (property === undefined) {
        return {
            iso: null,
            allDay: false,
            timezone: null,
        }
    }

    const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(property.value.trim())

    if (match === null) {
        return {
            iso: null,
            allDay: false,
            timezone: property.params.TZID ?? null,
        }
    }

    const [, year, month, day, hour, minute, second, utc] = match
    const allDay = hour === undefined

    return {
        iso: allDay ? `${year}-${month}-${day}` : `${year}-${month}-${day}T${hour}:${minute}:${second}${utc ?? ''}`,
        allDay,
        timezone: utc === 'Z' ? 'UTC' : property.params.TZID ?? null,
    }
}

const person = (property: Property | undefined): CalendarPerson | null => property === undefined ? null : {
    name: property.params.CN ?? '',
    email: property.value.replace(/^mailto:/i, ''),
    status: property.params.PARTSTAT ?? null,
    role: property.params.ROLE ?? null,
}

export const parseCalendar = (text: string, partMethod: string | null): CalendarInfo => {
    const info: CalendarInfo = {
        method: null,
        partMethod,
        timezones: [],
        events: [],
        problems: [],
    }
    const stack: string[] = []
    let properties: Property[] = []

    for (const line of unfold(text)) {
        const property = parseLine(line)

        if (property === null) {
            continue
        }

        if (property.name === 'BEGIN') {
            stack.push(property.value.toUpperCase())

            if (property.value.toUpperCase() === 'VEVENT') {
                properties = []
            }

            continue
        }

        if (property.name === 'END') {
            const component = stack.pop()

            if (component === 'VEVENT') {
                const find = (name: string) => properties.find((candidate) => candidate.name === name)
                const start = parseDate(find('DTSTART'))
                const end = parseDate(find('DTEND'))

                info.events.push({
                    uid: find('UID')?.value ?? null,
                    summary: unescape(find('SUMMARY')?.value ?? ''),
                    start: start.iso,
                    end: end.iso,
                    allDay: start.allDay,
                    timezone: start.timezone,
                    location: unescape(find('LOCATION')?.value ?? ''),
                    description: unescape(find('DESCRIPTION')?.value ?? ''),
                    status: find('STATUS')?.value ?? null,
                    sequence: find('SEQUENCE') === undefined ? null : Number(find('SEQUENCE')?.value),
                    organizer: person(find('ORGANIZER')),
                    attendees: properties.filter((candidate) => candidate.name === 'ATTENDEE')
                        .map((candidate) => person(candidate) as CalendarPerson),
                })
            }

            continue
        }

        const current = stack.at(-1)

        if (current === 'VCALENDAR' && property.name === 'METHOD') {
            info.method = property.value.toUpperCase()
        } else if (current === 'VTIMEZONE' && property.name === 'TZID') {
            info.timezones.push(property.value)
        } else if (current === 'VEVENT') {
            properties.push(property)
        }
    }

    if (info.method === null) {
        info.problems.push('no-method')
    }

    if (info.partMethod === null) {
        info.problems.push('no-part-method')
    } else if (info.method !== null && info.partMethod.toUpperCase() !== info.method) {
        info.problems.push('method-mismatch')
    }

    if (info.events.length === 0) {
        info.problems.push('no-event')
    }

    for (const event of info.events) {
        if (event.uid === null) {
            info.problems.push('no-uid')
        }

        if (event.start === null) {
            info.problems.push('no-start')
        }

        if (event.timezone !== null && event.timezone !== 'UTC' && ! info.timezones.includes(event.timezone)) {
            info.problems.push('missing-timezone')
        }

        if (info.method === 'REQUEST' && event.organizer === null) {
            info.problems.push('no-organizer')
        }
    }

    info.problems = [...new Set(info.problems)]

    return info
}
