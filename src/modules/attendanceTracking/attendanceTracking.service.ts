import httpStatus from 'http-status';
import mongoose from 'mongoose';
import Classes from '../classes/classes.model';
import Course from '../course/course.model';
import StudentAttendance from '../studentAttendance/studentAttendance.model';
import User from '../user/user.model';
import ApiError from '../errors/ApiError';
import { resolveStudentBranchScope } from '../user/rollNumber.util';
import {
  AttendanceMarkStatus,
  AttendanceTrackingDashboard,
  AttendanceTrackingQuery,
  AttendanceTrackingSessionRow,
  AttendanceUpdateStatus,
  AttendanceTeacherSummary,
} from './attendanceTracking.interfaces';
import {
  AttendanceTrackingSession as SessionModel,
  AttendanceTrackingSettings as SettingsModel,
} from './attendanceTracking.model';

const DEFAULT_GRACE_PERIOD_MINUTES = 60;
const MAX_RANGE_DAYS = 180;
const IST_OFFSET_MINUTES = 330;
const dateKey = (date: Date): string => date.toISOString().slice(0, 10);
const toDate = (key: string): Date => new Date(`${key}T00:00:00.000Z`);
const getWeekday = (key: string): number => toDate(key).getUTCDay();
const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const getSettings = async () => {
  const settings = await SettingsModel.findById('attendance-update-window').lean();
  return { gracePeriodMinutes: settings?.gracePeriodMinutes ?? DEFAULT_GRACE_PERIOD_MINUTES };
};

const formatSubject = async (classDoc: {
  courseId?: mongoose.Types.ObjectId;
  studentsInClass?: { course: mongoose.Types.ObjectId }[];
}): Promise<string> => {
  const courseIds = new Set<string>();
  if (classDoc.courseId) courseIds.add(String(classDoc.courseId));
  (classDoc.studentsInClass ?? []).forEach((entry) => courseIds.add(String(entry.course)));
  if (courseIds.size === 0) return 'Unspecified';
  const courses = await Course.find({ _id: { $in: [...courseIds] } })
    .select({ name: 1 })
    .lean();
  return (
    courses
      .map((course) => course.name)
      .filter(Boolean)
      .sort()
      .join(', ') || 'Unspecified'
  );
};

const assignedTeacherIds = (classDoc: {
  teachers?: mongoose.Types.ObjectId[];
  teacherId?: mongoose.Types.ObjectId;
}): mongoose.Types.ObjectId[] => {
  const ids = new Set<string>();
  (classDoc.teachers ?? []).forEach((id) => ids.add(String(id)));
  if (classDoc.teacherId) ids.add(String(classDoc.teacherId));
  return [...ids].map((id) => new mongoose.Types.ObjectId(id));
};

