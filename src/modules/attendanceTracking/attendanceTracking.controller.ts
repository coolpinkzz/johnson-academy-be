import { Request, Response } from 'express';
import httpStatus from 'http-status';
import catchAsync from '../utils/catchAsync';
import * as attendanceTrackingService from './attendanceTracking.service';
import { AttendanceTrackingQuery } from './attendanceTracking.interfaces';

export const getDashboard = catchAsync(async (req: Request, res: Response) => {
  const dashboard = await attendanceTrackingService.getAttendanceTrackingDashboard(
    req.query as unknown as AttendanceTrackingQuery,
    {
      role: req.user.role,
      ...(req.user.branchAccess != null ? { branchAccess: req.user.branchAccess } : {}),
    }
  );
  res.status(httpStatus.OK).send(dashboard);
});

export const updateSettings = catchAsync(async (req: Request, res: Response) => {
  const settings = await attendanceTrackingService.updateAttendanceTrackingSettings(
    req.body.gracePeriodMinutes,
    req.user.id
  );
  res.status(httpStatus.OK).send(settings);
});
