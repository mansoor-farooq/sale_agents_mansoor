import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { corsOriginDelegate } from '../common/cors';
import { PrismaService } from '../prisma/prisma.service';

interface SocketAuthUser {
  id: string;
  orgId: string;
  role: string;
}

function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    cookies[key] = val;
  }
  return cookies;
}

@WebSocketGateway({
  namespace: '/agents',
  cors: {
    origin: corsOriginDelegate,
    credentials: true,
  },
})
export class AgentsGateway implements OnGatewayConnection {
  private readonly logger = new Logger(AgentsGateway.name);

  @WebSocketServer()
  server?: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    try {
      const cookies = parseCookieHeader(client.handshake.headers.cookie);
      const authHeader = client.handshake.headers.authorization;
      const bearer =
        typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : undefined;
      const token =
        cookies.access_token ||
        (typeof client.handshake.auth?.token === 'string'
          ? client.handshake.auth.token
          : undefined) ||
        bearer;

      if (!token) {
        client.disconnect(true);
        return;
      }

      const payload = await this.jwtService.verifyAsync<{
        sub: string;
        orgId: string;
        role: string;
        type: string;
        iat?: number;
      }>(token, {
        secret: this.configService.getOrThrow<string>('jwt.secret'),
      });

      if (!payload?.sub || !payload?.orgId || payload.type !== 'access') {
        client.disconnect(true);
        return;
      }

      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        include: { org: true },
      });

      if (!user || !user.isActive || !user.org?.isActive || user.orgId !== payload.orgId) {
        client.disconnect(true);
        return;
      }

      const revokedSetting = await this.prisma.systemSetting.findUnique({
        where: { key: `auth:revoked-before:${user.id}` },
      });
      const revokedBefore =
        revokedSetting?.value && typeof revokedSetting.value === 'object'
          ? (revokedSetting.value as { revokedBefore?: number }).revokedBefore
          : undefined;
      if (revokedBefore && payload.iat && payload.iat * 1000 < revokedBefore) {
        client.disconnect(true);
        return;
      }

      const authUser: SocketAuthUser = {
        id: user.id,
        orgId: user.orgId,
        role: user.role,
      };
      client.data.user = authUser;
      void client.join(`dashboard:${user.orgId}`);
    } catch {
      client.disconnect(true);
    }
  }

  private getSocketUser(client: Socket): SocketAuthUser | null {
    const user = client.data?.user as SocketAuthUser | undefined;
    return user?.id && user?.orgId ? user : null;
  }

  @SubscribeMessage('subscribe_campaign')
  async handleSubscribeCampaign(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { campaignId?: string } | string,
  ) {
    const user = this.getSocketUser(client);
    if (!user) {
      return { subscribed: false, reason: 'unauthorized' };
    }
    const campaignId =
      typeof payload === 'string' ? payload : payload?.campaignId;
    if (!campaignId) {
      return { subscribed: false };
    }
    const owned = await this.prisma.campaign.findFirst({
      where: { id: campaignId, orgId: user.orgId },
      select: { id: true },
    });
    if (!owned) {
      return { subscribed: false, reason: 'forbidden' };
    }
    const room = `campaign:${campaignId}`;
    void client.join(room);
    this.logger.debug(`Socket ${client.id} joined ${room}`);
    return { subscribed: true, room };
  }

  @SubscribeMessage('unsubscribe_campaign')
  handleUnsubscribeCampaign(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { campaignId?: string } | string,
  ) {
    const campaignId =
      typeof payload === 'string' ? payload : payload?.campaignId;
    if (!campaignId) {
      return { unsubscribed: false };
    }
    const room = `campaign:${campaignId}`;
    void client.leave(room);
    return { unsubscribed: true, room };
  }

  @SubscribeMessage('subscribe_dashboard')
  handleSubscribeDashboard(@ConnectedSocket() client: Socket) {
    const user = this.getSocketUser(client);
    if (!user) {
      return { subscribed: false, reason: 'unauthorized' };
    }
    const room = `dashboard:${user.orgId}`;
    void client.join(room);
    return { subscribed: true, room };
  }

  emitCampaignProgress(campaignId: string, data: unknown, orgId?: string): void {
    if (!this.server) return;
    const payload = { ...(data && typeof data === 'object' ? data : {}), campaignId };
    this.server.to(`campaign:${campaignId}`).emit('campaign:progress', payload);
    if (orgId) {
      this.server.to(`dashboard:${orgId}`).emit('campaign:progress', payload);
    }
  }

  emitCampaignCompleted(campaignId: string, summary: unknown, orgId?: string): void {
    if (!this.server) return;
    const payload = { campaignId, summary };
    this.server.to(`campaign:${campaignId}`).emit('campaign:completed', payload);
    if (orgId) {
      this.server.to(`dashboard:${orgId}`).emit('campaign:completed', payload);
    }
  }

  emitCampaignFailed(campaignId: string, error: unknown, orgId?: string): void {
    if (!this.server) return;
    const payload = { campaignId, error };
    this.server.to(`campaign:${campaignId}`).emit('campaign:failed', payload);
    if (orgId) {
      this.server.to(`dashboard:${orgId}`).emit('campaign:failed', payload);
    }
  }

  emitDashboardUpdated(data: unknown, orgId?: string): void {
    if (!this.server || !orgId) return;
    this.server.to(`dashboard:${orgId}`).emit('dashboard:updated', data);
  }

  emitJobUpdate(campaignId: string, data: unknown): void {
    if (!this.server) return;
    this.server.to(`campaign:${campaignId}`).emit('job_update', data);
  }

  emitLeadStatusChanged(
    orgId: string,
    data: {
      leadId: string;
      status: string;
      previousStatus?: string;
      updatedById?: string;
    },
  ): void {
    if (!this.server) return;
    this.server.to(`dashboard:${orgId}`).emit('lead:status_changed', data);
  }
}
