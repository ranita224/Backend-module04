import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcrypt';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { PublicUser, User, toPublicUser } from '../users/user.entity.js';
import { UsersService } from '../users/users.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly rounds: number;
  /** Compared against when the email is unknown, so "no such user" costs the same time as "wrong password". */
  private readonly dummyHash: Promise<string>;

  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {
    this.rounds = this.config.getOrThrow<number>('BCRYPT_ROUNDS');
    this.dummyHash = bcrypt.hash(randomUUID(), this.rounds);
  }

  async register(dto: RegisterDto): Promise<PublicUser> {
    // bcrypt.hash is async (runs in libuv's thread pool) so it does not block the event loop.
    const passwordHash = await bcrypt.hash(dto.password, this.rounds);
    const user = await this.users.create({
      email: dto.email,
      fullName: dto.fullName,
      passwordHash,
    });
    this.logger.log(`User registered id=${user.id}`);
    return toPublicUser(user);
  }

  async login(dto: LoginDto): Promise<TokenPair> {
    const user = await this.users.findByEmail(dto.email);
    const hash = user ? user.passwordHash : await this.dummyHash;
    const passwordOk = await bcrypt.compare(dto.password, hash);

    if (!user || !passwordOk) {
      this.logger.warn('Failed login attempt');
      throw new UnauthorizedException('Invalid email or password');
    }
    return this.issueTokens(user);
  }

  async refresh(presentedToken: string): Promise<TokenPair> {
    const invalid = () => new UnauthorizedException('Invalid refresh token');

    let userId: string;
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string }>(
        presentedToken,
        {
          secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
          algorithms: ['HS256'],
        },
      );
      userId = payload.sub;
    } catch {
      throw invalid();
    }

    const user = await this.users.findById(userId);
    if (!user || !user.refreshTokenHash) throw invalid();

    const presented = Buffer.from(sha256(presentedToken));
    const stored = Buffer.from(user.refreshTokenHash);
    const matches =
      presented.length === stored.length && timingSafeEqual(presented, stored);
    if (!matches) {
      // A valid-but-old token means it was already rotated: assume theft and end the session.
      await this.users.setRefreshTokenHash(user.id, null);
      this.logger.warn(
        `Refresh token reuse detected for user ${user.id}; session revoked`,
      );
      throw invalid();
    }
    return this.issueTokens(user); // rotation: the old refresh token stops working
  }

  async logout(userId: string): Promise<{ message: string }> {
    await this.users.setRefreshTokenHash(userId, null);
    return { message: 'Logged out' };
  }

  private async issueTokens(user: User): Promise<TokenPair> {
    const accessTtl = this.config.getOrThrow<number>('JWT_ACCESS_TTL_SECONDS');
    const refreshTtl = this.config.getOrThrow<number>(
      'JWT_REFRESH_TTL_SECONDS',
    );

    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(
        { sub: user.id }, // minimal claims: role/email are looked up fresh on each request
        {
          secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
          expiresIn: accessTtl,
          algorithm: 'HS256',
        },
      ),
      this.jwt.signAsync(
        { sub: user.id, jti: randomUUID() }, // jti makes every refresh token unique
        {
          secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
          expiresIn: refreshTtl,
          algorithm: 'HS256',
        },
      ),
    ]);

    // sha256, not bcrypt: a JWT is long and high-entropy, and bcrypt only reads the first 72 bytes.
    await this.users.setRefreshTokenHash(user.id, sha256(refreshToken));
    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: accessTtl,
    };
  }
}
