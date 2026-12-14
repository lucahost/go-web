/**
 * Next's proxy (middleware before Next 16; Node.js runtime) does two things:
 *  - the API: refuses state-changing requests from other origins (lib/cross-origin.ts), here for
 *    every route under /api, so none can forget it;
 *  - pages: the Content-Security-Policy, with a fresh nonce per request.
 *
 * Why a nonce: styled-components renders each page's CSS on the server into an inline <style>
 * (_document.tsx), and its content differs per page and render, so no fixed hash can allow it.
 * The nonce goes to the page through the request header x-nonce: _document.tsx puts it on that
 * <style>, on its own base <style> and on <meta property="csp-nonce">, where styled-components'
 * client reads it for the <style> it fills in the browser. Pages therefore render per request
 * (_app.tsx's getInitialProps): a prerendered page couldn't carry a fresh nonce.
 *
 * The same nonce is in script-src for the scripts Cloudflare injects into each page on its way to
 * the visitor (bot detection's /cdn-cgi/challenge-platform/): Cloudflare copies the header's
 * script-src nonce onto them. None of our scripts is inline, so nothing of ours uses it. The
 * pages are rendered per request and sent no-store (Next does that for them), so a stored page
 * never meets a newer policy's nonce.
 *
 * What the app loads besides: its own scripts and CSS (Next's chunks, FontAwesome's stylesheet),
 * the Go stone and board SVGs, click.mp3, the manifest, the API (/api, axios) and the service
 * worker /sw.js (push notifications; the push service itself is the browser's business, not a
 * fetch of the page). Host nginx keeps HSTS, X-Frame-Options, nosniff and Referrer-Policy.
 */
import { randomBytes } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { ownOrigin, passesCrossOriginCheck } from './lib/cross-origin'

export function contentSecurityPolicy(nonce: string): string {
    return [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}'`,
        `style-src 'self' 'nonce-${nonce}'`,
        "img-src 'self'",
        "connect-src 'self'",
        "worker-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ].join('; ')
}

function isApi(pathname: string): boolean {
    return pathname === '/api' || pathname.startsWith('/api/')
}

export function proxy(request: NextRequest) {
    if (isApi(request.nextUrl.pathname)) {
        if (!passesCrossOriginCheck(request, ownOrigin())) {
            return NextResponse.json(
                { error: 'Cross-origin request refused' },
                { status: 403 }
            )
        }
        return NextResponse.next()
    }

    // 128 random bits, base64 (the proxy runs on Node.js, Next 16's default).
    const nonce = randomBytes(16).toString('base64')
    const headers = new Headers(request.headers)
    headers.set('x-nonce', nonce)
    const response = NextResponse.next({ request: { headers } })
    response.headers.set(
        'Content-Security-Policy',
        contentSecurityPolicy(nonce)
    )
    return response
}

// Pages (not Next's static files, not the files of public/: they have a dot) and all of the API.
export const config = {
    matcher: ['/((?!api/|_next/|.*\\.).*)', '/api/:path*'],
}
