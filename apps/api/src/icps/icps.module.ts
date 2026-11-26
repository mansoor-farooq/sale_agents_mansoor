import { Module } from '@nestjs/common';
import { IcpsController } from './icps.controller';
import { IcpsService } from './icps.service';

@Module({
  controllers: [IcpsController],
  providers: [IcpsService],
  exports: [IcpsService],
})
export class IcpsModule {}