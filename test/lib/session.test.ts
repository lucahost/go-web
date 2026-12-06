/**
 * @jest-environment node
 */
import type { NextApiRequest, NextApiResponse } from 'next'
import {
    SESSION_COOKIE_NAME,
    SESSION_MAX_AGE_SECONDS,
    createSessionToken,
    getSessionUser,
    setSessionUser,
    verifySessionToken,
} from '../../src/lib/session'

const TEST_SECRET = 'test-session-secret-0123456789abcdef'

function makeReq(opts: {
    cookies?: Record<string, string>
    cookieHeader?: string
}): Pick<NextApiRequest, 'cookies' | 'headers'> {
    return {
        cookies: opts.cookies ?? {},
        headers: opts.cookieHeader ? { cookie: opts.cookieHeader } : {},
    }
}

function makeRes(): {
    headers: Record<string, string | string[]>
    res: Pick<NextApiResponse, 'getHeader' | 'setHeader'>
} {
    const headers: Record<string, string | string[]> = {}
    return {
        headers,
        res: {
            getHeader: (name: string) => headers[name.toLowerCase()],
            setHeader: (
                name: string,
                value: number | string | readonly string[]
            ) => {
                headers[name.toLowerCase()] = Array.isArray(value)
                    ? [...value]
                    : String(value)
                return undefined as unknown as NextApiResponse
            },
        },
    }
}

describe('session module', () => {
    const origSecret = process.env.SESSION_SECRET
    const origNodeEnv = process.env.NODE_ENV

    beforeEach(() => {
        process.env.SESSION_SECRET = TEST_SECRET
        ;(process.env as Record<string, string | undefined>).NODE_ENV = 'test'
    })

    afterEach(() => {
        if (origSecret === undefined) {
            delete process.env.SESSION_SECRET
        } else {
            process.env.SESSION_SECRET = origSecret
        }
        ;(process.env as Record<string, string | undefined>).NODE_ENV =
            origNodeEnv
    })

    it('creates and verifies a valid session token', () => {
        const token = createSessionToken(42)
        expect(verifySessionToken(token)).toBe(42)
    })

    it('reads a valid session from req.cookies', () => {
        const token = createSessionToken(7)
        const req = makeReq({ cookies: { [SESSION_COOKIE_NAME]: token } })
        expect(getSessionUser(req)).toBe(7)
    })

    it('reads a valid session from req.headers.cookie when req.cookies is empty', () => {
        const token = createSessionToken(13)
        const req = makeReq({
            cookieHeader: `other=abc; ${SESSION_COOKIE_NAME}=${token}; another=1`,
        })
        expect(getSessionUser(req)).toBe(13)
    })

    it('returns null when the session cookie is missing', () => {
        expect(getSessionUser(makeReq({}))).toBeNull()
        expect(getSessionUser(makeReq({ cookieHeader: 'other=123' }))).toBeNull()
    })

    it('rejects a tampered user id', () => {
        const token = createSessionToken(7)
        const [, sig] = token.split('.')
        const forged = `8.${sig}`
        expect(verifySessionToken(forged)).toBeNull()
        expect(
            getSessionUser(
                makeReq({ cookies: { [SESSION_COOKIE_NAME]: forged } })
            )
        ).toBeNull()
    })

    it('rejects a tampered signature', () => {
        const token = createSessionToken(7)
        const [id, sig] = token.split('.')
        const flipped = (sig[0] === 'a' ? 'b' : 'a') + sig.slice(1)
        expect(verifySessionToken(`${id}.${flipped}`)).toBeNull()
        expect(verifySessionToken(`${id}.${sig.slice(0, 62)}`)).toBeNull()
        expect(verifySessionToken(`${id}.not-hex`)).toBeNull()
        expect(verifySessionToken(`${id}.${sig}.extra`)).toBeNull()
        expect(verifySessionToken('invalid')).toBeNull()
        expect(verifySessionToken('')).toBeNull()
    })

    it('rejects tokens signed with a different secret', () => {
        const token = createSessionToken(7)
        process.env.SESSION_SECRET = 'a-completely-different-secret'
        expect(verifySessionToken(token)).toBeNull()
    })

    it('rejects invalid user ids when creating tokens', () => {
        expect(() => createSessionToken(0)).toThrow()
        expect(() => createSessionToken(-5)).toThrow()
        expect(() => createSessionToken(1.5)).toThrow()
        expect(() => createSessionToken(Number.NaN)).toThrow()
    })

    it('sets __Host-go_session cookie with required security attributes', () => {
        const { headers, res } = makeRes()
        setSessionUser(res, 99)

        const setCookie = headers['set-cookie']
        expect(typeof setCookie).toBe('string')
        const value = setCookie as string
        expect(value).toMatch(/^__Host-go_session=99\.[0-9a-f]{64};/)
        expect(value).toContain('Path=/')
        expect(value).toContain(`Max-Age=${SESSION_MAX_AGE_SECONDS}`)
        expect(value).toContain('HttpOnly')
        expect(value).toContain('Secure')
        expect(value).toContain('SameSite=Lax')
        expect(value).not.toMatch(/;\s*Domain=/i)
    })

    it('preserves existing Set-Cookie headers when setting the session cookie', () => {
        const { headers, res } = makeRes()
        res.setHeader('Set-Cookie', 'foo=bar; Path=/')
        setSessionUser(res, 11)

        const setCookie = headers['set-cookie']
        expect(Array.isArray(setCookie)).toBe(true)
        expect(setCookie).toHaveLength(2)
        expect((setCookie as string[])[0]).toBe('foo=bar; Path=/')
        expect((setCookie as string[])[1]).toContain('__Host-go_session=11.')
    })

    it('throws when SESSION_SECRET is missing in production', () => {
        delete process.env.SESSION_SECRET
        ;(process.env as Record<string, string | undefined>).NODE_ENV =
            'production'

        expect(() => createSessionToken(1)).toThrow(/SESSION_SECRET/)
        expect(() => getSessionUser(makeReq({}))).toThrow(/SESSION_SECRET/)
    })

    it('uses a fixed dev fallback secret only when NODE_ENV is development', () => {
        delete process.env.SESSION_SECRET
        ;(process.env as Record<string, string | undefined>).NODE_ENV =
            'development'

        const token = createSessionToken(5)
        expect(verifySessionToken(token)).toBe(5)
    })
})
