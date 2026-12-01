import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AbandonedCheckoutsController } from './abandoned-checkouts.controller';
import { AbandonedCheckoutsService } from './abandoned-checkouts.service';

@Module({
  imports: [PrismaModule],
  controllers: [AbandonedCheckoutsController],
  providers: [AbandonedCheckoutsService],
})
export class AbandonedCheckoutsModule {}
