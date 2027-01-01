import httpStatus from 'http-status';
import { Request, Response } from 'express';
import mongoose from 'mongoose';
import catchAsync from '../utils/catchAsync';
import ApiError from '../errors/ApiError';
import pick from '../utils/pick';
import { IOptions } from '../paginate/paginate';
import * as userService from './user.service';
import { roleRights, staffRoles } from '../../config/roles';
import { studentFeeService } from '../studentFee';
import { FEE_PROFILE_STATUSES, type FeeProfileStatus } from '../studentFee/studentFee.util';
import {
  BRANCH_QUERY_VALUES,
  canAccessStudentRollNumber,
  resolveStudentBranchScope,
} from './rollNumber.util';
import { IUserDoc } from './user.interfaces';
import { calculateStudentCounts, parseStudentIsActiveFilter, StudentCountRow } from './studentCounts.util';

const isStaffRole = (role: unknown): role is (typeof staffRoles)[number] =>
  typeof role === 'string' && (staffRoles as readonly string[]).includes(role);

const canReadStudentFees = (role: string | undefined): boolean =>
  role != null && (roleRights.get(role)?.includes('getStudentFees') ?? false);

const isJsonSerializable = (user: unknown): user is { toJSON: () => unknown } =>
  user != null &&
  typeof user === 'object' &&
  'toJSON' in user &&
  typeof (user as { toJSON?: unknown }).toJSON === 'function';

const toPlainUser = (user: unknown): Record<string, unknown> => {
  if (isJsonSerializable(user)) {
    const plain = user.toJSON();
    if (plain != null && typeof plain === 'object') return plain as Record<string, unknown>;
  }
  if (user != null && typeof user === 'object') return { ...(user as Record<string, unknown>) };
  return {};
};

const readUserId = (user: Record<string, unknown>): string | undefined => {
  if (typeof user['id'] === 'string') return user['id'];
  const rawId = user['_id'];
  if (typeof rawId === 'string') return rawId;
  if (rawId != null && typeof rawId === 'object' && 'toString' in rawId && typeof rawId.toString === 'function') {
    return rawId.toString();
  }
  return undefined;
};

const STUDENT_PROFILE_FIELDS = [
  'name',
  'phoneNumber',
  'profilePicture',
  'dateOfBirth',
  'occupation',
  'whatsappNumber',
  'gender',
  'address',
  'referralSource',
  'referralSourceOther',
  'emergencyContact',
];

const assertCanViewStudent = (actor: IUserDoc | undefined, rollNumber?: string | null) => {
  if (!actor) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate');
  }
  if (!canAccessStudentRollNumber(actor, rollNumber)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You do not have access to this student branch');
  }
};

/**
 * Who may activate/deactivate whom:
 * - only staff (admin / aqsd / master), never on their own account
 * - students: only within the actor's branch access
 * - other staff accounts: master only
 */
const assertCanChangeActiveStatus = (actor: IUserDoc | undefined, target: IUserDoc): void => {
  if (!actor) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate');
  }
  if (!isStaffRole(actor.role)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only staff can change account status');
  }
  if (actor._id.equals(target._id)) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'You cannot change the status of your own account');
  }
  if (target.role === 'student') {
    assertCanViewStudent(actor, target.rollNumber);
    return;
  }
  if (isStaffRole(target.role) && actor.role !== 'master') {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only master can change the status of staff accounts');
  }
};

const applyStudentBranchAccess = (req: Request, filter: Record<string, any>) => {
  if (filter['role'] !== 'student') {
    return;
  }

  const requestedBranch = filter['branch'] != null ? String(filter['branch']) : undefined;
  delete filter['branch'];

  const scope = resolveStudentBranchScope(
    {
      role: req.user?.role,
      ...(req.user?.branchAccess != null ? { branchAccess: req.user.branchAccess } : {}),
    },
    requestedBranch
  );

  if (scope.type === 'none') {
    if (requestedBranch) {
      throw new ApiError(httpStatus.FORBIDDEN, 'You do not have access to this branch');
    }
    filter['branchIn'] = [];
    return;
  }

  if (scope.type === 'branches') {
    filter['branchIn'] = scope.branches;
  }
};

