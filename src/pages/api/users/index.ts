import type { NextApiRequest, NextApiResponse } from 'next'
import { User } from '@prisma/client'
import { HttpMethod } from '../../../lib/types'
import {
    withTelemetry,
    logger,
    usersCreatedCounter,
} from '../../../lib/telemetry'
import { getSessionUser, setSessionUser } from '../../../lib/session'
import prisma from '../../../lib/db'

type UserResponseData = User | { error: string }

const apiMethod = async (
    req: NextApiRequest,
    res: NextApiResponse<UserResponseData>
) => {
    const { method } = req

    switch (method) {
        case HttpMethod.POST: {
            const body = (req.body ?? {}) as { name?: unknown }
            const name = typeof body.name === 'string' ? body.name.trim() : ''
            if (!name) {
                res.status(400).end('no name in request')
                return
            }

            const sessionUserId = getSessionUser(req)
            const existingUser = await prisma.user.findUnique({
                where: { name },
            })

            if (existingUser) {
                if (sessionUserId === existingUser.id) {
                    setSessionUser(res, existingUser.id)
                    logger.debug('Returning existing signed-in user', {
                        userId: existingUser.id,
                    })
                    res.status(200).json(existingUser)
                    return
                }
                logger.info('Rejected sign-in for taken name', { name })
                res.status(409).json({ error: 'Name already taken' })
                return
            }

            try {
                const user = await prisma.user.create({ data: { name } })
                setSessionUser(res, user.id)
                usersCreatedCounter.add(1)
                logger.info('User created', {
                    userId: user.id,
                    name: user.name,
                })
                res.status(201).json(user)
            } catch (err: unknown) {
                if (
                    typeof err === 'object' &&
                    err !== null &&
                    'code' in err &&
                    (err as { code?: string }).code === 'P2002'
                ) {
                    res.status(409).json({ error: 'Name already taken' })
                    return
                }
                throw err
            }
            break
        }
        default:
            res.setHeader('Allow', [HttpMethod.POST])
            res.status(405).end(`Method ${method} Not Allowed`)
    }
}

export default withTelemetry(apiMethod, { operationName: 'users' })
