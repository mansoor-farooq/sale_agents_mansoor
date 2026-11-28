import { SetMetadata } from '@nestjs/common';
import { TenantModule } from '@infa/shared-types';

export const REQUIRED_MODULE_KEY = 'required_module';
export const RequireModule = (...moduleNames: TenantModule[]) =>
  SetMetadata(REQUIRED_MODULE_KEY, moduleNames);