export const recordAttendanceTrackingUpdate = async ({
  classId,
  studentId,
  date,
  status,
  markedAt,
  markedBy,
}: {
  classId: mongoose.Types.ObjectId;
  studentId: mongoose.Types.ObjectId;
  date: Date;
  status: AttendanceMarkStatus;
  markedAt: Date;
  markedBy?: string;
}): Promise<void> => {
  const classDoc = await Classes.findById(classId)
    .select({
      name: 1,
      branch: 1,
      teachers: 1,
      teacherId: 1,
      students: 1,
      studentsInClass: 1,
      courseId: 1,
      defaultWeekdays: 1,
      defaultStartTime: 1,
      defaultEndTime: 1,
    })
    .lean();
  if (!classDoc?.defaultStartTime || !classDoc.defaultEndTime || !classDoc.defaultWeekdays?.length) return;

  const scheduledDate = dateKey(date);
  if (
    !classDoc.defaultWeekdays.includes(weekdayNames[getWeekday(scheduledDate)] as typeof classDoc.defaultWeekdays[number])
  ) {
    return;
  }

  const rosterIds = new Set<string>((classDoc.students ?? []).map(String));
  (classDoc.studentsInClass ?? []).forEach((entry) => rosterIds.add(String(entry.user)));
  const activeStudents = await User.find({
    _id: { $in: [...rosterIds] },
    role: 'student',
    isActive: { $ne: false },
  })
    .select({ _id: 1, name: 1 })
    .lean();
  const activeStudentIds = activeStudents.map((student) => student._id);
  const attendanceRecords = activeStudentIds.length
    ? await StudentAttendance.find({ classId, studentId: { $in: activeStudentIds } })
        .select({ studentId: 1, presentDates: 1, absentDates: 1, markingHistory: 1 })
        .lean()
    : [];
  const recordsByStudent = new Map(attendanceRecords.map((record) => [String(record.studentId), record]));
  const historyEvents: { studentId: string; status: AttendanceMarkStatus; markedAt: Date }[] = [];
  const markedStudents = activeStudentIds.reduce((count, activeStudentId) => {
    const record = recordsByStudent.get(String(activeStudentId));
    if (!record) return count;
    const hasCurrentMark = [...record.presentDates, ...record.absentDates].some(
      (markedDate) => dateKey(markedDate) === scheduledDate
    );
    (record.markingHistory ?? [])
      .filter((entry) => dateKey(entry.date) === scheduledDate)
      .forEach((entry) =>
        historyEvents.push({
          studentId: String(activeStudentId),
          status: entry.status,
          markedAt: entry.markedAt,
        })
      );
    return count + Number(hasCurrentMark);
  }, 0);
  const expectedStudents = activeStudentIds.length;
  const completion = historyEvents
    .sort((left, right) => left.markedAt.getTime() - right.markedAt.getTime())
    .reduce<{ marked: Set<string>; completedAt: Date | null }>(
      (state, event) => {
        if (state.completedAt) return state;
        if (event.status === 'cleared') state.marked.delete(event.studentId);
        else state.marked.add(event.studentId);
        return {
          marked: state.marked,
          completedAt: expectedStudents > 0 && state.marked.size >= expectedStudents ? event.markedAt : null,
        };
      },
      { marked: new Set<string>(), completedAt: null }
    );
  const currentCompleteAt = completion.completedAt;
  const teachers = assignedTeacherIds(classDoc);
  if (teachers.length === 0 && markedBy) teachers.push(new mongoose.Types.ObjectId(markedBy));
  if (teachers.length === 0) return;

  const subjectName = await formatSubject(classDoc);
  const names = await User.find({ _id: { $in: teachers } })
    .select({ name: 1 })
    .lean();
  const teacherNames = new Map(names.map((teacher) => [String(teacher._id), teacher.name?.trim() || 'Unknown teacher']));

  const sessionDate = toDate(scheduledDate);
  const existingSessions = await SessionModel.find({
    classId,
    teacherId: { $in: teachers },
    scheduledDate: sessionDate,
  })
    .select({ teacherId: 1, firstSubmittedAt: 1 })
    .lean();
  const existingByTeacher = new Map(existingSessions.map((session) => [String(session.teacherId), session]));
  await Promise.all(
    teachers.map(async (teacherId) => {
      const key = { classId, teacherId, scheduledDate: sessionDate };
      const existing = existingByTeacher.get(String(teacherId));
      const firstSubmittedAt = existing?.firstSubmittedAt ?? currentCompleteAt;
      const update = {
        $setOnInsert: {
          ...key,
          teacherName: teacherNames.get(String(teacherId)) ?? 'Unknown teacher',
          branchName: classDoc.branch?.trim() || 'Unassigned',
          subjectName,
          batchName: classDoc.name,
          scheduledStartTime: classDoc.defaultStartTime,
          scheduledEndTime: classDoc.defaultEndTime,
          expectedStudents,
        },
        $set: {
          markedStudents,
          ...(firstSubmittedAt ? { firstSubmittedAt } : {}),
          lastModifiedAt: markedAt,
        },
        $push: {
          changes: {
            studentId,
            status,
            updatedAt: markedAt,
            ...(markedBy ? { updatedBy: new mongoose.Types.ObjectId(markedBy) } : {}),
          },
        },
      };
      try {
        await SessionModel.updateOne(key, update, { upsert: true });
      } catch (error) {
        if (!(error instanceof mongoose.Error) && (error as { code?: number }).code === 11000) {
          await SessionModel.updateOne(key, update);
        } else {
          throw error;
        }
      }
    })
  );
};

const parseDateRange = (query: AttendanceTrackingQuery): { from: Date; to: Date } => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(query.dateFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(query.dateTo)) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Date range must use YYYY-MM-DD format');
  }
  const from = toDate(query.dateFrom);
  const to = toDate(query.dateTo);
  if (dateKey(from) !== query.dateFrom || dateKey(to) !== query.dateTo) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Date range contains an invalid calendar date');
  }
  const days = Math.floor((to.getTime() - from.getTime()) / 86400000);
  if (!Number.isFinite(days) || days < 0 || days > MAX_RANGE_DAYS) {
    throw new ApiError(httpStatus.BAD_REQUEST, `Date range must be between 1 and ${MAX_RANGE_DAYS + 1} days`);
  }
  return { from, to };
};

