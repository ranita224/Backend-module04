import { Public } from '../auth/decorators/public.decorator.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.type.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { Role } from '../auth/enums/role.enum.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { CreateEventDto } from './dto/create-event.dto.js';
import { FindEventsQueryDto } from './dto/find-events-query.dto.js';
import { UpdateEventDto } from './dto/update-event.dto.js';
import { UpdateSessionDto } from './dto/update-session.dto.js';
import { RequireEventAction } from './decorators/event-action.decorator.js';
import { EventsService } from './events.service.js';
import { EventPolicyGuard } from './guards/event-policy.guard.js';
import { EventAction } from './policies/event.policy.js';
import { TimingInterceptor } from '../common/timing.interceptor.js';

interface HeaderSetter {
  setHeader(name: string, value: string): void;
}

@UseInterceptors(TimingInterceptor)
@Controller('events')
export class EventsController {
  constructor(private readonly eventsService: EventsService) {}

  @Get()
  findAll(
    @CurrentUser() user: AuthUser,
    @Query() query: FindEventsQueryDto,
    @Res({ passthrough: true }) res: HeaderSetter,
  ) {
    const result = this.eventsService.findAll(user, query);
    res.setHeader('X-Total-Count', String(result.total));
    return result;
  }

  @Get('upcoming')
  findUpcoming(@CurrentUser() user: AuthUser) {
    return this.eventsService.findUpcoming(user);
  }

  @Public()
  @Get('published')
  findPublished() {
    return this.eventsService.findPublished();
  }

  @Public()
  @Get('example')
  findPage(@Query('page', ParseIntPipe) page: number) {
    return { page, message: 'Page received successfully' };
  }

  @Get(':id/sessions/:sessionId')
  findOneSession(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('sessionId') sessionId: string,
  ) {
    return this.eventsService.findVisibleSession(user, id, sessionId);
  }

  @Get(':id/sessions')
  findSessions(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.eventsService.findVisibleSessions(user, id);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.eventsService.findVisible(user, id);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN, Role.ORGANIZER)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@CurrentUser() user: AuthUser, @Body() body: CreateEventDto) {
    return this.eventsService.create(user, body);
  }

  @UseGuards(EventPolicyGuard)
  @RequireEventAction(EventAction.UPDATE)
  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: UpdateEventDto,
  ) {
    return this.eventsService.update(user, id, body);
  }

  @UseGuards(EventPolicyGuard)
  @RequireEventAction(EventAction.DELETE)
  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.eventsService.remove(user, id);
  }

  @UseGuards(EventPolicyGuard)
  @RequireEventAction(EventAction.MANAGE_SESSIONS)
  @Patch(':id/sessions/:sessionId')
  updateSession(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('sessionId') sessionId: string,
    @Body() body: UpdateSessionDto,
  ) {
    return this.eventsService.updateSession(user, id, sessionId, body);
  }
}
