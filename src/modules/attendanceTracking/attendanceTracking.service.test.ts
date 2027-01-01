import { getAttendanceUpdateStatus } from './attendanceTracking.service';

const sessionAt = (submittedAt: string | null, expectedStudents = 1, markedStudents = 1) => ({
  submittedAt,
  scheduledDate: '2026-12-31',
  scheduledEndTime: '18:00',
  expectedStudents,
  markedStudents,
});

describe('attendance update timing', () => {
  test('counts submissions through scheduled class end as on time', () => {
    expect(getAttendanceUpdateStatus(sessionAt('2026-12-31T11:15:00.000Z'), 60)).toBe('on-time');
    expect(getAttendanceUpdateStatus(sessionAt('2026-12-31T12:30:00.000Z'), 60)).toBe('on-time');
  });

  test('uses the configured grace window to distinguish post-class and delayed updates', () => {
    expect(getAttendanceUpdateStatus(sessionAt('2026-12-31T13:30:00.000Z'), 60)).toBe('post-class');
    expect(getAttendanceUpdateStatus(sessionAt('2026-12-31T13:30:01.000Z'), 60)).toBe('delayed');
  });

  test('keeps incomplete attendance pending even if there is a timestamp', () => {
    expect(getAttendanceUpdateStatus(sessionAt('2026-12-31T13:00:00.000Z', 2, 1), 60)).toBe('pending');
    expect(getAttendanceUpdateStatus(sessionAt(null, 2, 1), 60)).toBe('pending');
  });

  test('distinguishes existing attendance without an auditable submission timestamp', () => {
    expect(getAttendanceUpdateStatus(sessionAt(null, 2, 2), 60)).toBe('untracked');
  });
});
