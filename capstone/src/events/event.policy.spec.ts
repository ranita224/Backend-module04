import { AuthUser } from '../auth/auth-user.type.js';
import { Role } from '../auth/enums/role.enum.js';
import { EventPolicy } from './event.policy.js';
import { CampusEvent, EventCategory, EventStatus } from './event.types.js';

const user = (id: string, role: Role): AuthUser => ({
  id,
  email: `${id}@x.edu`,
  role,
});
const event = (status: EventStatus, organizerId = 'owner'): CampusEvent => ({
  id: 'e1',
  title: 't',
  description: 'd',
  category: EventCategory.ARTS,
  location: 'l',
  startsAt: new Date().toISOString(),
  capacity: 1,
  seatsTaken: 0,
  status,
  organizerId,
  hasPoster: false,
  createdAt: '',
  updatedAt: '',
});

describe('EventPolicy', () => {
  const policy = new EventPolicy();
  const admin = user('a', Role.ADMIN);
  const owner = user('owner', Role.ORGANIZER);
  const otherOrganizer = user('o2', Role.ORGANIZER);
  const student = user('s', Role.STUDENT);

  describe('canView', () => {
    it.each([EventStatus.PUBLISHED, EventStatus.CANCELLED])(
      'everyone sees %s events',
      (status) => {
        for (const u of [admin, owner, otherOrganizer, student]) {
          expect(policy.canView(u, event(status))).toBe(true);
        }
      },
    );

    it('drafts are visible only to the owner and admins', () => {
      const draft = event(EventStatus.DRAFT);
      expect(policy.canView(owner, draft)).toBe(true);
      expect(policy.canView(admin, draft)).toBe(true);
      expect(policy.canView(otherOrganizer, draft)).toBe(false);
      expect(policy.canView(student, draft)).toBe(false);
    });

    it('a student whose id equals the organizerId still cannot see a draft (role matters)', () => {
      expect(
        policy.canView(user('owner', Role.STUDENT), event(EventStatus.DRAFT)),
      ).toBe(false);
    });
  });

  describe('canManage', () => {
    it('admin manages everything, organizers only their own, students nothing', () => {
      const e = event(EventStatus.PUBLISHED);
      expect(policy.canManage(admin, e)).toBe(true);
      expect(policy.canManage(owner, e)).toBe(true);
      expect(policy.canManage(otherOrganizer, e)).toBe(false);
      expect(policy.canManage(student, e)).toBe(false);
      expect(policy.canManage(user('owner', Role.STUDENT), e)).toBe(false);
    });
  });
  describe('visibleSql (SQL twin of canView)', () => {
    it('admins see everything, with no parameters', () => {
      const params: unknown[] = [];
      expect(policy.visibleSql(admin, params)).toBe('TRUE');
      expect(params).toEqual([]);
    });

    it('organizers see non-drafts plus their own drafts (id passed as a parameter)', () => {
      const params: unknown[] = ['earlier-param'];
      const sql = policy.visibleSql(owner, params);
      expect(sql).toContain("status <> 'draft'");
      expect(sql).toContain('organizer_id = $2');
      expect(params).toEqual(['earlier-param', 'owner']);
    });

    it('students see only non-drafts and the user id never appears in the SQL text', () => {
      const params: unknown[] = [];
      const sql = policy.visibleSql(user('s1', Role.STUDENT), params, 'e.');
      expect(sql).toBe("e.status <> 'draft'");
      expect(params).toEqual([]);
    });
  });
});
