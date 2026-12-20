import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth-user.type.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { Role } from '../auth/enums/role.enum.js';
import { PaginationQueryDto } from '../common/pagination.js';
import { RegistrationsService } from './registrations.service.js';

@ApiTags('registrations')
@ApiBearerAuth()
@Controller()
export class RegistrationsController {
  constructor(private readonly registrations: RegistrationsService) {}

  @Post('events/:eventId/registrations')
  @ApiOperation({ summary: 'Take a seat at an event (RSVP)' })
  register(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.registrations.register(eventId, user);
  }

  @Delete('events/:eventId/registrations/me')
  @HttpCode(204)
  @ApiOperation({ summary: 'Cancel your registration' })
  cancel(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.registrations.cancel(eventId, user);
  }

  @Get('events/:eventId/registrations')
  @Roles(Role.ORGANIZER, Role.ADMIN)
  @ApiOperation({ summary: 'Attendee list (event owner or admin)' })
  attendees(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.registrations.listForEvent(
      eventId,
      user,
      query.page,
      query.limit,
    );
  }

  @Get('registrations/me')
  @ApiOperation({ summary: 'Events I registered for' })
  mine(@Query() query: PaginationQueryDto, @CurrentUser() user: AuthUser) {
    return this.registrations.listMine(user, query.page, query.limit);
  }
}
