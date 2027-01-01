import { roleRights } from './roles';

describe('attendance tracking permissions', () => {
  test.each(['admin', 'aqsd', 'master'])('%s can view and manage attendance tracking', (role) => {
    expect(roleRights.get(role)).toEqual(expect.arrayContaining(['viewAttendanceTracking', 'manageAttendanceTracking']));
  });

  test.each(['teacher', 'student'])('%s cannot access staff attendance tracking', (role) => {
    expect(roleRights.get(role)).not.toEqual(expect.arrayContaining(['viewAttendanceTracking', 'manageAttendanceTracking']));
  });
});
