import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Role } from '../auth/enums/role.enum.js';
import { Paginated } from '../common/pagination.js';
import {
  DatabaseService,
  isUniqueViolation,
  isUuid,
} from '../database/database.service.js';
import { PublicUser, User, toPublicUser } from './user.entity.js';

/** One row of the `users` table (snake_case, as PostgreSQL stores it). */
interface UserRow {
  id: string;
  email: string;
  full_name: string;
  role: Role;
  password_hash: string;
  refresh_token_hash: string | null;
  created_at: Date;
}

const toUser = (row: UserRow): User => ({
  id: row.id,
  email: row.email,
  fullName: row.full_name,
  role: row.role,
  passwordHash: row.password_hash,
  refreshTokenHash: row.refresh_token_hash,
  createdAt: row.created_at.toISOString(),
});

/** Repository for users: every method is now async because it talks to PostgreSQL. */
@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(private readonly db: DatabaseService) {}

  async findByEmail(email: string): Promise<User | undefined> {
    const [row] = await this.db.query<UserRow>(
      'SELECT * FROM users WHERE email = $1',
      [email],
    );
    return row ? toUser(row) : undefined;
  }

  async findById(id: string): Promise<User | undefined> {
    if (!isUuid(id)) return undefined; // a malformed id can never match (and would make PostgreSQL throw)
    const [row] = await this.db.query<UserRow>(
      'SELECT * FROM users WHERE id = $1',
      [id],
    );
    return row ? toUser(row) : undefined;
  }

  async getPublicById(id: string): Promise<PublicUser> {
    const user = await this.findById(id);
    if (!user) throw new NotFoundException('User not found');
    return toPublicUser(user);
  }

  async create(data: {
    email: string;
    fullName: string;
    passwordHash: string;
  }): Promise<User> {
    try {
      // New accounts are ALWAYS students. Only an admin can promote (see updateRole).
      const [row] = await this.db.query<UserRow>(
        `INSERT INTO users (id, email, full_name, role, password_hash)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [
          randomUUID(),
          data.email,
          data.fullName,
          Role.STUDENT,
          data.passwordHash,
        ],
      );
      return toUser(row);
    } catch (error) {
      // The UNIQUE(email) constraint is the real guard: it also holds when two
      // sign-ups with the same email arrive at the same instant.
      if (isUniqueViolation(error)) {
        throw new ConflictException('Email already registered');
      }
      throw error;
    }
  }

  async setRefreshTokenHash(id: string, hash: string | null): Promise<void> {
    await this.db.query(
      'UPDATE users SET refresh_token_hash = $2 WHERE id = $1',
      [id, hash],
    );
  }

  async list(page: number, limit: number): Promise<Paginated<PublicUser>> {
    const [{ total }] = await this.db.query<{ total: number }>(
      'SELECT count(*)::int AS total FROM users',
    );
    const rows = await this.db.query<UserRow>(
      'SELECT * FROM users ORDER BY created_at, id LIMIT $1 OFFSET $2',
      [limit, (page - 1) * limit],
    );
    return new Paginated(
      rows.map((row) => toPublicUser(toUser(row))),
      {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    );
  }

  async updateRole(
    targetId: string,
    role: Role,
    actingAdminId: string,
  ): Promise<PublicUser> {
    if (targetId === actingAdminId) {
      const self = await this.findById(targetId);
      if (self) throw new ConflictException('You cannot change your own role');
    }
    const [row] = await this.db.query<UserRow>(
      'UPDATE users SET role = $2 WHERE id = $1 RETURNING *',
      [targetId, role],
    );
    if (!row) throw new NotFoundException('User not found');
    this.logger.log(
      `Role of user ${targetId} changed to ${role} by ${actingAdminId}`,
    );
    return toPublicUser(toUser(row));
  }
}
