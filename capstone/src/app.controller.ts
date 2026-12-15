import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from './auth/decorators/public.decorator.js';

@ApiTags('health')
@Controller('health')
export class AppController {
  @Public()
  @SkipThrottle()
  @Get()
  @ApiOperation({ summary: 'Liveness probe (no auth)' })
  check() {
    return { status: 'ok', uptimeSeconds: Math.round(process.uptime()) };
  }
}
