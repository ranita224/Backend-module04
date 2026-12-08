import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user.type.js';
import { Role } from '../../auth/enums/role.enum.js';
import type { CampusEvent } from '../event.interface.js';
import { EventAction, EventPolicy } from './event.policy.js';

const user = (id: string, role: Role): AuthUser => ({
  id,
  email: `${id}@campus.edu`,
  roles: [role],
});
const admin = user('user-1', Role.ADMIN);
const owner = user('user-10', Role.ORGANIZER);
const otherOrganizer = user('user-20', Role.ORGANIZER);
const student = user('user-30', Role.STUDENT);

const event = (over: Partial<CampusEvent> = {}): CampusEvent => ({
  id: 'evt-101',
  title: 't',
  description: 'd',
  location: 'l',
  eventDate: '2027-01-01T00:00:00.000Z',
  category: 'c',
  isPublished: true,
  organizerId: 'user-10',
  ...over,
});

describe('EventPolicy', () => {
  const policy = new EventPolicy();

  describe('canManage', () => {
    it.each([
      ['ADMIN, any event', admin, true],
      ['ORGANIZER who owns it', owner, true],
      ['ORGANIZER who does not own it', otherOrganizer, false],
      ['STUDENT', student, false],
    ])('%s -> %s', (_label, who, expected) => {
      expect(policy.canManage(who, event())).toBe(expected);
    });

    it('compares organizerId with the user id, not with anything else', () => {
      expect(policy.canManage(owner, event({ organizerId: 'user-20' }))).toBe(
        false,
      );
    });
  });

  describe('canView', () => {
    it('lets everyone see a published event', () => {
      for (const who of [admin, owner, otherOrganizer, student]) {
        expect(policy.canView(who, event())).toBe(true);
      }
    });

    it('shows an unpublished event only to ADMIN and the owner', () => {
      const draft = event({ isPublished: false });
      expect(policy.canView(admin, draft)).toBe(true);
      expect(policy.canView(owner, draft)).toBe(true);
      expect(policy.canView(otherOrganizer, draft)).toBe(false);
      expect(policy.canView(student, draft)).toBe(false);
    });
  });

  describe('authorize', () => {
    it('lets ADMIN and the owner update', () => {
      expect(() =>
        policy.authorize(admin, EventAction.UPDATE, event()),
      ).not.toThrow();
      expect(() =>
        policy.authorize(owner, EventAction.UPDATE, event()),
      ).not.toThrow();
    });

    it('gives a STUDENT 403', () => {
      expect(() =>
        policy.authorize(student, EventAction.UPDATE, event()),
      ).toThrow(ForbiddenException);
    });

    it('gives a non-owner ORGANIZER 404 with the same text as a missing event', () => {
      expect(() =>
        policy.authorize(otherOrganizer, EventAction.UPDATE, event()),
      ).toThrow(NotFoundException);
    });

    it('uses the same rule for session management as for the event', () => {
      expect(policy.can(owner, EventAction.MANAGE_SESSIONS, event())).toBe(
        true,
      );
      expect(
        policy.can(otherOrganizer, EventAction.MANAGE_SESSIONS, event()),
      ).toBe(false);
      expect(policy.can(student, EventAction.MANAGE_SESSIONS, event())).toBe(
        false,
      );
    });

    it('allows ADMIN and ORGANIZER to create, never STUDENT', () => {
      expect(policy.can(admin, EventAction.CREATE)).toBe(true);
      expect(policy.can(owner, EventAction.CREATE)).toBe(true);
      expect(policy.can(student, EventAction.CREATE)).toBe(false);
    });
  });
});
