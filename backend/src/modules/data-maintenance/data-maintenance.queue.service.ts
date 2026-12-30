import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DATA_MAINTENANCE_JOB, DATA_MAINTENANCE_QUEUE } from './data-maintenance.constants';

@Injectable()
export class DataMaintenanceQueueService implements OnModuleInit {
  constructor(@InjectQueue(DATA_MAINTENANCE_QUEUE) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      'durable-data-maintenance-v1',
      { every: 5 * 60 * 1000 },
      {
        name: DATA_MAINTENANCE_JOB,
        data: {},
        opts: { removeOnComplete: 20, removeOnFail: 100 },
      },
    );
    await this.queue.add(DATA_MAINTENANCE_JOB, {}, {
      jobId: 'data-maintenance-startup',
      removeOnComplete: true,
      removeOnFail: 100,
    });
  }
}
