import { Controller, Get, Headers, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { assertInternalCaller } from '../common/internal-caller';
import { registry } from './metrics.registry';

@Controller('metrics')
export class MetricsController {
  /** Prometheus exposition. Public to the JWT guard, protected by the internal-caller policy. */
  @Public()
  @Get()
  async scrape(
    @Headers('x-internal-secret') secret: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    assertInternalCaller(secret, req);
    res.setHeader('Content-Type', registry.contentType);
    return registry.metrics();
  }
}
