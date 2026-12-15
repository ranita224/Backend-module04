import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/pagination.js';
import { Trim } from '../../common/transforms.js';
import { EventCategory, EventStatus } from '../event.types.js';

export const EVENT_SORT_FIELDS = ['startsAt', 'title', 'createdAt'] as const;

export class FindEventsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: EventCategory })
  @IsOptional()
  @IsEnum(EventCategory)
  category?: EventCategory;

  @ApiPropertyOptional({ enum: EventStatus })
  @IsOptional()
  @IsEnum(EventStatus)
  status?: EventStatus;

  @ApiPropertyOptional({ description: 'Words in the title or description' })
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(60)
  search?: string;

  @ApiPropertyOptional({ description: 'Only events that have not started yet' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  upcoming?: boolean;

  @ApiPropertyOptional({ enum: EVENT_SORT_FIELDS, default: 'startsAt' })
  @IsOptional()
  @IsIn(EVENT_SORT_FIELDS)
  sortBy: (typeof EVENT_SORT_FIELDS)[number] = 'startsAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order: 'asc' | 'desc' = 'asc';
}
