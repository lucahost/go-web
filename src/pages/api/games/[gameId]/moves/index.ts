import type { NextApiRequest, NextApiResponse } from 'next'
import prisma from '../../../../../lib/db'
import * as webPush from 'web-push'
import { Field, GoBoard, HttpMethod } from '../../../../../lib/types'
import { move } from '../../../../../lib/game'
import { getSessionUser } from '../../../../../lib/session'
import {
    withTelemetry,
    logger,
    movesMadeCounter,
    pushNotificationsSentCounter,
    pushNotificationsFailedCounter,
} from '../../../../../lib/telemetry'

const MoveApi = async (req: NextApiRequest, res: NextApiResponse) => {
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

            const gId = Number(gameId)
            if (!Number.isInteger(gId) || gId <= 0) {
                res.status(400).end(`Invalid gameId: ${gameId}`)
                return
            }

            const { field } = (req.body ?? {}) as { field?: Field }
            if (!field) {
                res.status(400).json({
                    error: 'Invalid move',
                    message: 'field is required',
                    gameId: gId,
                })
                return
            }

            const game = await prisma.game.findUnique({
                where: { id: gId },
                include: {
                    currentPlayer: true,
                    players: true,
                    author: true,
                },
            })

            if (!game) {
                res.status(404).end(`Game ${gId} not found`)
                return
            }

            let goBoard = JSON.parse(game.board) as GoBoard

            if (
                !game.currentPlayer ||
                game.currentPlayer.userId !== sessionUserId ||
                !goBoard.currentPlayer ||
                goBoard.currentPlayer.userId !== sessionUserId
            ) {
                res.status(403).json({
                    error: 'Not your turn',
                    message: 'It is not your turn',
                    gameId: gId,
                })
                return
            }

            try {
                goBoard = move(game, field)
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err)
                logger.error('Move failed', {
                    gameId: gId,
                    userId: sessionUserId,
                    field,
                    error: message,
                })
                res.status(400).json({
                    error: 'Invalid move',
                    message,
                    gameId: gId,
                    field,
                })
                return
            }

            if (
                goBoard.currentPlayer &&
                game.currentPlayer.userId !== goBoard.currentPlayer.userId
            ) {
                await prisma.game.update({
                    where: { id: game.id },
                    data: {
                        board: JSON.stringify(goBoard),
                        currentPlayerColor: goBoard.currentPlayer.playerColor,
                        currentPlayerId: goBoard.currentPlayer.userId,
                    },
                })

                movesMadeCounter.add(1, {
                    gameId: String(gId),
                    playerColor: goBoard.currentPlayer.playerColor ?? 'unknown',
                })

                const existingSubscriptions =
                    await prisma.subscription.findMany({
                        where: { gameId: gId },
                    })

                // Send push notifications (fire and forget)
                existingSubscriptions.forEach(sub => {
                    const subscription = JSON.parse(sub.subscription)
                    webPush
                        .sendNotification(
                            subscription,
                            JSON.stringify({
                                title: 'A move in your game was made!',
                                message: `${sessionUserId} just set a stone!`,
                            })
                        )
                        .then(() => {
                            pushNotificationsSentCounter.add(1, {
                                type: 'move',
                            })
                        })
                        .catch(err => {
                            pushNotificationsFailedCounter.add(1, {
                                type: 'move',
                            })
                            logger.error(
                                'Failed to send push notification',
                                err,
                                { gameId: gId, type: 'move' }
                            )
                        })
                })

                res.status(200).json(goBoard)
                return
            } else {
                res.status(400).json({
                    error: 'Invalid move',
                    message: 'Could not advance turn after move',
                    gameId: gId,
                })
                return
            }
        }
        default:
            res.setHeader('Allow', [HttpMethod.POST])
            res.status(405).end(`Method ${method} Not Allowed`)
    }
}

export default withTelemetry(MoveApi, { operationName: 'games.move' })
