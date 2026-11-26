import { Module } from '@nestjs/common';
import { DecisionMakersController } from './decision-makers.controller';
import { DecisionMakersService } from './decision-makers.service';

@Module({
  controllers: [DecisionMakersController],
  providers: [DecisionMakersService],
  exports: [DecisionMakersService],
})
export class DecisionMakersModule {}