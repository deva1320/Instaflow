import '@fastify/jwt';
import { Prisma, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { authGuard } from '../middleware/authGuard.js';

const registerSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  name: z.string().trim().min(1, 'Name is required').max(100),
  workspaceName: z.string().trim().min(1).max(120).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/register', async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'ValidationError',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return reply.status(409).send({
        error: 'Conflict',
        message: 'An account with this email already exists',
      });
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    const workspaceName = parsed.data.workspaceName || `${parsed.data.name}'s Workspace`;

    const user = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const workspace = await tx.workspace.create({
        data: { name: workspaceName },
      });

      return tx.user.create({
        data: {
          workspaceId: workspace.id,
          email,
          passwordHash,
          name: parsed.data.name,
          role: UserRole.OWNER,
        },
        select: {
          id: true,
          workspaceId: true,
          email: true,
          name: true,
          role: true,
          createdAt: true,
          workspace: { select: { id: true, name: true } },
        },
      });
    });

    const token = app.jwt.sign(
      {
        userId: user.id,
        workspaceId: user.workspaceId,
        email: user.email,
        name: user.name,
        role: user.role,
      },
      { expiresIn: env.JWT_EXPIRES_IN },
    );

    return reply.status(201).send({ token, user });
  });

  app.post('/login', async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'ValidationError',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const email = parsed.data.email.toLowerCase();
    const user = await prisma.user.findUnique({
      where: { email },
      include: { workspace: { select: { id: true, name: true } } },
    });
    if (!user) {
      return reply.status(401).send({
        error: 'Unauthorized',
        message: 'Invalid email or password',
      });
    }

    const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!valid) {
      return reply.status(401).send({
        error: 'Unauthorized',
        message: 'Invalid email or password',
      });
    }

    const token = app.jwt.sign(
      {
        userId: user.id,
        workspaceId: user.workspaceId,
        email: user.email,
        name: user.name,
        role: user.role,
      },
      { expiresIn: env.JWT_EXPIRES_IN },
    );

    return reply.send({
      token,
      user: {
        id: user.id,
        workspaceId: user.workspaceId,
        email: user.email,
        name: user.name,
        role: user.role,
        workspace: user.workspace,
        createdAt: user.createdAt,
      },
    });
  });

  app.get('/me', { preHandler: [authGuard] }, async (request, reply) => {
    const user = await prisma.user.findUnique({
      where: { id: request.user.userId },
      select: {
        id: true,
        workspaceId: true,
        email: true,
        name: true,
        role: true,
        createdAt: true,
        workspace: {
          select: {
            id: true,
            name: true,
            _count: {
              select: {
                instagramAccounts: true,
                campaigns: true,
                assets: true,
                leads: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      return reply.status(404).send({ error: 'NotFound', message: 'User not found' });
    }

    return reply.send({ user });
  });
}