export const createUser = catchAsync(async (req: Request, res: Response) => {
  if (isStaffRole(req.body.role) && req.user?.role !== 'master') {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only master can create admin, aqsd, or master users');
  }

  const user = await userService.createUser(req.body);
  res.status(httpStatus.CREATED).send(user);
});

export const getUsers = catchAsync(async (req: Request, res: Response) => {
  const filter = pick(req.query, ['name', 'role', 'rollNumber', 'branch', 'isActive']);
  applyStudentBranchAccess(req, filter);
  const feeStatusQuery = req.query['feeStatus'];
  const feeStatusFilter = typeof feeStatusQuery === 'string' ? feeStatusQuery : undefined;
  if (feeStatusFilter && !canReadStudentFees(req.user?.role)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You do not have access to student fee data');
  }
  if (feeStatusFilter && filter['role'] !== 'student') {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Fee status filtering is only available for students');
  }

  let feeStatuses: Map<string, FeeProfileStatus> | undefined;
  if (feeStatusFilter) {
    const candidates = await userService.getStudentCountCandidates(filter);
    feeStatuses = await studentFeeService.getFeeProfileStatusByStudent(
      candidates.map((student) => student._id)
    );
    filter['_id'] = {
      $in: candidates
        .filter((student) => (feeStatuses?.get(student._id.toString()) ?? 'none') === feeStatusFilter)
        .map((student) => student._id),
    };
  }

  const options: IOptions = pick(req.query, ['sortBy', 'limit', 'page', 'projectBy']);
  const result = await userService.queryUsers(filter, options);

  if (filter['role'] === 'student' && canReadStudentFees(req.user?.role) && result.results.length > 0) {
    const users = result.results.map(toPlainUser);
    const studentIds = users.flatMap((user) => {
      const id = readUserId(user);
      return id && mongoose.Types.ObjectId.isValid(id) ? [new mongoose.Types.ObjectId(id)] : [];
    });
    const resultStatuses =
      feeStatuses ?? (await studentFeeService.getFeeProfileStatusByStudent(studentIds));
    result.results = users.map((user) => {
      const id = readUserId(user);
      return { ...user, feeProfileStatus: id ? (resultStatuses.get(id) ?? 'none') : 'none' };
    }) as unknown as typeof result.results;
  }

  res.send(result);
});

export const getStudentCounts = catchAsync(async (req: Request, res: Response) => {
  const actor = req.user;
  const requestedBranch = typeof req.query['branch'] === 'string' ? req.query['branch'] : undefined;
  const requestedScope = resolveStudentBranchScope(
    {
      role: actor?.role,
      ...(actor?.branchAccess != null ? { branchAccess: actor.branchAccess } : {}),
    },
    requestedBranch
  );
  if (requestedBranch && requestedScope.type === 'none') {
    throw new ApiError(httpStatus.FORBIDDEN, 'You do not have access to this student branch');
  }

  const actorScope = resolveStudentBranchScope({
    role: actor?.role,
    ...(actor?.branchAccess != null ? { branchAccess: actor.branchAccess } : {}),
  });
  const visibleBranches =
    actorScope.type === 'all'
      ? BRANCH_QUERY_VALUES
      : actorScope.type === 'branches'
        ? actorScope.branches
        : [];
  const filter = {
    role: 'student',
    ...pick(req.query, ['name', 'rollNumber']),
    ...(actorScope.type === 'none'
      ? { branchIn: [] }
      : actorScope.type === 'branches'
        ? { branchIn: actorScope.branches }
        : {}),
  };
  const candidates = await userService.getStudentCountCandidates(filter);

  const canReadFees = canReadStudentFees(actor?.role);
  const feeStatusQuery = req.query['feeStatus'];
  const requestedFeeStatus =
    typeof feeStatusQuery === 'string'
      ? FEE_PROFILE_STATUSES.find((status) => status === feeStatusQuery)
      : undefined;
  if (feeStatusQuery != null && !canReadFees) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You do not have access to student fee data');
  }

  const feeStatuses = canReadFees
    ? await studentFeeService.getFeeProfileStatusByStudent(candidates.map((student) => student._id))
    : new Map<string, FeeProfileStatus>();
  const rows: StudentCountRow[] = candidates.map((student) => ({
    ...(student.rollNumber !== undefined ? { rollNumber: student.rollNumber } : {}),
    ...(student.isActive !== undefined ? { isActive: student.isActive } : {}),
    feeProfileStatus: feeStatuses.get(student._id.toString()) ?? 'none',
  }));
  const isActive = parseStudentIsActiveFilter(req.query['isActive']);

  res.send(
    calculateStudentCounts(
      rows,
      {
        ...(requestedBranch ? { branch: requestedBranch } : {}),
        ...(isActive != null ? { isActive } : {}),
        ...(requestedFeeStatus ? { feeStatus: requestedFeeStatus } : {}),
      },
      visibleBranches,
      canReadFees
    )
  );
});

