import { calculateStudentCounts, parseStudentIsActiveFilter, StudentCountRow } from './studentCounts.util';

const row = (
  rollNumber: string,
  isActive: boolean,
  feeProfileStatus: StudentCountRow['feeProfileStatus'],
): StudentCountRow => ({ rollNumber, isActive, feeProfileStatus });

describe('parseStudentIsActiveFilter', () => {
  test('preserves boolean values produced by query validation', () => {
    expect(parseStudentIsActiveFilter(true)).toBe(true);
    expect(parseStudentIsActiveFilter(false)).toBe(false);
  });

  test('accepts string values and leaves an omitted filter unset', () => {
    expect(parseStudentIsActiveFilter('true')).toBe(true);
    expect(parseStudentIsActiveFilter('false')).toBe(false);
    expect(parseStudentIsActiveFilter(undefined)).toBeUndefined();
  });
});

describe('calculateStudentCounts', () => {
  const rows = [
    row('JA/0126/1111', true, 'expired'),
    row('JA/0126/2111', false, 'active'),
    row('JA/0126/2222', true, 'none'),
    row('JA/0126/4111', true, 'upcoming'),
  ];

  test('keeps branch counts filter-aware and computes the selected total', () => {
    const counts = calculateStudentCounts(
      rows,
      { branch: '1', isActive: true, feeStatus: 'expired' },
      ['1', '2', '3', '4'],
      true,
    );

    expect(counts.total).toBe(1);
    expect(counts.totalAllBranches).toBe(1);
    expect(counts.byBranch).toEqual({ '1': 1, '2': 0, '3': 0, '4': 0 });
    expect(counts.byAccountStatus).toEqual({ active: 1, inactive: 0 });
    expect(counts.byFeeStatus).toEqual({
      expired: 1,
      expiring: 0,
      active: 0,
      upcoming: 0,
      none: 0,
    });
  });

  test('applies the boolean false produced by query validation', () => {
    const isActive = parseStudentIsActiveFilter(false);
    if (isActive === undefined) throw new Error('Expected the false account filter to be preserved');
    const counts = calculateStudentCounts(rows, { isActive }, ['1', '2', '3', '4'], true);

    expect(counts.total).toBe(1);
    expect(counts.byBranch).toEqual({ '1': 0, '2': 1, '3': 0, '4': 0 });
    expect(counts.byAccountStatus).toEqual({ active: 3, inactive: 1 });
    expect(counts.byFeeStatus?.active).toBe(1);
  });

  test('returns no fee breakdown when the viewer cannot read fee data', () => {
    const counts = calculateStudentCounts(rows, {}, ['1', '2', '3', '4'], false);

    expect(counts.totalAllBranches).toBe(4);
    expect(counts.byFeeStatus).toBeNull();
  });
});
