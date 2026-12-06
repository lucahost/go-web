import type { NextApiRequest, NextApiResponse } from 'next'
import { User } from '@prisma/client'
import { HttpMethod } from '../../../lib/types'
import { getSessionUser } from '../../../lib/session'
import prisma from '../../../lib/db'

type UserResponseData = User | { error: string }

const apiMethod = async (
    req: NextApiRequest,
    res: NextApiResponse<UserResponseData>
) => {
    const { method } = req
    const { userId } = req.query

    switch (method) {
        case HttpMethod.GET: {
            const sessionUserId = getSessionUser(req)
            if (!sessionUserId) {
                res.status(401).json({ error: 'Unauthorized' })
                return
            }

            const uId = Number(userId)
            if (!Number.isInteger(uId) || uId <= 0) {
                res.status(400).end(`${userId} is not a valid userId`)
                return
            }

            if (sessionUserId !== uId) {
                res.status(403).json({ error: 'Forbidden' })
                return
            }

            const existingUser = await prisma.user.findUnique({
                where: {
                    id: uId,
                },
            })
            if (existingUser) {
                res.status(200).json(existingUser)
            } else {
                res.status(404).end()
            }
            break
        }
        default:
            res.setHeader('Allow', [HttpMethod.GET])
            res.status(405).end(`Method ${method} Not Allowed`)
    }
}

export default apiMethod
