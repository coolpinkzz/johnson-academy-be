import httpStatus from 'http-status';
import mongoose from 'mongoose';
import StudentAttendance from './studentAttendance.model';
import ApiError from '../errors/ApiError';
import { IOptions, QueryResult } from '../paginate/paginate';
import User from '../user/user.model';
import { UpdateStudentAttendanceBody, IStudentAttendanceDoc } from './studentAttendance.interfaces';
import { recordAttendanceTrackingUpdate } from '../attendanceTracking/attendanceTracking.service';
import logger from '../logger/logger';

const dateKey = (date: Date): string => date.toISOString().slice(0, 10);

const syncAttendanceTracking = async (change: Parameters<typeof recordAttendanceTrackingUpdate>[0]) => {
  try {
    await recordAttendanceTrackingUpdate(change);
  } catch (error) {
    logger.error(
      `Attendance tracking snapshot sync failed for class ${change.classId} on ${dateKey(change.date)}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
};

/** Ids of deactivated students, whose attendance is hidden from teachers. */
const getInactiveStudentIds = async (): Promise<mongoose.Types.ObjectId[]> =>
  User.find({ role: 'student', isActive: false }).distinct('_id');

const withoutInactiveStudents = async (filter: Record<string, any>): Promise<Record<string, any>> => {
  const inactiveIds = await getInactiveStudentIds();
  return inactiveIds.length === 0 ? filter : { $and: [filter, { studentId: { $nin: inactiveIds } }] };
};

/**
 * Query for student attendance records
 * @param {Object} filter - Mongo filter
 * @param {Object} options - Query options
 * @returns {Promise<QueryResult>}
 */
export const queryStudentAttendance = async (
  filter: Record<string, any>,
  options: IOptions,
  { excludeInactive = false }: { excludeInactive?: boolean } = {}
): Promise<QueryResult> => {
  const scopedFilter = excludeInactive ? await withoutInactiveStudents(filter) : filter;
  const attendance = await StudentAttendance.paginate(scopedFilter, options);
  return attendance;
};

/**
 * Get student attendance by id
 * @param {mongoose.Types.ObjectId} id
 * @returns {Promise<IStudentAttendanceDoc | null>}
 */
export const getStudentAttendanceById = async (id: mongoose.Types.ObjectId): Promise<IStudentAttendanceDoc | null> => {
  return StudentAttendance.findById(id).populate('studentId').populate('classId');
};

/**
 * Get student attendance by studentId and classId
 * @param {mongoose.Types.ObjectId} studentId
 * @param {mongoose.Types.ObjectId} classId
 * @returns {Promise<IStudentAttendanceDoc | null>}
 */
export const getStudentAttendanceByStudentAndClass = async (
  studentId: mongoose.Types.ObjectId,
  classId: mongoose.Types.ObjectId
): Promise<IStudentAttendanceDoc | null> => {
  return StudentAttendance.findOne({ studentId, classId }).populate('studentId').populate('classId');
};

/**
 * Update student attendance by id
 * @param {mongoose.Types.ObjectId} attendanceId
 * @param {UpdateStudentAttendanceBody} updateBody
 * @returns {Promise<IStudentAttendanceDoc | null>}
 */
export const updateStudentAttendanceById = async (
  attendanceId: mongoose.Types.ObjectId,
  updateBody: UpdateStudentAttendanceBody,
  updatedBy?: string
): Promise<IStudentAttendanceDoc | null> => {
  const attendance = await getStudentAttendanceById(attendanceId);
  if (!attendance) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Student attendance record not found');
  }
  const trackedStudentId = new mongoose.Types.ObjectId(String(attendance.studentId._id ?? attendance.studentId));
  const trackedClassId = new mongoose.Types.ObjectId(String(attendance.classId._id ?? attendance.classId));
  const previousStatus = new Map<string, 'present' | 'absent'>();
  attendance.presentDates.forEach((date) => previousStatus.set(dateKey(date), 'present'));
  attendance.absentDates.forEach((date) => previousStatus.set(dateKey(date), 'absent'));
  const nextStatus = new Map<string, 'present' | 'absent'>();
  (updateBody.presentDates ?? attendance.presentDates).forEach((date) => nextStatus.set(dateKey(date), 'present'));
  (updateBody.absentDates ?? attendance.absentDates).forEach((date) => nextStatus.set(dateKey(date), 'absent'));
  const changedDates: { date: Date; status: 'present' | 'absent' | 'cleared'; markedAt: Date }[] = [
    ...new Set([...previousStatus.keys(), ...nextStatus.keys()]),
  ]
    .filter((key) => previousStatus.get(key) !== nextStatus.get(key))
    .map((key) => ({
      date: new Date(`${key}T00:00:00.000Z`),
      status: nextStatus.get(key) ?? 'cleared',
      markedAt: new Date(),
    }));
  attendance.markingHistory = attendance.markingHistory ?? [];
  changedDates.forEach(({ date, status, markedAt }) => {
    attendance.markingHistory?.push({
      date,
      status,
      markedAt,
      ...(updatedBy ? { markedBy: new mongoose.Types.ObjectId(updatedBy) } : {}),
    });
  });
  Object.assign(attendance, updateBody);
  await attendance.save();
  await Promise.all(
    changedDates.map((change) =>
      syncAttendanceTracking({
        classId: trackedClassId,
        studentId: trackedStudentId,
        ...change,
        ...(updatedBy ? { markedBy: updatedBy } : {}),
      })
    )
  );
  return attendance;
};

/**
 * Delete student attendance by id
 * @param {mongoose.Types.ObjectId} attendanceId
 * @returns {Promise<IStudentAttendanceDoc | null>}
 */
export const deleteStudentAttendanceById = async (
  attendanceId: mongoose.Types.ObjectId
): Promise<IStudentAttendanceDoc | null> => {
  const attendance = await getStudentAttendanceById(attendanceId);
  if (!attendance) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Student attendance record not found');
  }
  await attendance.deleteOne();
  return attendance;
};

/**
 * Get all attendance records for a student
 * @param {mongoose.Types.ObjectId} studentId
 * @returns {Promise<IStudentAttendanceDoc[]>}
 */
export const getAttendanceByStudent = async (studentId: mongoose.Types.ObjectId): Promise<IStudentAttendanceDoc[]> => {
  return StudentAttendance.find({ studentId }).populate('studentId').populate('classId');
};

/**
 * Get all attendance records for a class
 * @param {mongoose.Types.ObjectId} classId
 * @returns {Promise<IStudentAttendanceDoc[]>}
 */
export const getAttendanceByClass = async (
  classId: mongoose.Types.ObjectId,
  { excludeInactive = false }: { excludeInactive?: boolean } = {}
): Promise<IStudentAttendanceDoc[]> => {
  const filter = excludeInactive ? await withoutInactiveStudents({ classId }) : { classId };
  return StudentAttendance.find(filter).populate('studentId').populate('classId');
};

/**
 * Mark student attendance as present for a specific date
 * @param {mongoose.Types.ObjectId} attendanceId
 * @param {mongoose.Types.ObjectId} studentId
 * @param {mongoose.Types.ObjectId} classId
 * @param {Date} date
 * @returns {Promise<IStudentAttendanceDoc | null>}
 */
export const markAttendancePresent = async (
  attendanceId: mongoose.Types.ObjectId,
  studentId: mongoose.Types.ObjectId,
  classId: mongoose.Types.ObjectId,
  date: Date,
  markedBy?: string
): Promise<IStudentAttendanceDoc | null> => {
  const attendance = await getStudentAttendanceById(attendanceId);
  if (!attendance) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Student attendance record not found');
  }

  // Verify the attendance record belongs to the specified student and class
  if (
    attendance.studentId._id.toString() !== studentId.toString() ||
    attendance.classId._id.toString() !== classId.toString()
  ) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Attendance record does not match the specified student and class');
  }

  // Check if date is already marked as present
  const isAlreadyPresent = attendance.presentDates.some((presentDate) => dateKey(presentDate) === dateKey(date));

  if (isAlreadyPresent) {
    throw new ApiError(httpStatus.CONFLICT, 'Attendance for this date is already marked as present');
  }

  // Remove from absentDates if it exists there
  attendance.absentDates = attendance.absentDates.filter((absentDate) => dateKey(absentDate) !== dateKey(date));

  // Add to presentDates
  attendance.presentDates.push(date);
  const markedAt = new Date();
  attendance.markingHistory = attendance.markingHistory ?? [];
  attendance.markingHistory.push({
    date,
    status: 'present',
    markedAt,
    ...(markedBy ? { markedBy: new mongoose.Types.ObjectId(markedBy) } : {}),
  });

  // Update lastDate
  attendance.lastDate = date;

  await attendance.save();
  await syncAttendanceTracking({
    classId,
    studentId,
    date,
    status: 'present',
    markedAt,
    ...(markedBy ? { markedBy } : {}),
  });
  return attendance;
};

/**
 * Mark student attendance as absent for a specific date
 * @param {mongoose.Types.ObjectId} attendanceId
 * @param {mongoose.Types.ObjectId} studentId
 * @param {mongoose.Types.ObjectId} classId
 * @param {Date} date
 * @returns {Promise<IStudentAttendanceDoc | null>}
 */
export const markAttendanceAbsent = async (
  attendanceId: mongoose.Types.ObjectId,
  studentId: mongoose.Types.ObjectId,
  classId: mongoose.Types.ObjectId,
  date: Date,
  markedBy?: string
): Promise<IStudentAttendanceDoc | null> => {
  const attendance = await getStudentAttendanceById(attendanceId);
  if (!attendance) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Student attendance record not found');
  }
  // Verify the attendance record belongs to the specified student and class
  if (
    attendance.studentId._id.toString() !== studentId.toString() ||
    attendance.classId._id.toString() !== classId.toString()
  ) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Attendance record does not match the specified student and class');
  }

  // Check if date is already marked as absent
  const isAlreadyAbsent = attendance.absentDates.some((absentDate) => dateKey(absentDate) === dateKey(date));

  if (isAlreadyAbsent) {
    throw new ApiError(httpStatus.CONFLICT, 'Attendance for this date is already marked as absent');
  }

  // Remove from presentDates if it exists there
  attendance.presentDates = attendance.presentDates.filter((presentDate) => dateKey(presentDate) !== dateKey(date));

  // Add to absentDates
  attendance.absentDates.push(date);
  const markedAt = new Date();
  attendance.markingHistory = attendance.markingHistory ?? [];
  attendance.markingHistory.push({
    date,
    status: 'absent',
    markedAt,
    ...(markedBy ? { markedBy: new mongoose.Types.ObjectId(markedBy) } : {}),
  });

  // Update lastDate
  attendance.lastDate = date;

  await attendance.save();
  await syncAttendanceTracking({
    classId,
    studentId,
    date,
    status: 'absent',
    markedAt,
    ...(markedBy ? { markedBy } : {}),
  });
  return attendance;
};

/**
 * Clear student attendance for a specific date (remove from present and absent)
 * @param {mongoose.Types.ObjectId} attendanceId
 * @param {mongoose.Types.ObjectId} studentId
 * @param {mongoose.Types.ObjectId} classId
 * @param {Date} date
 * @returns {Promise<IStudentAttendanceDoc | null>}
 */
export const clearAttendanceForDate = async (
  attendanceId: mongoose.Types.ObjectId,
  studentId: mongoose.Types.ObjectId,
  classId: mongoose.Types.ObjectId,
  date: Date,
  markedBy?: string
): Promise<IStudentAttendanceDoc | null> => {
  const attendance = await getStudentAttendanceById(attendanceId);
  if (!attendance) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Student attendance record not found');
  }

  if (
    attendance.studentId._id.toString() !== studentId.toString() ||
    attendance.classId._id.toString() !== classId.toString()
  ) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Attendance record does not match the specified student and class');
  }

  const isPresent = attendance.presentDates.some((presentDate) => dateKey(presentDate) === dateKey(date));
  const isAbsent = attendance.absentDates.some((absentDate) => dateKey(absentDate) === dateKey(date));

  if (!isPresent && !isAbsent) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'No attendance marked for this date to clear');
  }

  attendance.presentDates = attendance.presentDates.filter((presentDate) => dateKey(presentDate) !== dateKey(date));
  attendance.absentDates = attendance.absentDates.filter((absentDate) => dateKey(absentDate) !== dateKey(date));
  const markedAt = new Date();
  attendance.markingHistory = attendance.markingHistory ?? [];
  attendance.markingHistory.push({
    date,
    status: 'cleared',
    markedAt,
    ...(markedBy ? { markedBy: new mongoose.Types.ObjectId(markedBy) } : {}),
  });

  const remainingDates = [...attendance.presentDates, ...attendance.absentDates];
  if (remainingDates.length === 0) {
    attendance.set('lastDate', undefined);
  } else {
    attendance.lastDate = new Date(Math.max(...remainingDates.map((d) => d.getTime())));
  }

  await attendance.save();
  await syncAttendanceTracking({
    classId,
    studentId,
    date,
    status: 'cleared',
    markedAt,
    ...(markedBy ? { markedBy } : {}),
  });
  return attendance;
};
