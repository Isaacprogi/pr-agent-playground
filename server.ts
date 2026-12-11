import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Actor, configure } from 'nanosaas/common'
import { createPrAgent } from 'openloops-github-pr'

configure({ appName: 'openloops' })

const PORT = Number(process.env.PORT ?? 3000)
const ALLOWED_REPOS = (process.env.ALLOWED_REPOS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const DEFAULT_REPO = process.env.DEFAULT_REPO || ALLOWED_REPOS[0]
const ENABLE_WRITES = (process.env.ENABLE_WRITES ?? 'true') !== 'false'
const MODEL_PROVIDER = process.env.MODEL_PROVIDER ?? 'openai'
const MODEL_NAME = process.env.MODEL_NAME ?? 'gpt-6-luna'
const USER_ID = process.env.PLAYGROUND_USER_ID ?? '507f1f77bcf86cd799439011'

if (!process.env.GITHUB_TOKEN) console.warn('Warning: GITHUB_TOKEN is not set. GitHub calls will fail.')
if (ALLOWED_REPOS.length === 0) console.warn('Warning: ALLOWED_REPOS is empty, so the agent can reach any repo the token can see.')

// The profile is handed over so openloops does not look the user up in MongoDB.
const actor = Actor.fromClaims({ userId: USER_ID }).withProfile({ _id: USER_ID, preferences: {} })

const json = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
}

async function readBody(req: http.IncomingMessage, limit = 100_000): Promise<string> {
    let size = 0
    const chunks: Buffer[] = []
    for await (const chunk of req) {
        size += chunk.length
        if (size > limit) throw new Error('Request body too large')
        chunks.push(chunk as Buffer)
    }
    return Buffer.concat(chunks).toString('utf8')
}

async function chat(message: string, chatId?: string) {
    // One agent per request: an Agent instance holds the state of the run it is executing.
    const github: string[] = []
    const activity: string[] = []

    const tracedFetch: typeof fetch = async (input, init) => {
        const res = await fetch(input, init)
        const url = new URL(String(input))
        github.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search} -> ${res.status}`)
        return res
    }

    const agent = createPrAgent({
        allowedRepos: ALLOWED_REPOS.length ? ALLOWED_REPOS : undefined,
        defaultRepo: DEFAULT_REPO,
        enableWrites: ENABLE_WRITES,
        getToken: () => process.env.GITHUB_TOKEN,
        fetch: tracedFetch,
    })
    agent.onActivity((a) => {
        if (a && activity[activity.length - 1] !== a) activity.push(a)
    })

    const result = await agent.run({
        input: { message, chatId },
        options: { modelProvider: MODEL_PROVIDER, modelName: MODEL_NAME } as any,
        actor,
    })

    return {
        chatId: result.data?._id ? String(result.data._id) : chatId,
        answer: result.data?.lastAnswer ?? null,
        status: result.data?.state?.status ?? null,
        error: result.error ?? null,
        errorCode: result.errorCode ?? null,
        activity,
        github,
    }
}

const server = http.createServer(async (req, res) => {
    try {
        const url = new URL(req.url ?? '/', 'http://localhost')

        if (req.method === 'GET' && url.pathname === '/') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
            res.end(await readFile(join(import.meta.dirname, 'public', 'index.html')))
            return
        }

        if (req.method === 'GET' && url.pathname === '/api/config') {
            return json(res, 200, {
                allowedRepos: ALLOWED_REPOS,
                defaultRepo: DEFAULT_REPO ?? null,
                writes: ENABLE_WRITES,
                model: `${MODEL_PROVIDER}/${MODEL_NAME}`,
                hasGithubToken: Boolean(process.env.GITHUB_TOKEN),
            })
        }

        if (req.method === 'POST' && url.pathname === '/api/chat') {
            let body: any
            try {
                body = JSON.parse(await readBody(req))
            } catch {
                return json(res, 400, { error: 'Invalid JSON body' })
            }
            const message = typeof body?.message === 'string' ? body.message.trim() : ''
            const chatId = body?.chatId
            if (!message || message.length > 4000) return json(res, 400, { error: 'message is required, max 4000 characters' })
            if (chatId !== undefined && chatId !== null && !/^[a-f0-9]{24}$/.test(String(chatId))) {
                return json(res, 400, { error: 'chatId is invalid' })
            }
            return json(res, 200, await chat(message, chatId ? String(chatId) : undefined))
        }

        json(res, 404, { error: 'Not found' })
    } catch (error) {
        console.error(error)
        json(res, 500, { error: error instanceof Error ? error.message : 'Server error' })
    }
})

// Local only: there is no login, and the GitHub token stays on this machine.
server.listen(PORT, '127.0.0.1', () => console.log(`PR assistant playground: http://localhost:${PORT}`))
