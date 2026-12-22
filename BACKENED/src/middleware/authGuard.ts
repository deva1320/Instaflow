import '@fastify/jwt';
import type { UserRole } from '@prisma/client';
import type { FastifyReply, FastifyRequest } from 'fastify';

export interface AuthJwtPayload {
  userId: string;
  workspaceId: string;
  email: string;
  name: string;
  role: UserRole;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AuthJwtPayload;
    user: AuthJwtPayload;
  }
}

export async function authGuard(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  try {
    await request.jwtVerify();
  } catch {
    return reply.status(401).send({
      error: 'Unauthorized',
      message: 'Valid authentication token required',
    });
  }
}
