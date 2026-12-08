import { describe, expect, it } from 'vitest'
import { fromApns, fromFcm, fromWebPush, pushContent, pushTitle } from '../../src/messaging/push.js'

describe('push notifications', () => {
    it('reads FCM messages with platform overrides', () => {
        const { views, data } = fromFcm({
            token: 'abc',
            notification: {
                title: 'Order shipped',
                body: 'Your order 1234 is on its way.',
                image: 'https://example.test/box.png',
            },
            android: {
                notification: {
                    title: 'Shipped (Android)',
                    channel_id: 'orders',
                },
            },
            apns: {
                payload: {
                    aps: {
                        badge: 3,
                        sound: 'default',
                    },
                    orderId: '1234',
                },
            },
            data: {
                screen: 'order',
            },
        })

        expect(views.android).toMatchObject({
            title: 'Shipped (Android)',
            body: 'Your order 1234 is on its way.',
            image: 'https://example.test/box.png',
        })
        expect(views.ios).toMatchObject({
            title: 'Order shipped',
            badge: 3,
            sound: 'default',
            silent: false,
        })
        expect(views.web).toBeUndefined()
        expect(data).toEqual({
            screen: 'order',
            orderId: '1234',
        })
    })

    it('recognises silent and web-only messages', () => {
        expect(fromFcm({
            token: 'abc',
            data: {
                sync: '1',
            },
        }).views.android?.silent).toBe(true)
        expect(Object.keys(fromFcm({
            token: 'abc',
            webpush: {
                notification: {
                    title: 'Hi',
                },
            },
        }).views)).toEqual(['web'])
        expect(fromApns({
            aps: {
                'content-available': 1,
            },
        }).silent).toBe(true)
    })

    it('reads APNs alerts in string and dictionary form', () => {
        expect(fromApns({
            aps: {
                alert: 'Plain text',
            },
        })).toMatchObject({
            title: '',
            body: 'Plain text',
        })
        expect(fromApns({
            aps: {
                alert: {
                    title: 'Title',
                    subtitle: 'Subtitle',
                    'loc-key': 'GAME_INVITE',
                },
            },
        })).toMatchObject({
            subtitle: 'Subtitle',
            body: 'GAME_INVITE',
            localized: true,
        })
    })

    it('reads Web Push payloads in JSON or plain text', () => {
        expect(fromWebPush('{"title":"Hello","body":"World","icon":"/i.png"}').view).toMatchObject({
            title: 'Hello',
            body: 'World',
            icon: '/i.png',
        })
        expect(fromWebPush('{"notification":{"title":"Angular","body":"Style","data":{"url":"/x"}}}')).toMatchObject({
            view: {
                title: 'Angular',
            },
            data: {
                url: '/x',
            },
        })
        expect(fromWebPush('just text').view.body).toBe('just text')
    })

    it('warns about truncated text and oversized payloads', () => {
        const { views, data } = fromFcm({
            token: 'abc',
            notification: {
                title: 'A very long notification title that will not fit',
                body: 'x'.repeat(200),
                image: 'http://example.test/a.png',
            },
        })
        const content = pushContent(views, data, 5000, 4096)
        const ids = content.checks.map((check) => `${check.platform ?? '-'}:${check.id}`)

        expect(ids).toEqual([
            '-:payload-size',
            'android:long-title',
            'android:collapsed-body',
            'android:image-https',
            'ios:long-title',
            'ios:long-body',
            'ios:image-https',
        ])
        expect(pushTitle(views)).toBe('A very long notification title that will not fit')
    })
})
