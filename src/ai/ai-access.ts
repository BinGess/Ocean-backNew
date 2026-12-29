import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash, createHmac, randomBytes } from 'crypto';
import type { Request } from 'express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const minute = 60_000;

export type AiIdentity = { userId: string } | { guestDigest: string };
export type AiRequest = Request & { user: { id: string }; aiIdentity: AiIdentity };

export function tooFrequent() {
  return new HttpException({ code: 'AI_RATE_LIMIT', message: '请求过于频繁，请稍后重试' }, 429);
}

@Injectable()
export class AiAccess {
  constructor(private readonly prisma: PrismaService) {}

  // One atomic counter per fixed window, shared by all API replicas.
  private async consume(identity: string, limit: number, duration = minute) {
    const window = Math.floor(Date.now() / duration);
    const key = createHmac('sha256', process.env.JWT_ACCESS_SECRET || 'local-only')
      .update('ai-limit:' + identity + ':' + window)
      .digest('hex');
    const { count } = await this.prisma.aiRateLimit.upsert({
      where: { key },
      create: { key, count: 1, expiresAt: new Date((window + 1) * duration) },
      update: { count: { increment: 1 } },
    });
    if (count > limit) throw tooFrequent();
  }

  async issue(ip: string) {
    await this.consume('issue:' + ip, 10, 60 * minute);
    const guestToken = 'guest_' + randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 15 * minute);
    await this.prisma.aiGuest.create({ data: { digest: digest(guestToken), expiresAt } });
    return { guestToken, expiresAt };
  }

  async guest(token: string, ip: string) {
    const id = digest(token);
    const guest = await this.prisma.aiGuest.findUnique({ where: { digest: id } });
    if (!guest || guest.expiresAt.getTime() <= Date.now()) throw new UnauthorizedException();
    await this.consume('guest-ip:' + ip, 10);
    await this.consume('guest:' + id, 3);
    return id;
  }

  async member(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: { status: true } });
    if (!user || user.status !== 'active') throw new ForbiddenException();
    await this.consume('member:' + id, 20);
  }

  @Cron('*/15 * * * *')
  async cleanExpired() {
    const where = { expiresAt: { lte: new Date() } };
    await this.prisma.aiGuest.deleteMany({ where });
    await this.prisma.aiRateLimit.deleteMany({ where });
  }
}

@Injectable()
export class AiGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtAuthGuard,
    private readonly access: AiAccess,
  ) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AiRequest>();
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer guest_')) {
      const guestDigest = await this.access.guest(header.slice(7), req.ip ?? 'unknown');
      req.aiIdentity = { guestDigest };
    } else {
      this.jwt.canActivate(context);
      await this.access.member(req.user.id);
      req.aiIdentity = { userId: req.user.id };
    }
    return true;
  }
}
