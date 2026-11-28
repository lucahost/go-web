import { NextPageContext } from 'next'
import styled from 'styled-components'

// The 404 and error page. Next's built-in one styles itself with an inline <style> and style=""
// attributes, which the Content-Security-Policy (src/proxy.ts) blocks; this one is styled with
// styled-components, whose <style> carries the request's nonce. Same text as Next's.
const Wrapper = styled.main`
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: ${({ theme }) => theme.spacing.lg};
    padding: ${({ theme }) => theme.spacing.md};
    text-align: center;
`

const Code = styled.h1`
    margin: 0;
    padding-right: ${({ theme }) => theme.spacing.lg};
    border-right: 1px solid ${({ theme }) => theme.colors.textMuted};
    font-size: 24px;
    font-weight: 500;
`

const Message = styled.p`
    margin: 0;
    font-size: 14px;
`

const MESSAGES: Record<number, string> = {
    404: 'This page could not be found.',
    500: 'Internal Server Error.',
}

type Props = { statusCode: number }

const ErrorPage = ({ statusCode }: Props) => (
    <Wrapper>
        <Code>{statusCode}</Code>
        <Message>
            {MESSAGES[statusCode] ?? 'An unexpected error has occurred.'}
        </Message>
    </Wrapper>
)

ErrorPage.getInitialProps = ({ res, err }: NextPageContext): Props => ({
    statusCode: res?.statusCode ?? err?.statusCode ?? 404,
})

export default ErrorPage
