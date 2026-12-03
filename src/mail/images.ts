export type ImageInfo = {
    format: 'png' | 'jpeg' | 'gif' | 'webp'
    width: number
    height: number
}

const jpegSize = (data: Buffer): ImageInfo | null => {
    let offset = 2

    while (offset + 9 < data.length) {
        if (data[offset] !== 0xff) {
            offset++
            continue
        }

        const marker = data[offset + 1]

        if (marker >= 0xc0 && marker <= 0xcf && ! [0xc4, 0xc8, 0xcc].includes(marker)) {
            return {
                format: 'jpeg',
                height: data.readUInt16BE(offset + 5),
                width: data.readUInt16BE(offset + 7),
            }
        }

        offset += 2 + data.readUInt16BE(offset + 2)
    }

    return null
}

const webpSize = (data: Buffer): ImageInfo | null => {
    const chunk = data.toString('ascii', 12, 16)

    if (chunk === 'VP8X' && data.length >= 30) {
        return {
            format: 'webp',
            width: 1 + data.readUIntLE(24, 3),
            height: 1 + data.readUIntLE(27, 3),
        }
    }

    if (chunk === 'VP8 ' && data.length >= 30) {
        return {
            format: 'webp',
            width: data.readUInt16LE(26) & 0x3fff,
            height: data.readUInt16LE(28) & 0x3fff,
        }
    }

    if (chunk === 'VP8L' && data.length >= 25) {
        const bits = data.readUInt32LE(21)

        return {
            format: 'webp',
            width: (bits & 0x3fff) + 1,
            height: ((bits >> 14) & 0x3fff) + 1,
        }
    }

    return null
}

export const imageInfo = (data: Buffer): ImageInfo | null => {
    if (data.length >= 24 && data.toString('ascii', 1, 4) === 'PNG') {
        return {
            format: 'png',
            width: data.readUInt32BE(16),
            height: data.readUInt32BE(20),
        }
    }

    if (data.length >= 10 && data.toString('ascii', 0, 3) === 'GIF') {
        return {
            format: 'gif',
            width: data.readUInt16LE(6),
            height: data.readUInt16LE(8),
        }
    }

    if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) {
        return jpegSize(data)
    }

    if (data.length >= 16 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') {
        return webpSize(data)
    }

    return null
}

export const dataUriBytes = (uri: string): Buffer | null => {
    const match = /^data:[^;,]*(;[^,]*)?,(.*)$/is.exec(uri.trim())

    if (match === null) {
        return null
    }

    return /;base64/i.test(match[1] ?? '')
        ? Buffer.from(match[2].replace(/\s+/g, ''), 'base64')
        : Buffer.from(decodeURIComponent(match[2]))
}
