import { Module } from '@nestjs/common';
import { WaterfallsController } from './waterfalls.controller';
import { WaterfallsService } from './waterfalls.service';

@Module({
  controllers: [WaterfallsController],
  providers: [WaterfallsService],
  exports: [WaterfallsService],
})
export class WaterfallsModule {}