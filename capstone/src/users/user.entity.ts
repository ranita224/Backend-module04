import type { Role } from '../auth/enums/role.enum.js';

export interface User {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  passwordHash: string;
  /** sha256 of the current refresh token, or null when logged out. */
  refreshTokenHash: string | null;
  createdAt: string;
}

/** The only shape of a user that may leave the service layer. */
export type PublicUser = Omit<User, 'passwordHash' | 'refreshTokenHash'>;

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    createdAt: user.createdAt,
  };
}
