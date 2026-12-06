import type { NextApiRequest, NextApiResponse } from 'next'
import prisma from '../../../lib/db'
import { HttpMethod } from '../../../lib/types'
import { getSessionUser } from '../../../lib/session'
import { withTelemetry, logger } from '../../../lib/telemetry'
import { Subscription } from '@prisma/client'

type SubscriptionResponseData =
    Subscription | { message: string } | { error: string }

type CreateSubscriptionDto = {
    subscription?: unknown
    isGlobal?: unknown
}

const apiMethod = async (
    req: NextApiRequest,
    res: NextApiResponse<SubscriptionResponseData>
) => {
    const { method } = req

    switch (method) {
        case HttpMethod.POST: {
            const sessionUserId = getSessionUser(req)
            if (!sessionUserId) {
                res.status(401).json({ error: 'Unauthorized' })
                return
            }

            const { subscription, isGlobal } = (req.body ??
                {}) as CreateSubscriptionDto

            if (typeof subscription !== 'string' || subscription === '') {
                res.status(400).end('subscription is required')
                return
            }

            const user = await prisma.user.findUnique({
                where: { id: sessionUserId },
            })

            if (!user) {
                res.status(401).json({ error: 'Unauthorized' })
                return
            }

            const globalFlag = Boolean(isGlobal)

            // Check if global subscription already exists for this user
            if (globalFlag) {
                const existingGlobal = await prisma.subscription.findFirst({
                    where: {
                        userId: sessionUserId,
                        isGlobal: true,
                    },
                })

                if (existingGlobal) {
                    // Update existing subscription
                    const updated = await prisma.subscription.update({
                        where: { id: existingGlobal.id },
                        data: { subscription },
                    })
                    logger.debug('Updated global subscription', {
                        userId: sessionUserId,
                    })
                    res.status(200).json(updated)
                    return
                }
            }

            const newSubscription = await prisma.subscription.create({
                data: {
                    subscription,
                    userId: sessionUserId,
                    isGlobal: globalFlag,
                },
            })

            logger.info('Created subscription', {
                userId: sessionUserId,
                isGlobal: globalFlag,
            })
            res.status(201).json(newSubscription)
            break
        }

        default:
            res.setHeader('Allow', [HttpMethod.POST])
            res.status(405).end(`Method ${method} Not Allowed`)
    }
}

export default withTelemetry(apiMethod, { operationName: 'subscriptions' })
