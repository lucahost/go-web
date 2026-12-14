/**
 * Refuses state-changing requests from other origins: the rule of Go 1.25's
 * http.CrossOriginProtection. src/proxy.ts applies it to every API route, so a new route needs no
 * check of its own.
 *
 * Why: the session cookie is SameSite=Lax (session.ts), and SameSite counts every
 * *.hostettler.io origin as the same site. A form POST from a sibling app (after an XSS there,
 * say) carries the cookie; Lax keeps out only other sites.
 *
 * The rule, for every method but GET, HEAD and OPTIONS:
 *  1. Sec-Fetch-Site present: only same-origin, or none (a request the user started), passes.
 *     same-site is exactly the sibling-subdomain case.
 *  2. No Sec-Fetch-Site (older browsers: Safari before 16.4), but Origin: only the app's own
 *     origin passes, exactly (scheme, host and port); `null` doesn't.
 *  3. Neither header: passes. That is no browser (a browser sends at least one of them on a
 *     cross-origin POST): curl, the Postman collection.
 * Pages call the API same-origin (axios, relative URLs), so they send Sec-Fetch-Site: same-origin.
 *
 * The app's own origin is GO_WEB_ORIGIN (vps.yaml), not the request's Host: behind host nginx the
 * pod sees plain http, so the scheme would have to come from X-Forwarded-Proto, and
 * X-Forwarded-Host is whatever the client sent (nginx passes it on). Under `next dev` any
 * http://localhost:<port> is the app's own as well.
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const DEV_ORIGIN_RE = /^http:\/\/localhost(:\d{1,5})?$/

export type OwnOrigin = {
    /** The app's public origin, e.g. https://go.hostettler.io; undefined if not configured. */
    origin: string | undefined
    /** next dev: http://localhost:<port> counts as the app's own origin too. */
    development: boolean
}

type RequestLike = {
    method: string
    headers: { get(name: string): string | null }
}

/** True: let the request through. False: refuse it (403). */
export function passesCrossOriginCheck(
    request: RequestLike,
    own: OwnOrigin
): boolean {
    if (SAFE_METHODS.has(request.method)) {
        return true
    }
    const site = request.headers.get('sec-fetch-site')
    if (site) {
        return site === 'same-origin' || site === 'none'
    }
    const origin = request.headers.get('origin')
    if (!origin) {
        return true
    }
    if (origin === own.origin) {
        return true
    }
    return own.development && DEV_ORIGIN_RE.test(origin)
}

export function ownOrigin(
    env: Record<string, string | undefined> = process.env
): OwnOrigin {
    return {
        origin: parseOrigin(env.GO_WEB_ORIGIN),
        development: env.NODE_ENV === 'development',
    }
}

function parseOrigin(value: string | undefined): string | undefined {
    if (!value) {
        return undefined
    }
    try {
        const { origin } = new URL(value)
        // A URL with an opaque origin (mailto:, file:, go.hostettler.io:443) gives "null".
        return origin === 'null' ? undefined : origin
    } catch {
        return undefined
    }
}
