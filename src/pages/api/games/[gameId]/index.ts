import type { NextApiRequest, NextApiResponse } from 'next'
import * as webPush from 'web-push'
import { HttpMethod, Game, GoBoard, Player } from '../../../../lib/types'
import prisma from '../../../../lib/db'
import { getSessionUser } from '../../../../lib/session'
import {
    withTelemetry,
    logger,
    gamesDeletedCounter,
    pushNotificationsSentCounter,
    pushNotificationsFailedCounter,
} from '../../../../lib/telemetry'

webPush.setVapidDetails(
    `mailto:${process.env.WEB_PUSH_EMAIL}`,
    process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY ?? '',
    process.env.WEB_PUSH_PRIVATE_KEY ?? ''
)

type GameResponse =
    Game | { deleted: boolean } | { error: string; gameId?: number }

const GameApi = async (
    req: NextApiRequest,
    res: NextApiResponse<GameResponse>
) => {
    const {
        query: { gameId },
        method,
    } = req

    switch (method) {
        case HttpMethod.GET: {
            const gId = Number(gameId)
            if (!Number.isInteger(gId) || gId <= 0) {
                res.status(400).end(`${gameId} is not a valid gameId`)
                return
            }

            const existingGame = await prisma.game.findUnique({
                where: {
                    id: gId,
                },
                include: {
                    players: true,
                    currentPlayer: true,
                    author: true,
                },
            })

            if (existingGame) {
                const mappedPlayers = existingGame.players.map(
                    (player: Player) => {
                        return {
                            ...player,
                            playerColor: player.playerColor,
                        }
                    }
                )

                const resObject = {
                    ...existingGame,
                    players: mappedPlayers,
                    currentPlayer: existingGame.currentPlayer
                        ? {
                              ...existingGame.currentPlayer,
                              playerColor: existingGame.currentPlayerColor,
                          }
                        : null,
                } as Game

                if (resObject.board) {
                    resObject.board = JSON.parse(existingGame.board) as GoBoard
                }
                res.status(200).json(resObject)
            } else {
                res.status(404).end()
            }
            break
        }

        case HttpMethod.DELETE: {
            const sessionUserId = getSessionUser(req)
            if (!sessionUserId) {
                res.status(401).json({ error: 'Unauthorized' })
                return
            }

            const gId = Number(gameId)
            if (!Number.isInteger(gId) || gId <= 0) {
                res.status(400).end(`${gameId} is not a valid gameId`)
                return
            }

            const gameToDelete = await prisma.game.findUnique({
                where: { id: gId },
            })

            if (!gameToDelete) {
                logger.warn('Game not found for deletion', { gameId: gId })
                res.status(404).end(`Game ${gId} not found`)
                return
            }

            // Fail closed: games without an author cannot be deleted via the API.
            if (
                gameToDelete.authorId === null ||
                gameToDelete.authorId !== sessionUserId
            ) {
                logger.warn('Forbidden game deletion attempt', {
                    gameId: gId,
                    sessionUserId,
                    authorId: gameToDelete.authorId,
                })
                res.status(403).json({
                    error: 'Only the game creator can delete this game',
                    gameId: gId,
                })
                return
            }

            // Get global subscriptions before deleting
            const globalSubs = await prisma.subscription.findMany({
                where: { isGlobal: true },
            })

            try {
                await prisma.$transaction([
                    // Clear the compound currentPlayer FK first — with ON DELETE
                    // RESTRICT it blocks deleting the referenced UserGame rows
                    prisma.game.update({
                        where: { id: gId },
                        data: {
                            currentPlayerId: null,
                            currentPlayerColor: null,
                        },
                    }),
                    prisma.subscription.deleteMany({ where: { gameId: gId } }),
                    prisma.userGame.deleteMany({ where: { gameId: gId } }),
                    prisma.game.delete({ where: { id: gId } }),
                ])
            } catch (err) {
                logger.error('Game deletion failed', err, { gameId: gId })
                res.status(500).json({
                    error: 'Failed to delete game',
                    gameId: gId,
                })
                return
            }

            logger.info('Game deleted', { gameId: gId, sessionUserId })
            gamesDeletedCounter.add(1)

            // Broadcast GAME_DELETED to all global subscribers (fire and forget)
            globalSubs.forEach((sub: any) => {
                const subscription = JSON.parse(sub.subscription)
                webPush
                    .sendNotification(
                        subscription,
                        JSON.stringify({
                            type: 'GAME_DELETED',
                            title: 'Spiel gelöscht',
                            message: `Das Spiel "${gameToDelete.title}" wurde gelöscht`,
                            data: { gameId: gId },
                        })
                    )
                    .then(() => {
                        pushNotificationsSentCounter.add(1, {
                            type: 'game_deleted',
                        })
                    })
                    .catch((err: any) => {
                        pushNotificationsFailedCounter.add(1, {
                            type: 'game_deleted',
                        })
                        logger.error(
                            'Failed to send game deleted notification',
                            err,
                            { gameId: gId, type: 'game_deleted' }
                        )
                    })
            })

            res.status(200).json({ deleted: true })
            break
        }

        default:
            res.setHeader('Allow', [HttpMethod.GET, HttpMethod.DELETE])
            res.status(405).end(`Method ${method} Not Allowed`)
    }
}

export default withTelemetry(GameApi, { operationName: 'games.byId' })
