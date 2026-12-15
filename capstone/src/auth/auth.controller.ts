import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service.js';
import type { AuthUser } from './auth-user.type.js';
import { CurrentUser } from './decorators/current-user.decorator.js';
import { Public } from './decorators/public.decorator.js';
import { LoginDto } from './dto/login.dto.js';
import { RefreshDto } from './dto/refresh.dto.js';
import { RegisterDto } from './dto/register.dto.js';

/** Brute-force protection: far stricter than the global limit. Set from env (loaded by dotenv in main.ts). */
const AUTH_LIMIT = Number(process.env.AUTH_THROTTLE_LIMIT ?? 5);
const AUTH_TTL_MS = Number(process.env.THROTTLE_TTL_MS ?? 60_000);
const strictLimit = () =>
  Throttle({ default: { limit: AUTH_LIMIT, ttl: AUTH_TTL_MS } });

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @strictLimit()
  @Post('register')
  @ApiOperation({ summary: 'Create a student account' })
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public()
  @strictLimit()
  @HttpCode(200)
  @Post('login')
  @ApiOperation({ summary: 'Log in and receive an access + refresh token' })
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Public()
  @strictLimit()
  @HttpCode(200)
  @Post('refresh')
  @ApiOperation({ summary: 'Exchange a refresh token for a new token pair' })
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @ApiBearerAuth()
  @HttpCode(200)
  @Post('logout')
  @ApiOperation({ summary: 'Invalidate the refresh token' })
  logout(@CurrentUser() user: AuthUser) {
    return this.auth.logout(user.id);
  }
}
