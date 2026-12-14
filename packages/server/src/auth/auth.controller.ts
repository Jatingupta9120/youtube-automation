import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Logger,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { User, getPlan, getUsage, isSaas, loadEnv } from '@youtube-automation/core';
import { CurrentUser, Public, type AuthUser } from './auth.guard.js';
import { isBillingConfigured } from '../billing/billing.config.js';
import { appUrl } from '../common/appUrl.js';
import { OAUTH_STATE_COOKIE, clearSessionCookie, newOAuthState, readCookie, setSessionCookie } from './session.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

interface GoogleProfile {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

@Controller('api')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  /** What the dashboard needs to know before login. */
  @Public()
  @Get('config')
  config() {
    const env = loadEnv();
    return {
      mode: env.APP_MODE,
      googleLogin: Boolean(env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET),
      devLogin: env.APP_MODE === 'saas' && env.AUTH_DEV_LOGIN,
      billing: env.APP_MODE === 'saas' && isBillingConfigured(),
      proPriceLabel: env.PRO_PRICE_LABEL || env.RAZORPAY_PRO_PRICE_LABEL,
      plans: isSaas() ? [getPlan('free'), getPlan('pro')].map(publicPlan) : [],
      youtubeDefaultPrivacy: env.YOUTUBE_DEFAULT_PRIVACY,
      legal: { businessName: env.LEGAL_BUSINESS_NAME, supportEmail: env.SUPPORT_EMAIL, country: env.LEGAL_COUNTRY },
    };
  }

  @Public()
  @Get('auth/me')
  async me(@CurrentUser() user: AuthUser | null) {
    if (!isSaas()) return { mode: 'local', user: null };
    if (!user) return { mode: 'saas', user: null };
    const usage = await getUsage(user.id);
    const billing = await User.findById(user.id, { billing: 1 }).lean().exec();
    return {
      mode: 'saas',
      user,
      subscription: billing?.billing?.status
        ? {
            provider: billing.billing.provider ?? 'stripe',
            status: billing.billing.status,
            currentPeriodEnd: billing.billing.currentPeriodEnd,
            cancelAtPeriodEnd: Boolean(billing.billing.cancelAtPeriodEnd),
          }
        : null,
      usage: { plan: publicPlan(usage.plan), minutesUsed: usage.minutesUsed, minutesRemaining: usage.minutesRemaining },
    };
  }

  @Public()
  @Get('auth/google')
  googleStart(@Res() res: Response) {
    const env = this.requireSaas();
    if (!env.GOOGLE_OAUTH_CLIENT_ID) throw new BadRequestException('Google login is not configured');
    const params = new URLSearchParams({
      client_id: env.GOOGLE_OAUTH_CLIENT_ID,
      redirect_uri: googleRedirectUri(),
      response_type: 'code',
      scope: 'openid email profile',
      state: newOAuthState(res),
      prompt: 'select_account',
    });
    res.redirect(`${GOOGLE_AUTH_URL}?${params}`);
  }

  @Public()
  @Get('auth/google/callback')
  async googleCallback(
    @Req() req: Request,
    @Res() res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') error?: string,
  ) {
    const env = this.requireSaas();
    const expectedState = readCookie(req, OAUTH_STATE_COOKIE);
    res.clearCookie(OAUTH_STATE_COOKIE, { path: '/' });
    if (error || !code || !state || !expectedState || state !== expectedState) {
      return res.redirect(appUrl('/login?error=google'));
    }
    try {
      const profile = await exchangeGoogleCode(code);
      if (!profile.email || profile.email_verified === false) {
        return res.redirect(appUrl('/login?error=email'));
      }
      const userId = await upsertUser(profile.email, {
        googleId: profile.sub,
        name: profile.name,
        avatarUrl: profile.picture,
      });
      setSessionCookie(res, userId);
      return res.redirect(appUrl('/'));
    } catch (err) {
      this.logger.error(`Google login failed: ${(err as Error).message}`);
      return res.redirect(appUrl('/login?error=google'));
    }
  }

  /** Testing only (AUTH_DEV_LOGIN=true): sign in as any email without Google. */
  @Public()
  @Post('auth/dev-login')
  @HttpCode(200)
  async devLogin(@Body() body: { email?: string }, @Res({ passthrough: true }) res: Response) {
    const env = this.requireSaas();
    if (!env.AUTH_DEV_LOGIN) throw new ForbiddenException('Dev login is disabled');
    const email = String(body?.email ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('A valid email is required');
    const userId = await upsertUser(email, { name: email.split('@')[0] });
    setSessionCookie(res, userId);
    return { ok: true };
  }

  @Public()
  @Post('auth/logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    clearSessionCookie(res);
    return { ok: true };
  }

  private requireSaas() {
    const env = loadEnv();
    if (env.APP_MODE !== 'saas') throw new BadRequestException('Login is only used when APP_MODE=saas');
    return env;
  }
}

function publicPlan(p: ReturnType<typeof getPlan>) {
  const { highlightProvider: _omit, ...rest } = p;
  return rest;
}

function googleRedirectUri(): string {
  return appUrl('/api/auth/google/callback');
}

async function exchangeGoogleCode(code: string): Promise<GoogleProfile> {
  const env = loadEnv();
  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_OAUTH_CLIENT_ID,
      client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET,
      redirect_uri: googleRedirectUri(),
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) throw new Error(`token exchange ${tokenRes.status}`);
  const { access_token } = (await tokenRes.json()) as { access_token?: string };
  if (!access_token) throw new Error('no access_token');
  const infoRes = await fetch(GOOGLE_USERINFO_URL, { headers: { Authorization: `Bearer ${access_token}` } });
  if (!infoRes.ok) throw new Error(`userinfo ${infoRes.status}`);
  return (await infoRes.json()) as GoogleProfile;
}

async function upsertUser(
  email: string,
  profile: { googleId?: string; name?: string; avatarUrl?: string },
): Promise<string> {
  const admins = loadEnv()
    .ADMIN_EMAILS.split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const set: Record<string, unknown> = { lastLoginAt: new Date(), role: admins.includes(email) ? 'admin' : 'user' };
  if (profile.googleId) set.googleId = profile.googleId;
  if (profile.name) set.name = profile.name;
  if (profile.avatarUrl) set.avatarUrl = profile.avatarUrl;
  const user = await User.findOneAndUpdate(
    { email },
    { $set: set, $setOnInsert: { email, plan: 'free' } },
    { upsert: true, new: true },
  ).exec();
  return String(user._id);
}
