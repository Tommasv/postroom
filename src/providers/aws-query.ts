import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { formBody, PROVIDER_ROUTE } from './http.js'
import { uuid } from './types.js'

export type AwsQueryHandler = (
    params: URLSearchParams,
    request: FastifyRequest,
    reply: FastifyReply,
) => Promise<unknown>

const actions = new Map<string, AwsQueryHandler>()

export const registerAwsQueryAction = (action: string, handler: AwsQueryHandler) => {
    actions.set(action, handler)
}

const escapeXml = (value: string): string => value.replace(/[<>&'"]/g, (char) => `&#${char.charCodeAt(0)};`)

export const xml = (value: string): string => escapeXml(value)

export const awsQueryError = (reply: FastifyReply, status: number, code: string, message: string,
    namespace = 'http://ses.amazonaws.com/doc/2010-12-01/') => reply.code(status)
    .header('content-type', 'text/xml')
    .send(`<ErrorResponse xmlns="${namespace}"><Error><Type>Sender</Type><Code>${escapeXml(code)}</Code>`
        + `<Message>${escapeXml(message)}</Message></Error><RequestId>${uuid()}</RequestId></ErrorResponse>`)

export const awsQueryResponse = (reply: FastifyReply, action: string, result: string,
    namespace = 'http://ses.amazonaws.com/doc/2010-12-01/') => reply.code(200)
    .header('content-type', 'text/xml')
    .send(`<${action}Response xmlns="${namespace}"><${action}Result>${result}</${action}Result>`
        + `<ResponseMetadata><RequestId>${uuid()}</RequestId></ResponseMetadata></${action}Response>`)

export const memberList = (params: URLSearchParams, prefix: string): string[] => [...params.keys()]
    .map((key) => new RegExp(`^${prefix.replace(/\./g, '\\.')}\\.member\\.(\\d+)$`).exec(key))
    .filter((match) => match !== null)
    .map((match) => [Number(match[1]), params.get(match[0]) ?? ''] as const)
    .sort(([a], [b]) => a - b)
    .map(([, value]) => value)

export const memberIndexes = (params: URLSearchParams, prefix: string): number[] => [...new Set([...params.keys()]
    .map((key) => new RegExp(`^${prefix.replace(/\./g, '\\.')}\\.member\\.(\\d+)\\.`).exec(key))
    .filter((match) => match !== null)
    .map((match) => Number(match[1])))]
    .sort((a, b) => a - b)

export const registerAwsQueryRoute = (app: FastifyInstance) => {
    app.post('/', PROVIDER_ROUTE, async (request, reply) => {
        const params = formBody(request)
        const action = params.get('Action') ?? ''
        const handler = actions.get(action)

        if (handler === undefined) {
            return awsQueryError(reply, 400, 'InvalidAction',
                `The action ${action === '' ? '(missing)' : action} is not supported by Postroom.`)
        }

        return await handler(params, request, reply)
    })
}
