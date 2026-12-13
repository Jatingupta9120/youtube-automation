import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { User, isSaas } from '@youtube-automation/core';
import { SESSION_COOKIE, readCookie, verifySessionToken } from './session.js';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string;
  role: 'user' | 'admin';
  plan: string;
}

const PUBLIC_KEY = 'auth:public';
const ADMIN_KEY = 'auth:admin';

/** Route needs no login (auth endpoints, public config). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
/** Route is admin-only in saas mode (e.g. the topic → video pipeline). */
export const AdminOnly = () => SetMetadata(ADMIN_KEY, true);

type AuthedRequest = Request & { user?: AuthUser | null };

/** Load the logged-in user from the session cookie, or null. */
export async function resolveRequestUser(req: Request): Promise<AuthUser | null> {
  const uid = verifySessionToken(readCookie(req, SESSION_COOKIE));
  if (!uid || !/^[a-f0-9]{24}$/i.test(uid)) return null;
  const user = await User.findById(uid, { email: 1, name: 1, avatarUrl: 1, role: 1, plan: 1 }).lean().exec();
  if (!user) return null;
  return {
    id: String(user._id),
    email: user.email,
    name: user.name ?? '',
    avatarUrl: user.avatarUrl ?? undefined,
    role: user.role === 'admin' ? 'admin' : 'user',
    plan: user.plan ?? 'free',
  };
}

/**
 * Global guard. Local mode: everything open, req.user = null (single-user tool).
 * Saas mode: every route needs a valid session unless marked @Public().
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!isSaas()) {
      req.user = null;
      return true;
    }
    const targets = [ctx.getHandler(), ctx.getClass()];
    req.user = await resolveRequestUser(req);
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;
    if (!req.user) throw new UnauthorizedException('Please sign in');
    if (this.reflector.getAllAndOverride<boolean>(ADMIN_KEY, targets) && req.user.role !== 'admin') {
      throw new ForbiddenException('Admins only');
    }
    return true;
  }
}

/** The logged-in user (saas) or null (local mode). */
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser | null => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().user ?? null;
});
