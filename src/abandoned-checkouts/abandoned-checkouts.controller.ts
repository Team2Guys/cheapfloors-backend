import {
  Controller,
  Get,
  Header,
  Headers,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Public } from '../decorators/public.decorator';
import {
  AbandonedCheckoutsService,
  AlertRunSummary,
} from './abandoned-checkouts.service';
import { cronRequestAuthorized, cronSecretConfigured } from './cron-auth';

/**
 * Called by a scheduler (Vercel Cron, or any service that can send a header),
 * not by people. @Public() only skips the staff-login guard; the CRON_SECRET
 * check below is the lock.
 */
@Controller('cron')
export class AbandonedCheckoutsController {
  private readonly logger = new Logger(AbandonedCheckoutsController.name);

  constructor(private readonly abandonedCheckouts: AbandonedCheckoutsService) {}

  // GET /backend/cron/abandoned-checkouts (main.ts adds the backend prefix)
  @Public()
  @Get('abandoned-checkouts')
  @Header('Cache-Control', 'no-store')
  async alertTeam(
    @Headers('authorization') authorization?: string,
  ): Promise<AlertRunSummary> {
    if (!cronSecretConfigured(process.env.CRON_SECRET)) {
      this.logger.warn(
        'CRON_SECRET is not set (or shorter than 16 characters); nothing was run.',
      );
      throw new ServiceUnavailableException('Not configured');
    }
    if (!cronRequestAuthorized(authorization, process.env.CRON_SECRET)) {
      throw new UnauthorizedException();
    }
    return this.abandonedCheckouts.alertTeam();
  }
}
