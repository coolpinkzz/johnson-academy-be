import express, { Router } from 'express';
import { auth } from '../auth';
import { validate } from '../validate';
import * as attendanceTrackingController from './attendanceTracking.controller';
import * as attendanceTrackingValidation from './attendanceTracking.validation';

const router: Router = express.Router();

router.get(
  '/',
  auth('viewAttendanceTracking'),
  validate(attendanceTrackingValidation.getAttendanceTracking),
  attendanceTrackingController.getDashboard
);

router.patch(
  '/settings',
  auth('manageAttendanceTracking'),
  validate(attendanceTrackingValidation.updateAttendanceTrackingSettings),
  attendanceTrackingController.updateSettings
);

export default router;
