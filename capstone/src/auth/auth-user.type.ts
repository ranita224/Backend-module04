import type { Role } from './enums/role.enum.js';

/** What guards and handlers see as `request.user` (built from the DB user, not trusted from the token). */
export interface AuthUser {
  id: string;
  email: string;
  role: Role;
}
