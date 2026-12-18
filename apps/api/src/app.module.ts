import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { resolve } from 'node:path';
import { AgentsModule } from './agents/agents.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { ForbiddenAuditFilter } from './common/filters/forbidden-audit.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { ModuleAccessGuard } from './common/guards/module-access.guard';
import { PasswordChangeGuard } from './common/guards/password-change.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { AuditInterceptor } from './common/interceptors/audit.interceptor';
import { CompaniesModule } from './companies/companies.module';
import configuration from './config/configuration';
import { DecisionMakersModule } from './decision-makers/decision-makers.module';
import { EvidenceModule } from './evidence/evidence.module';
import { ExportModule } from './export/export.module';
import { HealthController } from './health/health.controller';
import { IcpsModule } from './icps/icps.module';
import { LeadsModule } from './leads/leads.module';
import { OrganizationsModule } from './organizations/organizations.module';
import { PrismaModule } from './prisma/prisma.module';
import { SettingsModule } from './settings/settings.module';
import { UsersModule } from './users/users.module';
import { MetricsModule } from './metrics/metrics.module';
import { WaterfallsModule } from './waterfalls/waterfalls.module';
import { WorkbenchModule } from './workbench/workbench.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [resolve(__dirname, '../../../.env')],
      load: [configuration],
    }),
    PrismaModule,
    AuditModule,
    MetricsModule,
    AgentsModule,
    ExportModule,
    AuthModule,
    CompaniesModule,
    LeadsModule,
    DecisionMakersModule,
    EvidenceModule,
    AnalyticsModule,
    CampaignsModule,
    IcpsModule,
    WaterfallsModule,
    WorkbenchModule,
    OrganizationsModule,
    SettingsModule,
    UsersModule,
  ],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PasswordChangeGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_GUARD,
      useClass: ModuleAccessGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
    {
      provide: APP_FILTER,
      useClass: ForbiddenAuditFilter,
    },
  ],
})
export class AppModule {}
