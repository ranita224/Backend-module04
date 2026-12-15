import { ApiProperty } from '@nestjs/swagger';
import {
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { NormalizeEmail, Trim } from '../../common/transforms.js';

export class RegisterDto {
  @ApiProperty({ example: 'new.student@campus.edu' })
  @NormalizeEmail()
  @IsEmail()
  @MaxLength(254)
  email: string;

  /** bcrypt only reads the first 72 bytes, so longer passwords are rejected instead of silently truncated. */
  @ApiProperty({ example: 'StrongPass123', minLength: 8, maxLength: 72 })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/, {
    message: 'password must contain at least one letter and one number',
  })
  password: string;

  @ApiProperty({ example: 'Sara Student' })
  @Trim()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  fullName: string;
}
