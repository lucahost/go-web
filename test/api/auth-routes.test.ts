/**
 * @jest-environment node
 */
import type { NextApiRequest, NextApiResponse } from 'next'
import { GameState, PlayerColor } from '../../src/lib/types'
import { start } from '../../src/lib/game'
import {
    SESSION_COOKIE_NAME,
    createSessionToken,
} from '../../src/lib/session'

jest.mock('../../src/lib/db', () => ({
    __esModule: true,
    default: {
        user: {
            findUnique: jest.fn(),
            create: jest.fn(),
        },
        game: {
            findMany: jest.fn(),
            findUnique: jest.fn(),
            create: jest.fn(),
            update: jest.fn(),
            delete: jest.fn(),
        },
        userGame: {
            create: jest.fn(),
            deleteMany: jest.fn(),
        },
        subscription: {
            findMany: jest.fn(),
            findFirst: jest.fn(),
            create: jest.fn(),
            update: jest.fn(),
            deleteMany: jest.fn(),
        },
        $transaction: jest.fn(),
    },
}))

jest.mock('web-push', () => ({
    setVapidDetails: jest.fn(),
    sendNotification: jest.fn().mockResolvedValue(undefined),
}))

import prisma from '../../src/lib/db'
import usersHandler from '../../src/pages/api/users/index'
import userByIdHandler from '../../src/pages/api/users/[userId]'
import gamesHandler from '../../src/pages/api/games/index'
import gameByIdHandler from '../../src/pages/api/games/[gameId]/index'
import joinHandler from '../../src/pages/api/games/[gameId]/join/index'
import movesHandler from '../../src/pages/api/games/[gameId]/moves/index'
import passHandler from '../../src/pages/api/games/[gameId]/pass/index'
import subscriptionsHandler from '../../src/pages/api/subscriptions/index'

const mockPrisma = prisma as unknown as {
    user: {
        findUnique: jest.Mock
        create: jest.Mock
    }
    game: {
        findMany: jest.Mock
        findUnique: jest.Mock
        create: jest.Mock
        update: jest.Mock
        delete: jest.Mock
    }
    userGame: {
        create: jest.Mock
        deleteMany: jest.Mock
    }
    subscription: {
        findMany: jest.Mock
        findFirst: jest.Mock
        create: jest.Mock
        update: jest.Mock
        deleteMany: jest.Mock
    }
    $transaction: jest.Mock
}

const TEST_SECRET = 'api-route-test-secret-0123456789abcdef'

type MockRes = {
    statusCode: number
    headers: Record<string, string | string[]>
    body: unknown
    writableEnded: boolean
    res: NextApiResponse
}

function createMockRes(): MockRes {
    const state: MockRes = {
        statusCode: 200,
        headers: {},
        body: undefined,
        writableEnded: false,
        res: {} as NextApiResponse,
    }

    const res: Record<string, unknown> = {
        get statusCode() {
            return state.statusCode
        },
        set statusCode(code: number) {
            state.statusCode = code
        },
        get writableEnded() {
            return state.writableEnded
        },
        status(code: number) {
            state.statusCode = code
            return res
        },
        json(data: unknown) {
            state.body = data
            state.writableEnded = true
            return res
        },
        end(data?: unknown) {
            if (data !== undefined) state.body = data
            state.writableEnded = true
            return res
        },
        getHeader(name: string) {
            return state.headers[name.toLowerCase()]
        },
        setHeader(name: string, value: string | string[]) {
            state.headers[name.toLowerCase()] = value
            return res
        },
    }

    state.res = res as unknown as NextApiResponse
    return state
}

function createMockReq(opts: {
    method: string
    url?: string
    query?: Record<string, string>
    body?: unknown
    sessionUserId?: number
    rawCookie?: string
}): NextApiRequest {
    const cookies: Record<string, string> = {}
    if (opts.rawCookie !== undefined) {
        cookies[SESSION_COOKIE_NAME] = opts.rawCookie
    } else if (opts.sessionUserId !== undefined) {
        cookies[SESSION_COOKIE_NAME] = createSessionToken(opts.sessionUserId)
    }

    return {
        method: opts.method,
        url: opts.url ?? '/api/test',
        query: opts.query ?? {},
        body: opts.body,
        cookies,
        headers: {},
    } as unknown as NextApiRequest
}

