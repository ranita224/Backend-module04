import { ApiProperty } from '@nestjs/swagger';
import {
  IsEnum,
  IsISO8601,
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Trim } from '../../common/transforms.js';
import { EventCategory } from '../event.types.js';

export class CreateEventDto {
  @ApiProperty({ example: 'AI & Machine Learning Workshop' })
  @Trim()
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  title: string;

  @ApiProperty({
    example: 'A hands-on introduction to training your first model.',
  })
  @Trim()
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  description: string;

  @ApiProperty({ enum: EventCategory })
  @IsEnum(EventCategory)
  category: EventCategory;

  @ApiProperty({ example: 'Main Hall, Building A' })
  @Trim()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  location: string;

  @ApiProperty({
    example: '2027-03-15T14:00:00Z',
    description: 'ISO 8601, must be in the future',
  })
  @IsISO8601({ strict: true })
  startsAt: string;

  @ApiProperty({ example: 50, minimum: 1, maximum: 10000 })
  @IsInt()
  @Min(1)
  @Max(10_000)
  capacity: number;
}
