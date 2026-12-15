import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { Role } from '../auth/enums/role.enum.js';
import { AiService } from './ai.service.js';
import { GenerateDescriptionDto } from './dto/generate-description.dto.js';

/** Read at import time (after dotenv). Default: 5 calls per minute per client IP. */
const AI_LIMIT = Number(process.env.AI_THROTTLE_LIMIT ?? 5);

@ApiTags('ai')
@ApiBearerAuth()
@Controller('ai')
export class AiController {
  constructor(private readonly ai: AiService) {}

  /** Every call costs money, so this route has its own tight rate limit on top of login + role checks. */
  @Post('event-description')
  @HttpCode(200)
  @Roles(Role.ORGANIZER, Role.ADMIN)
  @Throttle({ default: { limit: AI_LIMIT, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Draft an event description with AI (8s timeout, graceful errors)',
  })
  eventDescription(@Body() dto: GenerateDescriptionDto) {
    return this.ai.generateDescription(dto);
  }
}