function makeRunningGame(opts?: {
    id?: number
    authorId?: number | null
    currentUserId?: number
    currentColor?: PlayerColor
}) {
    const id = opts?.id ?? 10
    const authorId = opts && 'authorId' in opts ? opts.authorId : 1
    const currentUserId = opts?.currentUserId ?? 2
    const currentColor = opts?.currentColor ?? PlayerColor.BLACK
    const board = start()
    board.status = GameState.RUNNING
    board.currentPlayer = {
        userId: currentUserId,
        gameId: id,
        playerColor: currentColor,
    }
    return {
        id,
        title: 'Test Match',
        createdAt: new Date(),
        updatedAt: new Date(),
        gameState: GameState.RUNNING,
        board: JSON.stringify(board),
        authorId,
        author: authorId ? { id: authorId, name: 'alice' } : null,
        currentPlayerId: currentUserId,
        currentPlayerColor: currentColor,
        currentPlayer: {
            userId: currentUserId,
            gameId: id,
            playerColor: currentColor,
        },
        players: [
            { userId: 1, gameId: id, playerColor: PlayerColor.WHITE },
            { userId: 2, gameId: id, playerColor: PlayerColor.BLACK },
        ],
    }
}

describe('API route authentication & authorization', () => {
    const origSecret = process.env.SESSION_SECRET

    beforeEach(() => {
        jest.clearAllMocks()
        process.env.SESSION_SECRET = TEST_SECRET
        mockPrisma.subscription.findMany.mockResolvedValue([])
        mockPrisma.$transaction.mockResolvedValue([])
    })

    afterAll(() => {
        if (origSecret === undefined) {
            delete process.env.SESSION_SECRET
        } else {
            process.env.SESSION_SECRET = origSecret
        }
    })

    describe('/api/users', () => {
        it('creates a new user and sets __Host-go_session cookie (201)', async () => {
            mockPrisma.user.findUnique.mockResolvedValue(null)
            mockPrisma.user.create.mockResolvedValue({ id: 5, name: 'alice' })

            const m = createMockRes()
            await usersHandler(
                createMockReq({ method: 'POST', body: { name: 'alice' } }),
                m.res
            )

            expect(m.statusCode).toBe(201)
            expect(m.body).toEqual({ id: 5, name: 'alice' })
            expect(String(m.headers['set-cookie'])).toMatch(
                /^__Host-go_session=5\.[0-9a-f]{64};/
            )
        })

        it('rejects claiming an existing name without a cookie (409)', async () => {
            mockPrisma.user.findUnique.mockResolvedValue({
                id: 5,
                name: 'alice',
            })

            const m = createMockRes()
            await usersHandler(
                createMockReq({ method: 'POST', body: { name: 'alice' } }),
                m.res
            )

            expect(m.statusCode).toBe(409)
            expect(m.headers['set-cookie']).toBeUndefined()
        })

        it('rejects claiming an existing name when signed in as a different user (409)', async () => {
            mockPrisma.user.findUnique.mockResolvedValue({
                id: 5,
                name: 'alice',
            })

            const m = createMockRes()
            await usersHandler(
                createMockReq({
                    method: 'POST',
                    body: { name: 'alice' },
                    sessionUserId: 9,
                }),
                m.res
            )

            expect(m.statusCode).toBe(409)
            expect(m.headers['set-cookie']).toBeUndefined()
        })

        it('returns existing user (200) when cookie already belongs to that user', async () => {
            mockPrisma.user.findUnique.mockResolvedValue({
                id: 5,
                name: 'alice',
            })

            const m = createMockRes()
            await usersHandler(
                createMockReq({
                    method: 'POST',
                    body: { name: 'alice' },
                    sessionUserId: 5,
                }),
                m.res
            )

            expect(m.statusCode).toBe(200)
            expect(m.body).toEqual({ id: 5, name: 'alice' })
        })

        it('rejects GET /api/users to prevent listing all user names (405)', async () => {
            const m = createMockRes()
            await usersHandler(createMockReq({ method: 'GET' }), m.res)

            expect(m.statusCode).toBe(405)
            expect(m.headers['allow']).toEqual(['POST'])
        })
    })

    describe('/api/users/[userId]', () => {
        it('returns 401 without a valid session cookie', async () => {
            const m = createMockRes()
            await userByIdHandler(
                createMockReq({ method: 'GET', query: { userId: '5' } }),
                m.res
            )
            expect(m.statusCode).toBe(401)
        })

        it('returns 403 when requesting another user', async () => {
            const m = createMockRes()
            await userByIdHandler(
                createMockReq({
                    method: 'GET',
                    query: { userId: '5' },
                    sessionUserId: 9,
                }),
                m.res
            )
            expect(m.statusCode).toBe(403)
        })

        it('returns 200 for the signed-in user', async () => {
            mockPrisma.user.findUnique.mockResolvedValue({
                id: 5,
                name: 'alice',
            })
            const m = createMockRes()
            await userByIdHandler(
                createMockReq({
                    method: 'GET',
                    query: { userId: '5' },
                    sessionUserId: 5,
                }),
                m.res
            )
            expect(m.statusCode).toBe(200)
            expect(m.body).toEqual({ id: 5, name: 'alice' })
        })

        it('rejects non-GET methods (405)', async () => {
            const m = createMockRes()
            await userByIdHandler(
                createMockReq({
                    method: 'POST',
                    query: { userId: '5' },
                    sessionUserId: 5,
                }),
                m.res
            )
            expect(m.statusCode).toBe(405)
            expect(m.headers['allow']).toEqual(['GET'])
        })
    })

    describe('/api/games', () => {
        it('allows public GET listing without a cookie (200)', async () => {
            mockPrisma.game.findMany.mockResolvedValue([{ id: 1, title: 'G1' }])
            const m = createMockRes()
            await gamesHandler(createMockReq({ method: 'GET' }), m.res)
            expect(m.statusCode).toBe(200)
            expect(m.body).toEqual([{ id: 1, title: 'G1' }])
        })

        it('rejects POST without a valid cookie even if body.userId is supplied (401)', async () => {
            const m = createMockRes()
            await gamesHandler(
                createMockReq({
                    method: 'POST',
                    body: { title: 'Spoofed', userId: 1 },
                }),
                m.res
            )
            expect(m.statusCode).toBe(401)
            expect(mockPrisma.game.create).not.toHaveBeenCalled()
        })

        it('rejects POST with a tampered cookie (401)', async () => {
            const m = createMockRes()
            await gamesHandler(
                createMockReq({
                    method: 'POST',
                    body: { title: 'Tampered' },
                    rawCookie: '1.0000000000000000000000000000000000000000000000000000000000000000',
                }),
                m.res
            )
            expect(m.statusCode).toBe(401)
        })

        it('creates a game as the cookie user and ignores body.userId (200)', async () => {
            mockPrisma.user.findUnique.mockResolvedValue({ id: 7, name: 'bob' })
            mockPrisma.game.create.mockResolvedValue({
                id: 42,
                title: 'My Game',
                authorId: 7,
            })

            const m = createMockRes()
            await gamesHandler(
                createMockReq({
                    method: 'POST',
                    body: { title: 'My Game', userId: 999 },
                    sessionUserId: 7,
                }),
                m.res
            )

            expect(m.statusCode).toBe(200)
            expect(mockPrisma.user.findUnique).toHaveBeenCalledWith({
                where: { id: 7 },
            })
            expect(mockPrisma.game.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({
                        author: { connect: { id: 7 } },
                    }),
                })
            )
        })

        it('rejects unsupported methods (405)', async () => {
            const m = createMockRes()
            await gamesHandler(createMockReq({ method: 'DELETE' }), m.res)
            expect(m.statusCode).toBe(405)
        })
    })

    describe('/api/games/[gameId]', () => {
        it('allows public GET game read without a cookie (200)', async () => {
            const game = makeRunningGame({ id: 10, authorId: 1 })
            mockPrisma.game.findUnique.mockResolvedValue(game)

            const m = createMockRes()
            await gameByIdHandler(
                createMockReq({ method: 'GET', query: { gameId: '10' } }),
                m.res
            )
            expect(m.statusCode).toBe(200)
        })

        it('returns 401 on DELETE without a cookie', async () => {
            const m = createMockRes()
            await gameByIdHandler(
                createMockReq({ method: 'DELETE', query: { gameId: '10' } }),
                m.res
            )
            expect(m.statusCode).toBe(401)
            expect(mockPrisma.$transaction).not.toHaveBeenCalled()
        })

        it('returns 403 on DELETE when caller is not the creator', async () => {
            mockPrisma.game.findUnique.mockResolvedValue(
                makeRunningGame({ id: 10, authorId: 1 })
            )

            const m = createMockRes()
            await gameByIdHandler(
                createMockReq({
                    method: 'DELETE',
                    query: { gameId: '10' },
                    sessionUserId: 2,
                }),
                m.res
            )
            expect(m.statusCode).toBe(403)
            expect(mockPrisma.$transaction).not.toHaveBeenCalled()
        })

        it('returns 403 on DELETE for legacy games without an author', async () => {
            mockPrisma.game.findUnique.mockResolvedValue(
                makeRunningGame({ id: 10, authorId: null })
            )

            const m = createMockRes()
            await gameByIdHandler(
                createMockReq({
                    method: 'DELETE',
                    query: { gameId: '10' },
                    sessionUserId: 1,
                }),
                m.res
            )
            expect(m.statusCode).toBe(403)
            expect(mockPrisma.$transaction).not.toHaveBeenCalled()
        })

        it('deletes the game when caller is the creator (200)', async () => {
            mockPrisma.game.findUnique.mockResolvedValue(
                makeRunningGame({ id: 10, authorId: 1 })
            )

            const m = createMockRes()
            await gameByIdHandler(
                createMockReq({
                    method: 'DELETE',
                    query: { gameId: '10' },
                    sessionUserId: 1,
                }),
                m.res
            )
            expect(m.statusCode).toBe(200)
            expect(m.body).toEqual({ deleted: true })
            expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1)
        })

        it('rejects unsupported methods (405)', async () => {
            const m = createMockRes()
            await gameByIdHandler(
                createMockReq({ method: 'POST', query: { gameId: '10' } }),
                m.res
            )
            expect(m.statusCode).toBe(405)
            expect(m.headers['allow']).toEqual(['GET', 'DELETE'])
        })
    })

    describe('/api/games/[gameId]/join', () => {
        it('returns 401 without a cookie even if body.userId is sent', async () => {
            const m = createMockRes()
            await joinHandler(
                createMockReq({
                    method: 'POST',
                    query: { gameId: '10' },
                    body: { userId: 2 },
                }),
                m.res
            )
            expect(m.statusCode).toBe(401)
        })

        it('joins as the cookie user and ignores body.userId (200)', async () => {
            const board = start()
            mockPrisma.user.findUnique.mockResolvedValue({ id: 2, name: 'bob' })
            mockPrisma.game.findUnique.mockResolvedValue({
                id: 10,
                title: 'Open Game',
                gameState: GameState.INITIALIZED,
                board: JSON.stringify(board),
                players: [
                    { userId: 1, gameId: 10, playerColor: PlayerColor.WHITE },
                ],
            })
            mockPrisma.userGame.create.mockResolvedValue({})
            mockPrisma.game.update.mockResolvedValue({
                id: 10,
                gameState: GameState.RUNNING,
                currentPlayerId: 2,
            })

            const m = createMockRes()
            await joinHandler(
                createMockReq({
                    method: 'POST',
                    query: { gameId: '10' },
                    body: { userId: 999 },
                    sessionUserId: 2,
                }),
                m.res
            )

            expect(m.statusCode).toBe(200)
            expect(mockPrisma.userGame.create).toHaveBeenCalledWith({
                data: {
                    playerColor: PlayerColor.BLACK,
                    userId: 2,
                    gameId: 10,
                },
            })
        })

        it('rejects a third user trying to join an already full game (403)', async () => {
            mockPrisma.user.findUnique.mockResolvedValue({
                id: 3,
                name: 'mallory',
            })
            mockPrisma.game.findUnique.mockResolvedValue(
                makeRunningGame({ id: 10 })
            )

            const m = createMockRes()
            await joinHandler(
                createMockReq({
                    method: 'POST',
                    query: { gameId: '10' },
                    sessionUserId: 3,
                }),
                m.res
            )

            expect(m.statusCode).toBe(403)
            expect(mockPrisma.userGame.create).not.toHaveBeenCalled()
        })

        it('rejects non-POST methods (405)', async () => {
            const m = createMockRes()
            await joinHandler(
                createMockReq({ method: 'GET', query: { gameId: '10' } }),
                m.res
            )
            expect(m.statusCode).toBe(405)
            expect(m.headers['allow']).toEqual(['POST'])
        })
    })

    describe('/api/games/[gameId]/moves', () => {
        const validField = { vertex: [1, 1], color: PlayerColor.BLACK }

        it('returns 401 without a cookie', async () => {
            const m = createMockRes()
            await movesHandler(
                createMockReq({
                    method: 'POST',
                    query: { gameId: '10' },
                    body: { field: validField, userId: 2 },
                }),
                m.res
            )
            expect(m.statusCode).toBe(401)
        })

        it('returns 403 when cookie user is not the current player (ignores body.userId)', async () => {
            mockPrisma.game.findUnique.mockResolvedValue(
                makeRunningGame({
                    id: 10,
                    currentUserId: 2,
                    currentColor: PlayerColor.BLACK,
                })
            )

            const m = createMockRes()
            await movesHandler(
                createMockReq({
                    method: 'POST',
                    query: { gameId: '10' },
                    body: { field: validField, userId: 2 },
                    sessionUserId: 1,
                }),
                m.res
            )

            expect(m.statusCode).toBe(403)
            expect(mockPrisma.game.update).not.toHaveBeenCalled()
        })

        it('allows the current player to place a stone (200)', async () => {
            mockPrisma.game.findUnique.mockResolvedValue(
                makeRunningGame({
                    id: 10,
                    currentUserId: 2,
                    currentColor: PlayerColor.BLACK,
                })
            )
            mockPrisma.game.update.mockResolvedValue({})

            const m = createMockRes()
            await movesHandler(
                createMockReq({
                    method: 'POST',
                    query: { gameId: '10' },
                    body: { field: validField },
                    sessionUserId: 2,
                }),
                m.res
            )

            expect(m.statusCode).toBe(200)
            expect(mockPrisma.game.update).toHaveBeenCalledTimes(1)
        })

        it('rejects non-POST methods (405)', async () => {
            const m = createMockRes()
            await movesHandler(
                createMockReq({ method: 'GET', query: { gameId: '10' } }),
                m.res
            )
            expect(m.statusCode).toBe(405)
            expect(m.headers['allow']).toEqual(['POST'])
        })
    })

    describe('/api/games/[gameId]/pass', () => {
        it('returns 401 without a cookie', async () => {
            const m = createMockRes()
            await passHandler(
                createMockReq({
                    method: 'POST',
                    query: { gameId: '10' },
                    body: { userId: 2 },
                }),
                m.res
            )
            expect(m.statusCode).toBe(401)
        })

        it('returns 403 when cookie user is not the current player (ignores body.userId)', async () => {
            mockPrisma.game.findUnique.mockResolvedValue(
                makeRunningGame({
                    id: 10,
                    currentUserId: 2,
                    currentColor: PlayerColor.BLACK,
                })
            )

            const m = createMockRes()
            await passHandler(
                createMockReq({
                    method: 'POST',
                    query: { gameId: '10' },
                    body: { userId: 2 },
                    sessionUserId: 1,
                }),
                m.res
            )

            expect(m.statusCode).toBe(403)
            expect(mockPrisma.game.update).not.toHaveBeenCalled()
        })

        it('allows the current player to pass (200)', async () => {
            mockPrisma.game.findUnique.mockResolvedValue(
                makeRunningGame({
                    id: 10,
                    currentUserId: 2,
                    currentColor: PlayerColor.BLACK,
                })
            )
            mockPrisma.game.update.mockResolvedValue({})

            const m = createMockRes()
            await passHandler(
                createMockReq({
                    method: 'POST',
                    query: { gameId: '10' },
                    sessionUserId: 2,
                }),
                m.res
            )

            expect(m.statusCode).toBe(200)
            expect(mockPrisma.game.update).toHaveBeenCalledTimes(1)
        })

        it('rejects non-POST methods (405)', async () => {
            const m = createMockRes()
            await passHandler(
                createMockReq({ method: 'GET', query: { gameId: '10' } }),
                m.res
            )
            expect(m.statusCode).toBe(405)
            expect(m.headers['allow']).toEqual(['POST'])
        })
    })

    describe('/api/subscriptions', () => {
        it('returns 401 without a cookie', async () => {
            const m = createMockRes()
            await subscriptionsHandler(
                createMockReq({
                    method: 'POST',
                    body: { userId: 5, subscription: '{"endpoint":"x"}' },
                }),
                m.res
            )
            expect(m.statusCode).toBe(401)
        })

        it('saves subscription for the cookie user and ignores body.userId (201)', async () => {
            mockPrisma.user.findUnique.mockResolvedValue({
                id: 5,
                name: 'alice',
            })
            mockPrisma.subscription.create.mockResolvedValue({
                id: 1,
                userId: 5,
                subscription: '{"endpoint":"x"}',
                isGlobal: false,
            })

            const m = createMockRes()
            await subscriptionsHandler(
                createMockReq({
                    method: 'POST',
                    body: { userId: 999, subscription: '{"endpoint":"x"}' },
                    sessionUserId: 5,
                }),
                m.res
            )

            expect(m.statusCode).toBe(201)
            expect(mockPrisma.subscription.create).toHaveBeenCalledWith({
                data: {
                    subscription: '{"endpoint":"x"}',
                    userId: 5,
                    isGlobal: false,
                },
            })
        })

        it('rejects non-POST methods (405)', async () => {
            const m = createMockRes()
            await subscriptionsHandler(createMockReq({ method: 'GET' }), m.res)
            expect(m.statusCode).toBe(405)
            expect(m.headers['allow']).toEqual(['POST'])
        })
    })
})
