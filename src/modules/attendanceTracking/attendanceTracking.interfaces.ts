import mongoose, { Document, Model } from 'mongoose';

export type AttendanceUpdateStatus = 'pending' | 'untracked' | 'on-time' | 'post-class' | 'delayed';
export type AttendanceMarkStatus = 'present' | 'absent' | 'cleared';

export interface IAttendanceTrackingChange {
  studentId: mongoose.Types.ObjectId;
  status: AttendanceMarkStatus;
  updatedAt: Date;
  updatedBy?: mongoose.Types.ObjectId;
}

export interface IAttendanceTrackingSession extends Document {
  classId: mongoose.Types.ObjectId;
  teacherId: mongoose.Types.ObjectId;
  teacherName: string;
  branchName: string;
  subjectName: string;
  batchName: string;
  scheduledDate: Date;
  scheduledStartTime: string;
  scheduledEndTime: string;
  expectedStudents: number;
  markedStudents: number;
  firstSubmittedAt: Date | null;
  lastModifiedAt: Date | null;
  changes: IAttendanceTrackingChange[];
}

export interface IAttendanceTrackingSessionModel extends Model<IAttendanceTrackingSession> {}

export interface IAttendanceTrackingSettings extends Document {
  gracePeriodMinutes: number;
  updatedBy?: mongoose.Types.ObjectId;
}

export interface IAttendanceTrackingSettingsModel extends Model<IAttendanceTrackingSettings> {}

export interface AttendanceTrackingQuery {
  dateFrom: string;
  dateTo: string;
  branch?: string;
  teacherId?: string;
  subject?: string;
  status?: AttendanceUpdateStatus;
}

export interface AttendanceTrackingSessionRow {
  classId: string;
  teacherId: string;
  teacherName: string;
  branchName: string;
  subjectName: string;
  batchName: string;
  scheduledDate: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  expectedStudents: number;
  markedStudents: number;
  status: AttendanceUpdateStatus;
  submittedAt: string | null;
  lastModifiedAt: string | null;
  changes: {
    studentId: string;
    studentName: string;
    status: AttendanceMarkStatus;
    updatedAt: string;
    updatedBy: string | null;
  }[];
}

export interface AttendanceTeacherSummary {
  teacherId: string;
  teacherName: string;
  totalScheduledClasses: number;
  completedUpdates: number;
  pendingAttendance: number;
  delayedUpdates: number;
  onTimeUpdates: number;
  consistencyPercentage: number | null;
}

export interface AttendanceTrackingDashboard {
  settings: { gracePeriodMinutes: number };
  sessions: AttendanceTrackingSessionRow[];
  teachers: AttendanceTeacherSummary[];
  filters: {
    branches: string[];
    teachers: { id: string; name: string }[];
    subjects: string[];
  };
}
