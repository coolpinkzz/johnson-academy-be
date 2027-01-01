import mongoose from 'mongoose';
import toJSON from '../toJSON/toJSON';
import {
  IAttendanceTrackingSession,
  IAttendanceTrackingSessionModel,
  IAttendanceTrackingSettings,
  IAttendanceTrackingSettingsModel,
} from './attendanceTracking.interfaces';

const changeSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['present', 'absent', 'cleared'], required: true },
    updatedAt: { type: Date, required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false }
);

const sessionSchema = new mongoose.Schema<IAttendanceTrackingSession, IAttendanceTrackingSessionModel>(
  {
    classId: { type: mongoose.Schema.Types.ObjectId, ref: 'Classes', required: true },
    teacherId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    teacherName: { type: String, required: true },
    branchName: { type: String, default: '' },
    subjectName: { type: String, default: '' },
    batchName: { type: String, required: true },
    scheduledDate: { type: Date, required: true },
    scheduledStartTime: { type: String, required: true },
    scheduledEndTime: { type: String, required: true },
    expectedStudents: { type: Number, required: true, min: 0 },
    markedStudents: { type: Number, required: true, min: 0 },
    firstSubmittedAt: { type: Date, default: null },
    lastModifiedAt: { type: Date, default: null },
    changes: { type: [changeSchema], default: [] },
  },
  { timestamps: true }
);
sessionSchema.index({ classId: 1, teacherId: 1, scheduledDate: 1 }, { unique: true });
sessionSchema.plugin(toJSON);

const settingsSchema = new mongoose.Schema<IAttendanceTrackingSettings, IAttendanceTrackingSettingsModel>(
  {
    _id: { type: String, default: 'attendance-update-window' },
    gracePeriodMinutes: { type: Number, required: true, min: 0, max: 360, default: 60 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
settingsSchema.plugin(toJSON);

export const AttendanceTrackingSession = mongoose.model<IAttendanceTrackingSession, IAttendanceTrackingSessionModel>(
  'AttendanceTrackingSession',
  sessionSchema
);

export const AttendanceTrackingSettings = mongoose.model<IAttendanceTrackingSettings, IAttendanceTrackingSettingsModel>(
  'AttendanceTrackingSettings',
  settingsSchema
);
