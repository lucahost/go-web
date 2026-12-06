import type { NextApiRequest, NextApiResponse } from 'next'
import { GameState, HttpMethod, PlayerColor } from '../../../../../lib/types'
import * as webPush from 'web-push'
import prisma from '../../../../../lib/db'
import { getSessionUser } from '../../../../../lib/session'
import { Game } from '@prisma/client'
import {
    withTelemetry,
    logger,
    gameJoinsCounter,
    pushNotificationsSentCounter,
    pushNotificationsFailedCounter,
} from '../../../../../lib/telemetry'

type JoinGameResponseData = Game | { error: string }

webPush.setVapidDetails(
    `mailto:${process.env.WEB_PUSH_EMAIL}`,
    process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY ?? '',
    process.env.WEB_PUSH_PRIVATE_KEY ?? ''
)

const JoinApi = async (
    req: NextApiRequest,
    res: NextApiResponse<JoinGameResponseData>
) => {
    const {
        query: { gameId },
        method,
    } = req

    switch (method) {
        case HttpMethod.POST: {
            const sessionUserId = getSessionUser(req)
            if (!sessionUserId) {
                res.status(401).json({ error: 'Unauthorized' })
                return
            }

            const { subscription } = (req.body ?? {}) as {
                subscription?: unknown
            }
            const gId = Number(gameId)
            if (!Number.isInteger(gId) || gId <= 0) {
                res.status(400).end(`invalid gameId ${gameId}`)
                return
            }

            const user = await prisma.user.findUnique({
                where: { id: sessionUserId },
            })
            if (!user) {
                res.status(401).json({ error: 'Unauthorized' })
                return
            }

            const existingGame = await prisma.game.findUnique({
                where: { id: gId },
                include: { players: true },
            })

            if (!existingGame) {
                res.status(404).end(`game with id ${gId} does not exist`)
                return
            }

            // If the signed-in user is already in the game, return it idempotently
            const alreadyInGame = existingGame.players.some(
                p => p.userId === sessionUserId
            )
            if (alreadyInGame) {
                res.status(200).json(existingGame)
                return
            }

            if (
                existingGame.players.length >= 2 ||
                existingGame.gameState !== GameState.INITIALIZED
            ) {
                res.status(403).json({ error: 'Game is already full' })
                return
            }

            await prisma.userGame.create({
                data: {
                    playerColor: PlayerColor.BLACK,
                    userId: sessionUserId,
                    gameId: existingGame.id,
                },
            })

            // Update board's currentPlayer to the joining BLACK player
            const board = JSON.parse(existingGame.board)
            board.currentPlayer = {
                userId: sessionUserId,
                gameId: gId,
                playerColor: PlayerColor.BLACK,
            }

            const updatedGame = await prisma.game.update({
                where: { id: existingGame.id },
                data: {
                    board: JSON.stringify(board),
                    gameState: GameState.RUNNING,
                    currentPlayerColor: PlayerColor.BLACK,
                    currentPlayerId: sessionUserId,
                },
            })

            gameJoinsCounter.add(1, { gameId: String(gId) })
            logger.info('Player joined game', {
                gameId: gId,
                userId: sessionUserId,
            })

            if (typeof subscription === 'string' && subscription !== '') {
                await prisma.subscription.create({
                    data: {
                        subscription,
                        userId: sessionUserId,
                        gameId: gId,
                    },
                })
            }

            const existingSubscriptions = await prisma.subscription.findMany({
                where: { gameId: gId },
            })

            // Send push notifications to game subscribers (fire and forget)
            existingSubscriptions.forEach((sub: any) => {
                const parsedSub = JSON.parse(sub.subscription)
                webPush
                    .sendNotification(
                        parsedSub,
                        JSON.stringify({
                            title: 'A Player joined your game!',
                            message: `${user.name} just joined your game, click this message to start it!`,
                        })
                    )
                    .then(() => {
                        pushNotificationsSentCounter.add(1, {
                            type: 'join',
                        })
                    })
                    .catch((err: any) => {
                        pushNotificationsFailedCounter.add(1, {
                            type: 'join',
                        })
                        logger.error('Failed to send push notification', err, {
                            gameId: gId,
                            type: 'join',
                        })
                    })
            })

            // Broadcast GAME_STARTED to all global subscribers (fire and forget)
            const globalSubscriptions = await prisma.subscription.findMany({
                where: { isGlobal: true },
            })

            globalSubscriptions.forEach((sub: any) => {
                const parsedSub = JSON.parse(sub.subscription)
                webPush
                    .sendNotification(
                        parsedSub,
                        JSON.stringify({
                            type: 'GAME_STARTED',
                            title: 'Spiel gestartet!',
                            message: `Das Spiel "${existingGame.title}" hat begonnen`,
                            data: { gameId: gId },
                        })
                    )
                    .then(() => {
                        pushNotificationsSentCounter.add(1, {
                            type: 'game_started',
                        })
                    })
                    .catch((err: any) => {
                        pushNotificationsFailedCounter.add(1, {
                            type: 'game_started',
                        })
                        logger.error(
                            'Failed to send game started notification',
                            err,
                            { gameId: gId, type: 'game_started' }
                        )
                    })
            })

            res.status(200).json(updatedGame)
            break
        }
        default:
            res.setHeader('Allow', [HttpMethod.POST])
            res.status(405).end(`Method ${method} Not Allowed`)
    }
}

export default withTelemetry(JoinApi, { operationName: 'games.join' })
