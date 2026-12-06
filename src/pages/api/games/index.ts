import { Game } from '@prisma/client'
import type { NextApiRequest, NextApiResponse } from 'next'
import * as webPush from 'web-push'
import prisma from '../../../lib/db'
import { start } from '../../../lib/game'
import { getSessionUser } from '../../../lib/session'
import { HttpMethod, PlayerColor } from '../../../lib/types'
import {
    withTelemetry,
    logger,
    gamesCreatedCounter,
    pushNotificationsSentCounter,
    pushNotificationsFailedCounter,
} from '../../../lib/telemetry'

webPush.setVapidDetails(
    `mailto:${process.env.WEB_PUSH_EMAIL}`,
    process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY ?? '',
    process.env.WEB_PUSH_PRIVATE_KEY ?? ''
)

type GameResponseData = Game[] | Game | { error: string }

type CreateGameDto = {
    title?: unknown
    subscription?: unknown
}

const apiMethod = async (
    req: NextApiRequest,
    res: NextApiResponse<GameResponseData>
) => {
    const { method } = req

    switch (method) {
        case HttpMethod.GET: {
            const games = await prisma.game.findMany()
            logger.debug('Listed games', { count: games.length })
            res.status(200).json(games)
            break
        }
        case HttpMethod.POST: {
            const sessionUserId = getSessionUser(req)
            if (!sessionUserId) {
                res.status(401).json({ error: 'Unauthorized' })
                return
            }

            const { title, subscription } = (req.body ?? {}) as CreateGameDto
            if (typeof title !== 'string' || title.trim() === '') {
                res.status(400).json({ error: 'title is required' })
                return
            }

            const author = await prisma.user.findUnique({
                where: { id: sessionUserId },
            })

            if (!author) {
                res.status(401).json({ error: 'Unauthorized' })
                return
            }

            const gameData = {
                title: title.trim(),
                board: JSON.stringify(start()),
            }
            try {
                const newGame = await prisma.game.create({
                    data: {
                        ...gameData,
                        author: { connect: { id: author.id } },
                        players: {
                            create: [
                                {
                                    userId: author.id,
                                    playerColor: PlayerColor.WHITE,
                                },
                            ],
                        },
                    },
                    include: {
                        author: true,
                        players: true,
                    },
                })

                if (typeof subscription === 'string' && subscription !== '') {
                    await prisma.subscription.create({
                        data: {
                            subscription,
                            userId: author.id,
                            gameId: newGame.id,
                        },
                    })
                }

                gamesCreatedCounter.add(1)
                logger.info('Game created', {
                    gameId: newGame.id,
                    title: gameData.title,
                    authorId: author.id,
                })

                res.status(200).json(newGame)

                // Broadcast to all global subscribers (fire and forget)
                const globalSubscriptions = await prisma.subscription.findMany({
                    where: { isGlobal: true },
                })

                globalSubscriptions.forEach((sub: any) => {
                    // Don't notify the creator about their own game
                    if (sub.userId === author.id) return

                    const parsedSub = JSON.parse(sub.subscription)
                    webPush
                        .sendNotification(
                            parsedSub,
                            JSON.stringify({
                                type: 'NEW_GAME_CREATED',
                                title: 'Neues Spiel verfügbar!',
                                message: `Ein neues Spiel "${gameData.title}" wurde erstellt`,
                                data: { game: newGame },
                            })
                        )
                        .then(() => {
                            pushNotificationsSentCounter.add(1, {
                                type: 'new_game',
                            })
                        })
                        .catch((err: any) => {
                            pushNotificationsFailedCounter.add(1, {
                                type: 'new_game',
                            })
                            logger.error(
                                'Failed to send new game notification',
                                err,
                                { gameId: newGame.id, type: 'new_game' }
                            )
                        })
                })
            } catch (err) {
                logger.error('Failed to create game', err, {
                    userId: sessionUserId,
                    title: gameData.title,
                })
                if (!res.writableEnded) {
                    res.status(500).json({ error: 'Failed to create game' })
                }
            }

            break
        }
        default:
            res.setHeader('Allow', [HttpMethod.GET, HttpMethod.POST])
            res.status(405).end(`Method ${method} Not Allowed`)
    }
}

export default withTelemetry(apiMethod, { operationName: 'games' })