export const getUser = catchAsync(async (req: Request, res: Response) => {
  if (typeof req.params['userId'] === 'string') {
    const user = await userService.getUserById(new mongoose.Types.ObjectId(req.params['userId']));
    if (!user) {
      throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
    }
    if (user.role === 'student') {
      assertCanViewStudent(req.user, user.rollNumber);
    }
    res.send(user);
  }
});

export const updateUser = catchAsync(async (req: Request, res: Response) => {
  if (typeof req.params['userId'] !== 'string') {
    return;
  }

  const targetUserId = new mongoose.Types.ObjectId(req.params['userId']);
  const actor = req.user;

  if (actor?.role === 'student') {
    if (!actor._id.equals(targetUserId)) {
      throw new ApiError(httpStatus.FORBIDDEN, 'You can only update your own profile');
    }
    req.body = pick(req.body, STUDENT_PROFILE_FIELDS);
  }

  if (req.body.role !== undefined) {
    if (actor?.role !== 'master') {
      throw new ApiError(httpStatus.FORBIDDEN, 'Only master can change staff roles');
    }
    if (!isStaffRole(req.body.role)) {
      throw new ApiError(httpStatus.BAD_REQUEST, 'Role must be admin, aqsd, or master');
    }
    if (actor._id.equals(targetUserId) && req.body.role !== 'master') {
      throw new ApiError(httpStatus.BAD_REQUEST, 'You cannot change your own master role');
    }
  }

  if (req.body.branchAccess !== undefined && actor?.role !== 'master') {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only master can update branch access');
  }

  // Account status is never written as a plain field: it must go through the status service so
  // sessions are revoked and the change is audited.
  const { isActive, ...profileChanges } = req.body;
  if (isActive !== undefined) {
    const target = await userService.getUserById(targetUserId);
    if (!target) {
      throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
    }
    if ((target.isActive !== false) !== isActive) {
      assertCanChangeActiveStatus(actor, target);
      await userService.setUserActiveStatus(targetUserId, { isActive, actorId: actor._id });
    }
  }

  const user =
    Object.keys(profileChanges).length > 0
      ? await userService.updateUserById(targetUserId, profileChanges)
      : await userService.getUserById(targetUserId);
  res.send(user);
});

const assertCanUpdateProfilePicture = async (actor: IUserDoc | undefined, targetUserId: mongoose.Types.ObjectId) => {
  if (!actor) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate');
  }

  if (actor._id.equals(targetUserId)) {
    return;
  }

  if (!isStaffRole(actor.role) && actor.role !== 'teacher') {
    throw new ApiError(httpStatus.FORBIDDEN, 'You can only update your own profile picture');
  }

  const targetUser = await userService.getUserById(targetUserId);
  if (!targetUser) {
    throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  }

  if (actor.role === 'teacher' && targetUser.role !== 'student') {
    throw new ApiError(httpStatus.FORBIDDEN, 'Teachers can only update student profile pictures');
  }

  if (targetUser.role === 'student') {
    assertCanViewStudent(actor, targetUser.rollNumber);
  }
};

export const updateProfilePicture = catchAsync(async (req: Request, res: Response) => {
  if (typeof req.params['userId'] !== 'string') {
    return;
  }

  if (!req.file) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'No file uploaded');
  }

  const targetUserId = new mongoose.Types.ObjectId(req.params['userId']);
  await assertCanUpdateProfilePicture(req.user, targetUserId);

  const user = await userService.updateProfilePictureById(targetUserId, req.file);
  res.send(user);
});

