import { Module } from '@nestjs/common';
import { AssistanceRateLimitService } from './assistance-rate-limit.service';

/**
 * Temporary internal dependency for dormant B7 sync code paths.
 * Provider and roadside-assistance controllers/workers are not mounted
 * in the current driver-only mobile product.
 */
@Module({
  providers: [AssistanceRateLimitService],
  exports: [AssistanceRateLimitService],
})
export class ProvidersModule {}
