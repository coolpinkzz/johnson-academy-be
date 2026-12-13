import { describe, expect, test } from '@jest/globals';
import mongoose from 'mongoose';
import { isInactiveStudent, omitInactiveStudents, shouldHideInactiveStudents } from './classes.util';

const id = () => new mongoose.Types.ObjectId();

describe('shouldHideInactiveStudents', () => {
  test.each([
    ['teacher', true],
    ['student', true],
    [undefined, true],
    ['admin', false],
    ['aqsd', false],
    ['master', false],
  ])('viewer %s -> %s', (role, expected) => {
    expect(shouldHideInactiveStudents(role)).toBe(expected);
  });
});

describe('isInactiveStudent', () => {
  test('only flags populated users with isActive === false', () => {
    expect(isInactiveStudent({ isActive: false })).toBe(true);
    expect(isInactiveStudent({ isActive: true })).toBe(false);
    expect(isInactiveStudent({})).toBe(false);
    expect(isInactiveStudent(id())).toBe(false);
    expect(isInactiveStudent(null)).toBe(false);
  });
});

describe('omitInactiveStudents', () => {
  const activeId = id();
  const inactiveId = id();
  const courseId = id();

  test('removes inactive students from students and populated studentsInClass', () => {
    const result = omitInactiveStudents({
      name: 'Guitar A',
      students: [
        { id: activeId.toString(), isActive: true },
        { id: inactiveId.toString(), isActive: false },
      ],
      studentsInClass: [
        { user: { id: activeId.toString(), isActive: true }, course: courseId },
        { user: { id: inactiveId.toString(), isActive: false }, course: courseId },
      ],
    });

    expect(result.students).toEqual([{ id: activeId.toString(), isActive: true }]);
    expect(result.studentsInClass).toHaveLength(1);
    expect(result.name).toBe('Guitar A');
  });

  test('removes studentsInClass entries whose user is only an id, using the populated students list', () => {
    const result = omitInactiveStudents({
      students: [{ id: inactiveId.toString(), isActive: false }],
      studentsInClass: [
        { user: inactiveId, course: courseId },
        { user: activeId, course: courseId },
      ],
    });

    expect(result.studentsInClass).toEqual([{ user: activeId, course: courseId }]);
  });

  test('keeps unpopulated students it cannot classify and does not mutate the input', () => {
    const input = {
      students: [activeId],
      studentsInClass: [{ user: activeId, course: courseId }],
    };
    const result = omitInactiveStudents(input);

    expect(result.students).toEqual([activeId]);
    expect(result.studentsInClass).toHaveLength(1);
    expect(result).not.toBe(input);
  });

  test('uses toJSON for documents', () => {
    const doc = {
      toJSON: () => ({ id: 'c1', students: [{ id: 's1', isActive: false }], studentsInClass: [] }),
    };
    const result = omitInactiveStudents(doc) as unknown as { id: string; students: unknown[] };

    expect(result.id).toBe('c1');
    expect(result.students).toEqual([]);
  });
});
