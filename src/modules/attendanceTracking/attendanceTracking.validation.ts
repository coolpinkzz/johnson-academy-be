import Joi from 'joi';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export const getAttendanceTracking = {
  query: Joi.object().keys({
    dateFrom: Joi.string().pattern(datePattern).required(),
    dateTo: Joi.string().pattern(datePattern).required(),
    branch: Joi.string().allow(''),
    teacherId: Joi.string().hex().length(24),
    subject: Joi.string().allow(''),
    status: Joi.string().valid('pending', 'untracked', 'on-time', 'post-class', 'delayed'),
  }),
};

export const updateAttendanceTrackingSettings = {
  body: Joi.object()
    .keys({
      gracePeriodMinutes: Joi.number().integer().min(0).max(360).required(),
    })
    .required(),
};
