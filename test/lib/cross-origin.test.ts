/**
 * @jest-environment node
 */
import {
    type OwnOrigin,
    ownOrigin,
    passesCrossOriginCheck,
} from '../../src/lib/cross-origin'

const PRODUCTION: OwnOrigin = {
    origin: 'https://go.hostettler.io',
    development: false,
}
const DEVELOPMENT: OwnOrigin = { origin: undefined, development: true }

function request(
    method: string,
    headers: { 'sec-fetch-site'?: string; origin?: string } = {}
) {
    return { method, headers: new Headers(headers) }
}

describe('passesCrossOriginCheck', () => {
    describe('with Sec-Fetch-Site', () => {
        it('allows a POST from the same origin', () => {
            expect(
                passesCrossOriginCheck(
                    request('POST', { 'sec-fetch-site': 'same-origin' }),
                    PRODUCTION
                )
            ).toBe(true)
        })

        it('allows a request the user started (none)', () => {
            expect(
                passesCrossOriginCheck(
                    request('POST', { 'sec-fetch-site': 'none' }),
                    PRODUCTION
                )
            ).toBe(true)
        })

        it('refuses a POST from a sibling subdomain (same-site)', () => {
            expect(
                passesCrossOriginCheck(
                    request('POST', {
                        'sec-fetch-site': 'same-site',
                        origin: 'https://zueri.hostettler.io',
                    }),
                    PRODUCTION
                )
            ).toBe(false)
        })

        it('refuses a POST from another site (cross-site)', () => {
            expect(
                passesCrossOriginCheck(
                    request('POST', { 'sec-fetch-site': 'cross-site' }),
                    PRODUCTION
                )
            ).toBe(false)
        })

        it('refuses same-site even when Origin names the app', () => {
            // Sec-Fetch-Site decides when present; Origin is only the fallback.
            expect(
                passesCrossOriginCheck(
                    request('POST', {
                        'sec-fetch-site': 'same-site',
                        origin: 'https://go.hostettler.io',
                    }),
                    PRODUCTION
                )
            ).toBe(false)
        })

        it('refuses a value it does not know', () => {
            expect(
                passesCrossOriginCheck(
                    request('POST', { 'sec-fetch-site': 'Same-Origin' }),
                    PRODUCTION
                )
            ).toBe(false)
        })

        it('refuses a DELETE from a sibling subdomain (same-site)', () => {
            expect(
                passesCrossOriginCheck(
                    request('DELETE', { 'sec-fetch-site': 'same-site' }),
                    PRODUCTION
                )
            ).toBe(false)
        })

        it.each(['PUT', 'PATCH'])('refuses a cross-site %s', method => {
            expect(
                passesCrossOriginCheck(
                    request(method, { 'sec-fetch-site': 'cross-site' }),
                    PRODUCTION
                )
            ).toBe(false)
        })
    })

    describe('without Sec-Fetch-Site, with Origin', () => {
        it('refuses a sibling subdomain', () => {
            expect(
                passesCrossOriginCheck(
                    request('POST', { origin: 'https://evil.hostettler.io' }),
                    PRODUCTION
                )
            ).toBe(false)
        })

        it("allows the app's own origin", () => {
            expect(
                passesCrossOriginCheck(
                    request('POST', { origin: 'https://go.hostettler.io' }),
                    PRODUCTION
                )
            ).toBe(true)
        })

        it('refuses Origin: null', () => {
            expect(
                passesCrossOriginCheck(
                    request('POST', { origin: 'null' }),
                    PRODUCTION
                )
            ).toBe(false)
        })

        it.each([
            'http://go.hostettler.io',
            'https://go.hostettler.io:8443',
            'https://go.hostettler.io.evil.example',
            'https://go.hostettler.io/',
        ])('refuses %s (not exactly the own origin)', origin => {
            expect(
                passesCrossOriginCheck(request('POST', { origin }), PRODUCTION)
            ).toBe(false)
        })

        it('refuses every origin when the own origin is not configured', () => {
            expect(
                passesCrossOriginCheck(
                    request('POST', { origin: 'https://go.hostettler.io' }),
                    { origin: undefined, development: false }
                )
            ).toBe(false)
        })

        it('refuses http://localhost outside development', () => {
            expect(
                passesCrossOriginCheck(
                    request('POST', { origin: 'http://localhost:3000' }),
                    PRODUCTION
                )
            ).toBe(false)
        })

        it.each(['http://localhost:3000', 'http://localhost:4123'])(
            'allows %s in development',
            origin => {
                expect(
                    passesCrossOriginCheck(
                        request('POST', { origin }),
                        DEVELOPMENT
                    )
                ).toBe(true)
            }
        )

        it.each([
            'https://localhost:3000',
            'http://localhost.evil.example:3000',
            'http://127.0.0.1:3000',
            'http://evil.example',
        ])('refuses %s in development', origin => {
            expect(
                passesCrossOriginCheck(request('POST', { origin }), DEVELOPMENT)
            ).toBe(false)
        })
    })

    it('allows a POST with neither header (not a browser)', () => {
        expect(passesCrossOriginCheck(request('POST'), PRODUCTION)).toBe(true)
    })

    it.each(['GET', 'HEAD', 'OPTIONS'])('allows a cross-site %s', method => {
        expect(
            passesCrossOriginCheck(
                request(method, {
                    'sec-fetch-site': 'cross-site',
                    origin: 'https://evil.example',
                }),
                PRODUCTION
            )
        ).toBe(true)
    })
})

describe('ownOrigin', () => {
    it('reads GO_WEB_ORIGIN', () => {
        expect(
            ownOrigin({
                GO_WEB_ORIGIN: 'https://go.hostettler.io',
                NODE_ENV: 'production',
            })
        ).toEqual({ origin: 'https://go.hostettler.io', development: false })
    })

    it('reduces GO_WEB_ORIGIN to an origin', () => {
        expect(
            ownOrigin({ GO_WEB_ORIGIN: 'https://go.hostettler.io/' }).origin
        ).toBe('https://go.hostettler.io')
    })

    it.each([undefined, '', 'go.hostettler.io', 'not a url'])(
        'has no own origin for GO_WEB_ORIGIN=%p',
        value => {
            expect(ownOrigin({ GO_WEB_ORIGIN: value }).origin).toBeUndefined()
        }
    )

    it('is development only under NODE_ENV=development', () => {
        expect(ownOrigin({ NODE_ENV: 'development' }).development).toBe(true)
        expect(ownOrigin({ NODE_ENV: 'test' }).development).toBe(false)
        expect(ownOrigin({}).development).toBe(false)
    })
})
