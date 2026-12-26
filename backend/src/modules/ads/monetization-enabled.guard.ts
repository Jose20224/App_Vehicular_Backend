import { CanActivate, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AppConfigService } from '../../config/config.module';

/**
 * Keeps B9/B10 endpoints dormant during the free MVP stage.
 * The database schema and implementation remain available for a future
 * commercial phase, but public and administrative payment routes fail closed.
 */
@Injectable()
export class MonetizationEnabledGuard implements CanActivate {
  constructor(private readonly config: AppConfigService) {}

  canActivate(): boolean {
    if (this.config.value.monetizationEnabled) return true;

    throw new ServiceUnavailableException({
      code: 'MONETIZATION_DISABLED',
      message: 'La publicidad patrocinada y los pagos B2B todavía no están habilitados.',
      details: { monetization_enabled: false },
    });
  }
}
