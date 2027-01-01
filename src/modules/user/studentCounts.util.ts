import type { FeeProfileStatus } from '../studentFee/studentFee.util';
import { extractBranchFromRollNumber } from './rollNumber.util';

export interface StudentCountRow {
  rollNumber?: string | null;
  isActive?: boolean;
  feeProfileStatus: FeeProfileStatus;
}

export interface StudentCountFilters {
  branch?: string;
  isActive?: boolean;
  feeStatus?: FeeProfileStatus;
}

export interface StudentCountsResult {
  total: number;
  totalAllBranches: number;
  byAccountStatus: { active: number; inactive: number };
  byFeeStatus: Record<FeeProfileStatus, number> | null;
  byBranch: Record<string, number>;
}

export const parseStudentIsActiveFilter = (value: unknown): boolean | undefined => {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
};

export function calculateStudentCounts(
  rows: StudentCountRow[],
  filters: StudentCountFilters,
  visibleBranches: string[],
  includeFeeStatus: boolean,
): StudentCountsResult {
  const matchesBranch = (row: StudentCountRow) =>
    !filters.branch || extractBranchFromRollNumber(row.rollNumber ?? '') === filters.branch;
  const matchesActive = (row: StudentCountRow) =>
    filters.isActive == null || row.isActive === filters.isActive;
  const matchesFeeStatus = (row: StudentCountRow) =>
    !filters.feeStatus || row.feeProfileStatus === filters.feeStatus;

  const rowsWithOtherFilters = rows.filter((row) => matchesActive(row) && matchesFeeStatus(row));
  const branchRows = rows.filter(
    (row) => matchesBranch(row) && matchesFeeStatus(row),
  );
  const feeRows = rows.filter((row) => matchesBranch(row) && matchesActive(row));

  const byBranch = Object.fromEntries(
    visibleBranches.map((branch) => [
      branch,
      rowsWithOtherFilters.filter(
        (row) => extractBranchFromRollNumber(row.rollNumber ?? '') === branch,
      ).length,
    ]),
  );

  const byFeeStatus = includeFeeStatus
    ? {
        expired: feeRows.filter((row) => row.feeProfileStatus === 'expired').length,
        expiring: feeRows.filter((row) => row.feeProfileStatus === 'expiring').length,
        active: feeRows.filter((row) => row.feeProfileStatus === 'active').length,
        upcoming: feeRows.filter((row) => row.feeProfileStatus === 'upcoming').length,
        none: feeRows.filter((row) => row.feeProfileStatus === 'none').length,
      }
    : null;

  return {
    total: rowsWithOtherFilters.filter(matchesBranch).length,
    totalAllBranches: rowsWithOtherFilters.length,
    byAccountStatus: {
      active: branchRows.filter((row) => row.isActive === true).length,
      inactive: branchRows.filter((row) => row.isActive === false).length,
    },
    byFeeStatus,
    byBranch,
  };
}
