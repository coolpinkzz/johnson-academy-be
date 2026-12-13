import mongoose from 'mongoose';

/**
 * MongoDB filter: class documents where the given user is a teacher.
 * Supports legacy `teacherId` until all documents are migrated to `teachers[]`.
 */
export function filterClassesByTeacher(teacherId: mongoose.Types.ObjectId) {
  return {
    $or: [{ teachers: teacherId }, { teacherId: teacherId }],
  };
}

/** Resolved teacher ids for a class (handles populated refs and legacy `teacherId`). */
export function resolveClassTeacherIds(classLike: Record<string, any>): string[] {
  const rawTeachers = classLike['teachers'];
  if (Array.isArray(rawTeachers) && rawTeachers.length > 0) {
    return rawTeachers.map((t) => {
      const id = t && typeof t === 'object' && t._id != null ? t._id : t;
      return id.toString();
    });
  }
  const leg = classLike['teacherId'];
  if (leg) {
    const id = leg && typeof leg === 'object' && leg._id != null ? leg._id : leg;
    return [id.toString()];
  }
  return [];
}

export function isUserClassTeacher(classLike: Record<string, any>, userId: string): boolean {
  return resolveClassTeacherIds(classLike).includes(userId);
}

/** HH:mm → minutes since midnight; returns null if invalid */
export function parseHhMmToMinutes(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isDefaultTimeRangeValid(startTime?: string, endTime?: string): boolean {
  if (!startTime && !endTime) return true;
  if (!startTime || !endTime) return false;
  const start = parseHhMmToMinutes(startTime);
  const end = parseHhMmToMinutes(endTime);
  if (start == null || end == null) return false;
  return start < end;
}

export function getUniqueStudentCount(classLike: {
  students?: Array<mongoose.Types.ObjectId | string | { _id?: mongoose.Types.ObjectId }> | undefined;
  studentsInClass?:
    | Array<{ user: mongoose.Types.ObjectId | string | { _id?: mongoose.Types.ObjectId } }>
    | undefined;
}): number {
  const ids = new Set<string>();
  for (const s of classLike.students ?? []) {
    const id = s && typeof s === 'object' && '_id' in s && s._id != null ? s._id : s;
    if (id) ids.add(id.toString());
  }
  for (const entry of classLike.studentsInClass ?? []) {
    const u = entry.user;
    const id = u && typeof u === 'object' && '_id' in u && u._id != null ? u._id : u;
    if (id) ids.add(id.toString());
  }
  return ids.size;
}

/** Prefer unique studentsInClass; fall back to students[] */
export function getEnrolledStudentCount(classLike: {
  students?: Array<mongoose.Types.ObjectId | string | { _id?: mongoose.Types.ObjectId }> | undefined;
  studentsInClass?:
    | Array<{ user: mongoose.Types.ObjectId | string | { _id?: mongoose.Types.ObjectId } }>
    | undefined;
}): number {
  const fromInClass = new Set<string>();
  for (const entry of classLike.studentsInClass ?? []) {
    const u = entry.user;
    const id = u && typeof u === 'object' && '_id' in u && u._id != null ? u._id : u;
    if (id) fromInClass.add(id.toString());
  }
  if (fromInClass.size > 0) return fromInClass.size;
  return getUniqueStudentCount({ students: classLike.students });
}

// ---------- inactive student visibility ----------

type PlainClass = Record<string, unknown>;

const isInactiveUser = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && (value as { isActive?: unknown }).isActive === false;

const toRefId = (value: unknown): string | null => {
  if (value == null) return null;
  // ObjectId.id is its raw byte buffer, so it must be handled before the generic `.id` lookup
  if (value instanceof mongoose.Types.ObjectId) return value.toString();
  if (typeof value === 'object') {
    const ref = value as { id?: unknown; _id?: unknown };
    const inner = ref.id ?? ref._id;
    return inner != null ? String(inner) : String(value);
  }
  return String(value);
};

const toPlainClass = (classLike: object): PlainClass => {
  const maybeDoc = classLike as { toJSON?: () => unknown };
  const plain = typeof maybeDoc.toJSON === 'function' ? maybeDoc.toJSON() : classLike;
  return { ...(plain as PlainClass) };
};

/**
 * Deactivated students keep their class membership but are hidden from everyone except staff.
 * Staff roles can see them (flagged by `isActive: false`) so they can be managed or reactivated.
 */
export const shouldHideInactiveStudents = (viewerRole?: string): boolean =>
  viewerRole !== 'admin' && viewerRole !== 'aqsd' && viewerRole !== 'master';

/** True for populated user documents/objects that are deactivated. Unpopulated ids are never hidden. */
export const isInactiveStudent = (student: unknown): boolean => isInactiveUser(student);

/**
 * Returns a plain copy of a (populated) class without deactivated students in `students`
 * and `studentsInClass`. Inactive students are detected from the populated `students` list,
 * so `studentsInClass` entries are removed even when their `user` is only an id.
 */
export function omitInactiveStudents<T extends object>(classLike: T): T {
  const plain = toPlainClass(classLike);
  const students = Array.isArray(plain['students']) ? (plain['students'] as unknown[]) : null;
  const studentsInClass = Array.isArray(plain['studentsInClass']) ? (plain['studentsInClass'] as unknown[]) : null;

  const hiddenIds = new Set<string>();
  students?.forEach((student) => {
    const id = isInactiveUser(student) ? toRefId(student) : null;
    if (id) hiddenIds.add(id);
  });

  if (students) {
    plain['students'] = students.filter((student) => !isInactiveUser(student));
  }
  if (studentsInClass) {
    plain['studentsInClass'] = studentsInClass.filter((entry) => {
      const user = (entry as { user?: unknown } | null)?.user;
      const id = toRefId(user);
      return !isInactiveUser(user) && !(id && hiddenIds.has(id));
    });
  }
  return plain as T;
}