const assertCanCompleteProfileCard = async (actor: IUserDoc | undefined, targetUserId: mongoose.Types.ObjectId) => {
  if (!actor) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate');
  }

  if (actor._id.equals(targetUserId)) {
    return;
  }

  if (!isStaffRole(actor.role)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You can only update your own profile card');
  }

  const targetUser = await userService.getUserById(targetUserId);
  if (!targetUser) {
    throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  }

  if (targetUser.role === 'student') {
    assertCanViewStudent(actor, targetUser.rollNumber);
  }
};

export const completeProfileCard = catchAsync(async (req: Request, res: Response) => {
  if (typeof req.params['userId'] !== 'string') {
    return;
  }

  const targetUserId = new mongoose.Types.ObjectId(req.params['userId']);
  await assertCanCompleteProfileCard(req.user, targetUserId);

  const user = await userService.completeStudentProfileCard(targetUserId, {
    motherName: req.body.motherName,
    fatherName: req.body.fatherName,
    guardians: req.body.guardians,
  });
  res.send(user);
});

const changeStudentActiveStatus = async (req: Request, res: Response, isActive: boolean) => {
  const userId = req.params['userId'];
  if (typeof userId !== 'string') {
    return;
  }

  const targetUserId = new mongoose.Types.ObjectId(userId);
  const target = await userService.getUserById(targetUserId);
  if (!target) {
    throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  }
  // The status service is role-agnostic; this endpoint is deliberately limited to students.
  if (target.role !== 'student') {
    throw new ApiError(httpStatus.BAD_REQUEST, 'User must be a student');
  }
  assertCanChangeActiveStatus(req.user, target);

  const student = await userService.setUserActiveStatus(targetUserId, {
    isActive,
    actorId: req.user._id,
    reason: req.body?.reason,
  });
  res.send(student);
};

export const deactivateStudent = catchAsync((req: Request, res: Response) => changeStudentActiveStatus(req, res, false));

export const activateStudent = catchAsync((req: Request, res: Response) => changeStudentActiveStatus(req, res, true));

/**
 * Delete user with cascade deletion
 * This will delete the user and all related records in other collections
 * including: StudentProgress, StudentAttendance, MRT, Token, and remove from Classes
 */
export const deleteUser = catchAsync(async (req: Request, res: Response) => {
  if (typeof req.params['userId'] === 'string') {
    await userService.deleteUserById(new mongoose.Types.ObjectId(req.params['userId']));
    res.status(httpStatus.NO_CONTENT).send();
  }
});

export const getUsersByRole = catchAsync(async (req: Request, res: Response) => {
  const { role } = req.query;
  if (typeof role === 'string') {
    const users = await userService.getUsersByRole(role);
    res.send(users);
  }
});

export const getStudentsByGradeLevel = catchAsync(async (req: Request, res: Response) => {
  const { gradeLevel } = req.query;
  if (typeof gradeLevel === 'string') {
    const students = await userService.getStudentsByGradeLevel(gradeLevel);
    res.send(students);
  }
});

export const getTeachersByDepartment = catchAsync(async (req: Request, res: Response) => {
  const { department } = req.query;
  if (typeof department === 'string') {
    const teachers = await userService.getTeachersByDepartment(department);
    res.send(teachers);
  }
});

export const getUserByStudentId = catchAsync(async (req: Request, res: Response) => {
  const { studentId } = req.params;
  if (typeof studentId === 'string') {
    // Inactive students stay visible to staff (so they can be reactivated) but not to teachers/students
    const user = await userService.getUserByStudentId(studentId, { includeInactive: isStaffRole(req.user?.role) });
    if (!user) {
      throw new ApiError(httpStatus.NOT_FOUND, 'Student not found');
    }
    if (!isStaffRole(req.user?.role)) {
      assertCanViewStudent(req.user, user.rollNumber);
    }
    res.send(user);
  }
});

export const getUserByTeacherId = catchAsync(async (req: Request, res: Response) => {
  const { teacherId } = req.params;
  if (typeof teacherId === 'string') {
    const user = await userService.getUserByTeacherId(teacherId);
    if (!user) {
      throw new ApiError(httpStatus.NOT_FOUND, 'Teacher not found');
    }
    res.send(user);
  }
});