const scheduledEpoch = (date: string, time: string): number => {
  const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeParts = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!dateParts || !timeParts) return Number.NaN;
  const year = Number(dateParts[1]);
  const month = Number(dateParts[2]);
  const day = Number(dateParts[3]);
  const hour = Number(timeParts[1]);
  const minute = Number(timeParts[2]);
  return Date.UTC(year, month - 1, day, hour, minute) - IST_OFFSET_MINUTES * 60000;
};

export const getAttendanceUpdateStatus = (
  session: Pick<
    AttendanceTrackingSessionRow,
    'submittedAt' | 'scheduledDate' | 'scheduledEndTime' | 'expectedStudents' | 'markedStudents'
  >,
  gracePeriodMinutes: number
): AttendanceUpdateStatus => {
  if (session.markedStudents < session.expectedStudents) return 'pending';
  if (!session.submittedAt) return 'untracked';
  const submittedAt = new Date(session.submittedAt).getTime();
  const classEnd = scheduledEpoch(session.scheduledDate, session.scheduledEndTime);
  if (submittedAt <= classEnd) return 'on-time';
  if (submittedAt <= classEnd + gracePeriodMinutes * 60000) return 'post-class';
  return 'delayed';
};

export const getAttendanceTrackingDashboard = async (
  query: AttendanceTrackingQuery,
  actor: { role?: string; branchAccess?: number[] }
): Promise<AttendanceTrackingDashboard> => {
  const { from, to } = parseDateRange(query);
  const dateCount = Math.floor((to.getTime() - from.getTime()) / 86400000) + 1;
  const dateKeys = Array.from({ length: dateCount }, (_, index) => {
    const date = new Date(from);
    date.setUTCDate(date.getUTCDate() + index);
    return dateKey(date);
  });
  const settings = await getSettings();
  const classes = await Classes.find({
    defaultWeekdays: { $exists: true, $ne: [] },
    defaultStartTime: { $exists: true, $ne: '' },
    defaultEndTime: { $exists: true, $ne: '' },
  })
    .select({
      name: 1,
      branch: 1,
      teachers: 1,
      teacherId: 1,
      students: 1,
      studentsInClass: 1,
      courseId: 1,
      defaultWeekdays: 1,
      defaultStartTime: 1,
      defaultEndTime: 1,
    })
    .lean();
  const branchScope =
    query.branch === 'online'
      ? { type: 'branches' as const, branches: ['online'] }
      : resolveStudentBranchScope(actor, query.branch);
  if (branchScope.type === 'none' && query.branch) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You do not have access to this branch');
  }
  let permittedBranches: Set<string> | null = null;
  if (branchScope.type === 'branches') {
    permittedBranches = new Set([...branchScope.branches, 'online']);
  } else if (branchScope.type === 'none') {
    permittedBranches = new Set<string>();
  }
  const filteredClasses = classes.filter((classDoc) => {
    const branchName = classDoc.branch?.trim() || 'Unassigned';
    return (!query.branch || branchName === query.branch) && (!permittedBranches || permittedBranches.has(branchName));
  });
  const currentClassById = new Map(filteredClasses.map((classDoc) => [String(classDoc._id), classDoc]));
  const classIds = filteredClasses.map((classDoc) => classDoc._id);
  const rosterIds = [
    ...new Set(
      filteredClasses.flatMap((classDoc) => [
        ...(classDoc.students ?? []).map(String),
        ...(classDoc.studentsInClass ?? []).map((entry) => String(entry.user)),
      ])
    ),
  ].map((id) => new mongoose.Types.ObjectId(id));
  const [activeStudents, attendanceRecords, storedSessions] = await Promise.all([
    User.find({ _id: { $in: rosterIds }, role: 'student', isActive: { $ne: false } })
      .select({ _id: 1, name: 1 })
      .lean(),
    classIds.length && rosterIds.length
      ? StudentAttendance.find({ classId: { $in: classIds }, studentId: { $in: rosterIds } })
          .select({ classId: 1, studentId: 1, presentDates: 1, absentDates: 1, markingHistory: 1 })
          .lean()
      : Promise.resolve([]),
    SessionModel.find({ scheduledDate: { $gte: from, $lte: to } }).lean(),
  ]);
  const activeIds = new Set(activeStudents.map((student) => String(student._id)));
  const studentNames = new Map(
    activeStudents.map((student) => [String(student._id), student.name?.trim() || 'Unknown student'])
  );
  const attendanceByStudentClass = new Map(
    attendanceRecords.map((record) => [`${record.classId}:${record.studentId}`, record])
  );
  const storedByKey = new Set(
    storedSessions.map((session) => `${session.classId}:${session.teacherId}:${dateKey(session.scheduledDate)}`)
  );
  const teacherIds = [...new Set(filteredClasses.flatMap((classDoc) => assignedTeacherIds(classDoc).map(String)))];
  const [teacherDocs, courses] = await Promise.all([
    teacherIds.length
      ? User.find({ _id: { $in: teacherIds } })
          .select({ name: 1 })
          .lean()
      : Promise.resolve([]),
    (() => {
      const courseIds = [
        ...new Set(
          filteredClasses.flatMap((classDoc) => [
            ...(classDoc.courseId ? [String(classDoc.courseId)] : []),
            ...(classDoc.studentsInClass ?? []).map((entry) => String(entry.course)),
          ])
        ),
      ];
      return courseIds.length
        ? Course.find({ _id: { $in: courseIds } })
            .select({ name: 1 })
            .lean()
        : Promise.resolve([]);
    })(),
  ]);
  const teacherNames = new Map(
    teacherDocs.map((teacher) => [String(teacher._id), teacher.name?.trim() || 'Unknown teacher'])
  );
  const courseNames = new Map(courses.map((course) => [String(course._id), course.name]));
  const sessions: AttendanceTrackingSessionRow[] = [];
  const visibleStoredSessions = storedSessions.filter((stored) => {
    const branchName = stored.branchName || 'Unassigned';
    return (
      (!query.branch || branchName === query.branch) &&
      (!permittedBranches || permittedBranches.has(branchName)) &&
      (!query.teacherId || String(stored.teacherId) === query.teacherId) &&
      (!query.subject || stored.subjectName === query.subject)
    );
  });
  visibleStoredSessions.forEach((stored) => {
    const auditByKey = new Map<
      string,
      { studentId: string; status: AttendanceMarkStatus; updatedAt: Date; updatedBy: string | null }
    >();
    stored.changes.forEach((change) => {
      const event = {
        studentId: String(change.studentId),
        status: change.status,
        updatedAt: change.updatedAt,
        updatedBy: change.updatedBy ? String(change.updatedBy) : null,
      };
      auditByKey.set(`${event.studentId}:${event.updatedAt.toISOString()}:${event.status}`, event);
    });
    const currentClass = currentClassById.get(String(stored.classId));
    const sessionStudentIds = currentClass
      ? [
          ...new Set([
            ...(currentClass.students ?? []).map(String),
            ...(currentClass.studentsInClass ?? []).map((entry) => String(entry.user)),
          ]),
        ]
      : [];
    sessionStudentIds.forEach((studentId) => {
      const record = attendanceByStudentClass.get(`${stored.classId}:${studentId}`);
      (record?.markingHistory ?? [])
        .filter((entry) => dateKey(entry.date) === dateKey(stored.scheduledDate))
        .forEach((entry) => {
          const event = {
            studentId,
            status: entry.status,
            updatedAt: entry.markedAt,
            updatedBy: entry.markedBy ? String(entry.markedBy) : null,
          };
          auditByKey.set(`${event.studentId}:${event.updatedAt.toISOString()}:${event.status}`, event);
        });
    });
    const storedChanges = [...auditByKey.values()].sort(
      (left, right) => left.updatedAt.getTime() - right.updatedAt.getTime()
    );
    const replay = storedChanges.reduce<{
      marked: Set<string>;
      submittedAt: Date | null;
    }>(
      (state, change) => {
        if (change.status === 'cleared') state.marked.delete(change.studentId);
        else state.marked.add(change.studentId);
        return {
          marked: state.marked,
          submittedAt:
            state.submittedAt ??
            (stored.expectedStudents > 0 && state.marked.size >= stored.expectedStudents ? change.updatedAt : null),
        };
      },
      { marked: new Set<string>(), submittedAt: null }
    );
    const lastModifiedAt = [stored.lastModifiedAt, storedChanges[storedChanges.length - 1]?.updatedAt ?? null].filter(
      (value): value is Date => value != null
    );
    const row: AttendanceTrackingSessionRow = {
      classId: String(stored.classId),
      teacherId: String(stored.teacherId),
      teacherName: stored.teacherName,
      branchName: stored.branchName || 'Unassigned',
      subjectName: stored.subjectName || 'Unspecified',
      batchName: stored.batchName,
      scheduledDate: dateKey(stored.scheduledDate),
      scheduledStartTime: stored.scheduledStartTime,
      scheduledEndTime: stored.scheduledEndTime,
      expectedStudents: stored.expectedStudents,
      markedStudents: storedChanges.length > 0 ? replay.marked.size : stored.markedStudents,
      status: 'pending',
      submittedAt: (stored.firstSubmittedAt ?? replay.submittedAt)?.toISOString() ?? null,
      lastModifiedAt:
        lastModifiedAt.length > 0 ? new Date(Math.max(...lastModifiedAt.map((date) => date.getTime()))).toISOString() : null,
      changes: storedChanges.map((change) => ({
        studentId: change.studentId,
        studentName: studentNames.get(change.studentId) ?? 'Unknown student',
        status: change.status,
        updatedAt: change.updatedAt.toISOString(),
        updatedBy: change.updatedBy,
      })),
    };
    row.status = getAttendanceUpdateStatus(row, settings.gracePeriodMinutes);
    sessions.push(row);
  });

  filteredClasses.forEach((classDoc) => {
    const assigned = assignedTeacherIds(classDoc);
    if (assigned.length === 0) return;
    if (query.teacherId && !assigned.some((id) => String(id) === query.teacherId)) return;
    const courseIds = new Set<string>();
    if (classDoc.courseId) courseIds.add(String(classDoc.courseId));
    (classDoc.studentsInClass ?? []).forEach((entry) => courseIds.add(String(entry.course)));
    const subjectName =
      [...courseIds]
        .map((id) => courseNames.get(id))
        .filter(Boolean)
        .sort()
        .join(', ') || 'Unspecified';
    if (query.subject && subjectName !== query.subject) return;
    const studentIds = [
      ...new Set([
        ...(classDoc.students ?? []).map(String),
        ...(classDoc.studentsInClass ?? []).map((entry) => String(entry.user)),
      ]),
    ].filter((id) => activeIds.has(id));
    if (studentIds.length === 0) return;
    const weekdays = new Set(classDoc.defaultWeekdays ?? []);
    const classDates = dateKeys.filter((key) =>
      weekdays.has(weekdayNames[getWeekday(key)] as typeof classDoc.defaultWeekdays[number])
    );
    classDates.forEach((scheduledDate) => {
      assigned.forEach((teacherId) => {
        const key = `${classDoc._id}:${teacherId}:${scheduledDate}`;
        if (storedByKey.has(key)) return;
        const markedIds = new Set<string>();
        const historyEvents: {
          studentId: string;
          status: AttendanceMarkStatus;
          updatedAt: Date;
          updatedBy: string | null;
        }[] = [];
        studentIds.forEach((studentId) => {
          const record = attendanceByStudentClass.get(`${classDoc._id}:${studentId}`);
          if (!record) return;
          const hasCurrentMark = [...record.presentDates, ...record.absentDates].some(
            (markedDate) => dateKey(markedDate) === scheduledDate
          );
          if (hasCurrentMark) markedIds.add(studentId);
          (record.markingHistory ?? [])
            .filter((entry) => dateKey(entry.date) === scheduledDate)
            .forEach((entry) => {
              historyEvents.push({
                studentId,
                status: entry.status,
                updatedAt: entry.markedAt,
                updatedBy: entry.markedBy ? String(entry.markedBy) : null,
              });
            });
        });
        const expectedStudents = studentIds.length;
        const markedStudents = markedIds.size;
        const sortedEvents = historyEvents.sort((left, right) => left.updatedAt.getTime() - right.updatedAt.getTime());
        const replay = sortedEvents.reduce<{ marked: Set<string>; submittedAt: string | null }>(
          (state, event) => {
            if (state.submittedAt) return state;
            if (event.status === 'cleared') state.marked.delete(event.studentId);
            else state.marked.add(event.studentId);
            return {
              marked: state.marked,
              submittedAt:
                expectedStudents > 0 && state.marked.size >= expectedStudents ? event.updatedAt.toISOString() : null,
            };
          },
          { marked: new Set<string>(), submittedAt: null }
        );
        const inferredSubmittedAt = replay.submittedAt;
        const changeMap = new Map<string, AttendanceTrackingSessionRow['changes'][number]>();
        sortedEvents.forEach((change) => {
          const entry = {
            studentId: change.studentId,
            studentName: studentNames.get(change.studentId) ?? 'Unknown student',
            status: change.status,
            updatedAt: change.updatedAt.toISOString(),
            updatedBy: change.updatedBy,
          };
          changeMap.set(`${entry.studentId}:${entry.updatedAt}:${entry.status}`, entry);
        });
        const changes = [...changeMap.values()].sort((left, right) => left.updatedAt.localeCompare(right.updatedAt));
        const lastModifiedAt = sortedEvents[sortedEvents.length - 1]?.updatedAt.toISOString() ?? null;
        const row: AttendanceTrackingSessionRow = {
          classId: String(classDoc._id),
          teacherId: String(teacherId),
          teacherName: teacherNames.get(String(teacherId)) ?? 'Unknown teacher',
          branchName: classDoc.branch?.trim() ?? 'Unassigned',
          subjectName,
          batchName: classDoc.name,
          scheduledDate,
          scheduledStartTime: classDoc.defaultStartTime!,
          scheduledEndTime: classDoc.defaultEndTime!,
          expectedStudents,
          markedStudents,
          status: 'pending',
          submittedAt: inferredSubmittedAt,
          lastModifiedAt,
          changes,
        };
        row.status = getAttendanceUpdateStatus(row, settings.gracePeriodMinutes);
        sessions.push(row);
      });
    });
  });

  sessions.sort(
    (left, right) =>
      right.scheduledDate.localeCompare(left.scheduledDate) ||
      left.scheduledStartTime.localeCompare(right.scheduledStartTime) ||
      left.teacherName.localeCompare(right.teacherName)
  );
  const teacherRows = new Map<string, AttendanceTrackingSessionRow[]>();
  sessions.forEach((session) => {
    const rows = teacherRows.get(session.teacherId) ?? [];
    rows.push(session);
    teacherRows.set(session.teacherId, rows);
  });
  const teachers: AttendanceTeacherSummary[] = [...teacherRows.entries()].map(([teacherId, rows]) => {
    const totalScheduledClasses = rows.length;
    const onTimeUpdates = rows.filter((row) => row.status === 'on-time').length;
    const completedUpdates = rows.filter((row) => row.status !== 'pending').length;
    const trackedScheduledClasses = rows.filter((row) => row.status !== 'untracked').length;
    return {
      teacherId,
      teacherName: rows[0]?.teacherName ?? 'Unknown teacher',
      totalScheduledClasses,
      completedUpdates,
      pendingAttendance: rows.filter((row) => row.status === 'pending').length,
      delayedUpdates: rows.filter((row) => row.status === 'delayed').length,
      onTimeUpdates,
      consistencyPercentage: trackedScheduledClasses ? (onTimeUpdates / trackedScheduledClasses) * 100 : null,
    };
  });
  teachers.sort((left, right) => left.teacherName.localeCompare(right.teacherName));

  const teacherOptions = new Map<string, { id: string; name: string }>();
  filteredClasses.forEach((classDoc) =>
    assignedTeacherIds(classDoc).forEach((teacherId) => {
      const id = String(teacherId);
      teacherOptions.set(id, { id, name: teacherNames.get(id) ?? 'Unknown teacher' });
    })
  );
  visibleStoredSessions.forEach((session) => {
    const id = String(session.teacherId);
    teacherOptions.set(id, { id, name: session.teacherName });
  });
  const allTeachers = [...teacherOptions.values()];
  const visibleBranches = [
    ...filteredClasses.map((classDoc) => classDoc.branch?.trim() || 'Unassigned'),
    ...visibleStoredSessions.map((session) => session.branchName || 'Unassigned'),
  ];
  const visibleSessions = query.status ? sessions.filter((session) => session.status === query.status) : sessions;
  return {
    settings,
    sessions: visibleSessions,
    teachers,
    filters: {
      branches: [...new Set(visibleBranches)].sort(),
      teachers: allTeachers.sort((left, right) => left.name.localeCompare(right.name)),
      subjects: [...new Set(sessions.map((session) => session.subjectName))].sort(),
    },
  };
};

export const updateAttendanceTrackingSettings = async (gracePeriodMinutes: number, updatedBy: string) => {
  const settings = await SettingsModel.findByIdAndUpdate(
    'attendance-update-window',
    { $set: { gracePeriodMinutes, updatedBy: new mongoose.Types.ObjectId(updatedBy) } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  ).select({ gracePeriodMinutes: 1 });
  return { gracePeriodMinutes: settings.gracePeriodMinutes };
};
