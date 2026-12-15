import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { EventStatus } from '../event.types.js';
import { CreateEventDto } from './create-event.dto.js';

/** Every field optional. organizerId / seatsTaken are not here, so they cannot be changed (whitelist rejects them). */
export class UpdateEventDto extends PartialType(CreateEventDto) {
  @ApiPropertyOptional({ enum: EventStatus })
  @IsOptional()
  @IsEnum(EventStatus)
  status?: EventStatus;
}
