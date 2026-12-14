/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'
import { config, proxy } from '../src/proxy'

// What the pod sees behind host nginx (Host: go.hostettler.io, plain http).
function request(
    path: string,
    method: string,
    headers: Record<string, string> = {}
): NextRequest {
    return new NextRequest(new URL(path, 'http://go.hostettler.io'), {
        method,
        headers,
    })
}

// NextResponse.next(): the request goes on to the route.
function passedOn(response: Response): boolean {
    return response.headers.get('x-middleware-next') === '1'
}

describe('proxy', () => {
    const saved = process.env.GO_WEB_ORIGIN

    beforeEach(() => {
        process.env.GO_WEB_ORIGIN = 'https://go.hostettler.io'
    })

    afterAll(() => {
        if (saved === undefined) {
            delete process.env.GO_WEB_ORIGIN
        } else {
            process.env.GO_WEB_ORIGIN = saved
        }
    })

    it('runs on every API route', () => {
        expect(config.matcher).toContain('/api/:path*')
    })

    it('refuses a same-site POST to the API with 403 and does not echo the headers', async () => {
        const response = proxy(
            request('/api/games/1/pass', 'POST', {
                'sec-fetch-site': 'same-site',
                origin: 'https://zueri.hostettler.io',
            })
        )

        expect(response.status).toBe(403)
        expect(passedOn(response)).toBe(false)
        expect(response.headers.get('content-type')).toMatch(
            /^application\/json/
        )
        const body = await response.text()
        expect(JSON.parse(body)).toEqual({
            error: 'Cross-origin request refused',
        })
        expect(body).not.toContain('zueri')
        expect(body).not.toContain('same-site')
    })

    it('refuses a same-site DELETE to the API', () => {
        const response = proxy(
            request('/api/games/1', 'DELETE', { 'sec-fetch-site': 'same-site' })
        )
        expect(response.status).toBe(403)
    })

    it('refuses an Origin-only POST from a sibling subdomain', () => {
        const response = proxy(
            request('/api/subscriptions', 'POST', {
                origin: 'https://evil.hostettler.io',
            })
        )
        expect(response.status).toBe(403)
    })

    it.each([
        ['same-origin', { 'sec-fetch-site': 'same-origin' }],
        ['the own Origin', { origin: 'https://go.hostettler.io' }],
        ['neither header', {}],
    ])('passes a POST to the API with %s on', (_name, headers) => {
        const response = proxy(request('/api/games', 'POST', headers))
        expect(passedOn(response)).toBe(true)
    })

    it('passes a cross-site GET to the API on', () => {
        const response = proxy(
            request('/api/games', 'GET', { 'sec-fetch-site': 'cross-site' })
        )
        expect(passedOn(response)).toBe(true)
    })

    it('leaves the API without the pages Content-Security-Policy', () => {
        const response = proxy(
            request('/api/games', 'POST', { 'sec-fetch-site': 'same-origin' })
        )
        expect(response.headers.get('content-security-policy')).toBeNull()
    })

    it('still gives pages their Content-Security-Policy', () => {
        const response = proxy(request('/game/1', 'GET'))
        expect(passedOn(response)).toBe(true)
        expect(response.headers.get('content-security-policy')).toMatch(
            /script-src 'self' 'nonce-[A-Za-z0-9+/]+=*'/
        )
    })
})
