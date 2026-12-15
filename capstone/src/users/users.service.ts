import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import { Role } from '../auth/enums/role.enum.js';
import { Paginated, paginate } from '../common/pagination.js';
import { SEED_USERS } from './seed-users.js';
import { PublicUser, User, toPublicUser } from './user.entity.js';

/**
 * In-memory user store (a Map keyed by id, plus an email index).
 * With a real database this class becomes a repository; callers would only
 * have to add `await` because the method names and shapes stay the same.
 */
@Injectable()
export class UsersService implements OnModuleInit {
  private readonly logger = new Logger(UsersService.name);
  private readonly byId = new Map<string, User>();
  private readonly idByEmail = new Map<string, string>();

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.get<boolean>('SEED_DEMO_DATA')) return;

    const rounds = this.config.getOrThrow<number>('BCRYPT_ROUNDS');
    const passwordHash = await bcrypt.hash(
      this.config.getOrThrow<string>('SEED_PASSWORD'),
      rounds,
    );
    for (const seed of SEED_USERS) {
      this.insert({
        ...seed,
        passwordHash,
        refreshTokenHash: null,
        createdAt: new Date().toISOString(),
      });
    }
    this.logger.warn(
      `Seeded ${SEED_USERS.length} demo users (SEED_DEMO_DATA=true)`,
    );
  }

  findByEmail(email: string): User | undefined {
    const id = this.idByEmail.get(email);
    return id ? this.byId.get(id) : undefined;
  }

  findById(id: string): User | undefined {
    return this.byId.get(id);
  }

  getPublicById(id: string): PublicUser {
    const user = this.byId.get(id);
    if (!user) throw new NotFoundException('User not found');
    return toPublicUser(user);
  }

  create(data: {
    email: string;
    fullName: string;
    passwordHash: string;
  }): User {
    if (this.idByEmail.has(data.email)) {
      throw new ConflictException('Email already registered');
    }
    // New accounts are ALWAYS students. Only an admin can promote (see updateRole).
    return this.insert({
      id: randomUUID(),
      email: data.email,
      fullName: data.fullName,
      role: Role.STUDENT,
      passwordHash: data.passwordHash,
      refreshTokenHash: null,
      createdAt: new Date().toISOString(),
    });
  }

  setRefreshTokenHash(id: string, hash: string | null): void {
    const user = this.byId.get(id);
    if (user) user.refreshTokenHash = hash;
  }

  list(page: number, limit: number): Paginated<PublicUser> {
    const all = [...this.byId.values()]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(toPublicUser);
    return paginate(all, page, limit);
  }

  updateRole(targetId: string, role: Role, actingAdminId: string): PublicUser {
    const user = this.byId.get(targetId);
    if (!user) throw new NotFoundException('User not found');
    if (targetId === actingAdminId) {
      throw new ConflictException('You cannot change your own role');
    }
    user.role = role;
    this.logger.log(
      `Role of user ${targetId} changed to ${role} by ${actingAdminId}`,
    );
    return toPublicUser(user);
  }

  private insert(user: User): User {
    this.byId.set(user.id, user);
    this.idByEmail.set(user.email, user.id);
    return user;
  }
}
