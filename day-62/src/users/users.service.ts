import { Injectable, OnModuleInit } from '@nestjs/common';
import * as argon2 from 'argon2';
import { Role } from '../auth/enums/role.enum.js';

export interface User {
  id: string;
  email: string;
  passwordHash: string;
  roles: Role[];
  refreshHash: string | null;
}

const SEED_USERS: { id: string; email: string; roles: Role[] }[] = [
  { id: 'user-1', email: 'admin@campus.edu', roles: [Role.ADMIN] },
  { id: 'user-10', email: 'organizer1@campus.edu', roles: [Role.ORGANIZER] },
  { id: 'user-20', email: 'organizer2@campus.edu', roles: [Role.ORGANIZER] },
  { id: 'user-30', email: 'student@campus.edu', roles: [Role.STUDENT] },
];
export const SEED_PASSWORD = 'Password123!';

@Injectable()
export class UsersService implements OnModuleInit {
  private users: User[] = [];
  private nextId = 100;

  async onModuleInit() {
    if (process.env.NODE_ENV === 'production') return;
    const passwordHash = await argon2.hash(SEED_PASSWORD);
    for (const u of SEED_USERS) {
      this.users.push({ ...u, passwordHash, refreshHash: null });
    }
  }

  async findByEmail(email: string): Promise<User | undefined> {
    return this.users.find((u) => u.email === email);
  }

  async findById(id: string): Promise<User | undefined> {
    return this.users.find((u) => u.id === id);
  }

  async create(data: { email: string; passwordHash: string }): Promise<User> {
    const user: User = {
      id: `user-${this.nextId++}`,
      email: data.email,
      passwordHash: data.passwordHash,
      roles: [Role.STUDENT],
      refreshHash: null,
    };
    this.users.push(user);
    return user;
  }

  async setRefreshHash(id: string, hash: string | null): Promise<void> {
    const user = await this.findById(id);
    if (user) user.refreshHash = hash;
  }
}
