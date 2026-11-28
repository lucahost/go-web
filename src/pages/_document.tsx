import Document, {
    DocumentContext,
    DocumentInitialProps,
    Head,
    Html,
    Main,
    NextScript,
} from 'next/document'
import { cloneElement } from 'react'
import { ServerStyleSheet } from 'styled-components'

const APP_NAME = 'go-web'
const APP_DESCRIPTION = 'play go using our nextjs app'

// The CSP nonce of this request (src/proxy.ts sends it as x-nonce).
type Props = DocumentInitialProps & { nonce?: string }

export default class DocumentClass extends Document<Props> {
    static async getInitialProps(ctx: DocumentContext): Promise<Props> {
        const header = ctx.req?.headers['x-nonce']
        const nonce = typeof header === 'string' ? header : undefined
        const sheet = new ServerStyleSheet()
        const originalRenderPage = ctx.renderPage

        try {
            ctx.renderPage = () =>
                originalRenderPage({
                    enhanceApp: App => props =>
                        sheet.collectStyles(<App {...props} />),
                })

            const initialProps = await Document.getInitialProps(ctx)
            return {
                ...initialProps,
                nonce,
                styles: (
                    <>
                        {initialProps.styles}
                        {/* The page's CSS as styled-components rendered it: allowed by the nonce. */}
                        {sheet
                            .getStyleElement()
                            .map(el => cloneElement(el, { nonce }))}
                    </>
                ),
            }
        } finally {
            sheet.seal()
        }
    }

    render() {
        const { nonce } = this.props
        return (
            <Html dir="ltr" lang="en">
                <Head nonce={nonce}>
                    {/* styled-components' client reads the nonce here for the <style> it fills. */}
                    <meta nonce={nonce} property="csp-nonce" />
                    <meta content={APP_NAME} name="application-name" />
                    <meta content="yes" name="apple-mobile-web-app-capable" />
                    <meta
                        content="default"
                        name="apple-mobile-web-app-status-bar-style"
                    />
                    <meta
                        content={APP_NAME}
                        name="apple-mobile-web-app-title"
                    />
                    <meta content={APP_DESCRIPTION} name="description" />
                    <meta content="telephone=no" name="format-detection" />
                    <meta content="yes" name="mobile-web-app-capable" />
                    <meta content="#FFFFFF" name="theme-color" />

                    <link
                        href="/icons/apple-touch-icon.png"
                        rel="apple-touch-icon"
                        sizes="180x180"
                    />
                    <link href="/manifest.json" rel="manifest" />
                    <link href="/favicon.svg" rel="icon" type="image/svg+xml" />
                    <link href="/favicon.ico" rel="shortcut icon" />
                    <style nonce={nonce}>{`
            html, body, #__next {
              height: 100%;
            }
            #__next {
              margin: 0 auto;
            }
            h1 {
              text-align: center;
            }
            `}</style>
                </Head>
                <body>
                    <Main />
                    <NextScript />
                </body>
            </Html>
        )
    }
}
