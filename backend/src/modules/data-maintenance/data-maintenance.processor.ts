import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { DATA_MAINTENANCE_JOB, DATA_MAINTENANCE_QUEUE } from './data-maintenance.constants';
import { DataMaintenanceService } from './data-maintenance.service';

@Processor(DATA_MAINTENANCE_QUEUE, { concurrency: 1 })
export class DataMaintenanceProcessor extends WorkerHost {
  constructor(private readonly maintenance: DataMaintenanceService) { super(); }

  async process(job: Job): Promise<unknown> {
    if (job.name !== DATA_MAINTENANCE_JOB) return null;
    return this.maintenance.run();
  }
}
