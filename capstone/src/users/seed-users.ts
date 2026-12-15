import { Role } from '../auth/enums/role.enum.js';

/** Fixed ids so seeded events can reference the seeded organizer. Demo only, see SEED_DEMO_DATA. */
export const SEED_USERS = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'admin@campus.edu',
    fullName: 'Ada Admin',
    role: Role.ADMIN,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    email: 'organizer@campus.edu',
    fullName: 'Omar Organizer',
    role: Role.ORGANIZER,
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    email: 'organizer2@campus.edu',
    fullName: 'Olivia Organizer',
    role: Role.ORGANIZER,
  },
  {
    id: '44444444-4444-4444-8444-444444444444',
    email: 'student@campus.edu',
    fullName: 'Sara Student',
    role: Role.STUDENT,
  },
] as const;

export const SEED_ORGANIZER_ID = SEED_USERS[1].id;
