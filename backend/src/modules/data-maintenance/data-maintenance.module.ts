import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../../database/prisma.module';
import { SecurityModule } from '../../security/security.module';
import { UsersModule } from '../users/users.module';
import { DATA_MAINTENANCE_QUEUE } from './data-maintenance.constants';
import { DataMaintenanceProcessor } from './data-maintenance.processor';
import { DataMaintenanceQueueService } from './data-maintenance.queue.service';
import { DataMaintenanceService } from './data-maintenance.service';

@Module({
  imports: [
    PrismaModule,
    SecurityModule,
    UsersModule,
    BullModule.registerQueue({ name: DATA_MAINTENANCE_QUEUE }),
  ],
  providers: [DataMaintenanceService, DataMaintenanceQueueService, DataMaintenanceProcessor],
})
export class DataMaintenanceModule {}
