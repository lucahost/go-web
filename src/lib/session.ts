import crypto from 'node:crypto'
import type { NextApiRequest, NextApiResponse } from 'next'

export const SESSION_COOKIE_NAME = '__Host-go_session'
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 365 // 1 year

const DEV_FALLBACK_SECRET = 'go-web-dev-session-secret-not-for-production'
const USER_ID_RE = /^[1-9]\d*$/
const HMAC_HEX_RE = /^[0-9a-f]{64}$/

function getSessionSecret(): string {
    const secret = process.env.SESSION_SECRET
    if (secret && secret.length > 0) {
        return secret
    }
    if (process.env.NODE_ENV === 'development') {
        return DEV_FALLBACK_SECRET
    }
    throw new Error('SESSION_SECRET environment variable is required')
}

function signUserId(userId: string, secret: string): Buffer {
    return crypto.createHmac('sha256', secret).update(userId).digest()
}

export function createSessionToken(id: number): string {
    if (!Number.isSafeInteger(id) || id <= 0) {
        throw new Error(`Invalid user id for session: ${id}`)
    }
    const secret = getSessionSecret()
    const payload = String(id)
    const signature = signUserId(payload, secret).toString('hex')
    return `${payload}.${signature}`
}

export function verifySessionToken(token: string): number | null {
    const secret = getSessionSecret()
    if (typeof token !== 'string' || token.length === 0) {
        return null
    }
    const parts = token.split('.')
    if (parts.length !== 2) {
        return null
    }
    const [idStr, sigHex] = parts
    if (!USER_ID_RE.test(idStr) || !HMAC_HEX_RE.test(sigHex)) {
        return null
    }
    const id = Number(idStr)
    if (!Number.isSafeInteger(id)) {
        return null
    }
    const expected = signUserId(idStr, secret)
    const provided = Buffer.from(sigHex, 'hex')
    if (provided.length !== expected.length) {
        return null
    }
    if (!crypto.timingSafeEqual(provided, expected)) {
        return null
    }
    return id
}

function readCookieFromHeader(
    cookieHeader: string | undefined,
    name: string
): string | undefined {
    if (!cookieHeader) {
        return undefined
    }
    for (const part of cookieHeader.split(';')) {
        const idx = part.indexOf('=')
        if (idx === -1) continue
        const key = part.slice(0, idx).trim()
        if (key === name) {
            return part.slice(idx + 1).trim()
        }
    }
    return undefined
}

export function getSessionUser(
    req: Pick<NextApiRequest, 'cookies' | 'headers'>
): number | null {
    // Validate secret availability up front so production fails closed (500)
    // even on requests that carry no cookie.
    getSessionSecret()

    const raw =
        req.cookies && SESSION_COOKIE_NAME in req.cookies
            ? req.cookies[SESSION_COOKIE_NAME]
            : readCookieFromHeader(req.headers?.cookie, SESSION_COOKIE_NAME)

    if (!raw) {
        return null
    }
    return verifySessionToken(raw)
}

export function setSessionUser(
    res: Pick<NextApiResponse, 'getHeader' | 'setHeader'>,
    id: number
): void {
    const token = createSessionToken(id)
    const cookie = `${SESSION_COOKIE_NAME}=${token}; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}; HttpOnly; Secure; SameSite=Lax`
    const existing = res.getHeader('Set-Cookie')
    if (!existing) {
        res.setHeader('Set-Cookie', cookie)
    } else if (Array.isArray(existing)) {
        res.setHeader('Set-Cookie', [...existing, cookie])
    } else {
        res.setHeader('Set-Cookie', [String(existing), cookie])
    }
}
