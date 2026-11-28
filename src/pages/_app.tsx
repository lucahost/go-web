import NextApp, { AppContext, AppProps } from 'next/app'
import React, { useEffect } from 'react'
import Head from 'next/head'
import { ThemeProvider } from 'styled-components'
import { GlobalStyle, theme } from '../lib/theme'
import styled from 'styled-components'
import { config } from '@fortawesome/fontawesome-svg-core'
import '@fortawesome/fontawesome-svg-core/styles.css'

// FontAwesome's CSS comes from the stylesheet imported above, not from the <style> FontAwesome
// would insert at runtime: the Content-Security-Policy (src/proxy.ts) allows no inline style
// without the request's nonce.
config.autoAddCss = false

const Layout = styled.div`
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 100dvh;
`

const App = ({ Component, pageProps }: AppProps) => {
    // Migrate from old 'game' key to new 'gameId' key (backward compatibility)
    useEffect(() => {
        if (typeof window !== 'undefined') {
            const oldGame = window.localStorage.getItem('game')
            if (oldGame) {
                try {
                    const parsed = JSON.parse(oldGame)
                    if (parsed?.id) {
                        window.localStorage.setItem(
                            'gameId',
                            JSON.stringify(parsed.id)
                        )
                    }
                    // Clean up old key
                    window.localStorage.removeItem('game')
                } catch {
                    // Invalid data, just remove old key
                    window.localStorage.removeItem('game')
                }
            }
        }
    }, [])

    return (
        <ThemeProvider theme={theme}>
            <Layout>
                <Head>
                    <title>Go</title>
                    <meta
                        content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no"
                        name="viewport"
                    />
                    <link href="/favicon.svg" rel="icon" type="image/svg+xml" />
                    <link href="/favicon.ico" rel="alternate icon" />
                </Head>
                <GlobalStyle />
                <Component {...pageProps} />
            </Layout>
        </ThemeProvider>
    )
}

// Every page renders per request, so its inline <style> can carry that request's CSP nonce
// (src/proxy.ts, _document.tsx). A getInitialProps here turns off Next's static prerendering for
// all pages, the 404 and error pages included.
App.getInitialProps = async (appContext: AppContext) =>
    NextApp.getInitialProps(appContext)

export default App
