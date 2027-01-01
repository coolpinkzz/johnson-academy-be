import Joi from 'joi';
import { password, objectId, rollNumber } from '../validate/custom.validation';
import { NewCreatedUser } from './user.interfaces';
import { BRANCH_QUERY_VALUES } from './rollNumber.util';
import { roles } from '../../config/roles';
import { DEACTIVATION_REASON_MAX_LENGTH } from './user.constants';
import { studentAdmissionCreateFields, studentAdmissionUpdateFields } from './admission.validation';
import { FEE_PROFILE_STATUSES } from '../studentFee/studentFee.util';

const branchAccessNumbers = BRANCH_QUERY_VALUES.map((v) => Number(v));

const branchAccessSchema = Joi.array()
  .items(Joi.number().integer().valid(...branchAccessNumbers))
  .unique()
  .messages({
    'array.min': 'Select at least one branch',
    'any.required': 'branchAccess is required for admin and aqsd users',
  });

const guardianInput = Joi.object({
  name: Joi.string().trim().min(1).max(120).required(),
  relation: Joi.string().trim().min(1).max(80).required(),
});

const profileCardGuardianInput = Joi.object({
  name: Joi.string().trim().max(120).allow(''),
  relation: Joi.string().trim().max(80).allow(''),
});

const createUserBody: Record<
  keyof Omit<
    NewCreatedUser,
    | 'classes'
    | 'courses'
    | 'progress'
    | 'isCompleteProfile'
    | 'isProfileCardComplete'
    | 'deactivatedAt'
    | 'deactivatedBy'
    | 'deactivationReason'
  >,
  any
> = {
  email: Joi.string().required().email(),
  password: Joi.string().required().custom(password),
  name: Joi.string().required(),
  role: Joi.string()
    .required()
    .valid(...roles),
  rollNumber: Joi.string().custom(rollNumber).when('role', {
    is: 'student',
    then: Joi.required(),
    otherwise: Joi.optional(),
  }),
  branchAccess: Joi.when('role', {
    is: Joi.valid('admin', 'aqsd'),
    then: branchAccessSchema.min(1).required(),
    otherwise: Joi.when('role', {
      is: 'master',
      then: branchAccessSchema.optional(),
      otherwise: Joi.forbidden(),
    }),
  }),
  department: Joi.string().when('role', {
    is: Joi.string().valid('teacher', 'admin', 'aqsd', 'master'),
    then: Joi.required(),
    otherwise: Joi.optional(),
  }),
  gradeLevel: Joi.string().when('role', {
    is: 'student',
    then: Joi.required(),
    otherwise: Joi.optional(),
  }),
  subjects: Joi.array().items(Joi.string()),
  // Copied from dateOfJoining when a student is created.
  enrollmentDate: Joi.date().optional(),
  graduationDate: Joi.date(),
  isActive: Joi.boolean(),
  profilePicture: Joi.string().uri().allow('').optional(),
  phoneNumber: Joi.string().pattern(/^\+?[\d\s-()]+$/),
  ...studentAdmissionCreateFields,
  emergencyContact: Joi.object({
    name: Joi.string(),
    relationship: Joi.string(),
    phone: Joi.string().pattern(/^\+?[\d\s-()]+$/),
    email: Joi.string().email(),
  }),
  motherName: Joi.string().trim().max(120).allow(''),
  fatherName: Joi.string().trim().max(120).allow(''),
  guardians: Joi.array().max(3).items(guardianInput),
};

export const createUser = {
  body: Joi.object().keys(createUserBody),
};

export const getUsers = {
  query: Joi.object().keys({
    name: Joi.string().allow(''),
    role: Joi.string().valid(...roles),
    rollNumber: Joi.string(),
    branch: Joi.string().valid(...BRANCH_QUERY_VALUES),
    feeStatus: Joi.string().valid(...FEE_PROFILE_STATUSES),
    department: Joi.string(),
    gradeLevel: Joi.string(),
    isActive: Joi.boolean(),
    sortBy: Joi.string(),
    projectBy: Joi.string(),
    limit: Joi.number().integer(),
    page: Joi.number().integer(),
  }),
};

export const getStudentCounts = {
  query: Joi.object().keys({
    name: Joi.string().allow(''),
    rollNumber: Joi.string().allow(''),
    branch: Joi.string().valid(...BRANCH_QUERY_VALUES),
    isActive: Joi.boolean(),
    feeStatus: Joi.string().valid(...FEE_PROFILE_STATUSES),
  }),
};

export const getUser = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId),
  }),
};

export const updateUser = {
  params: Joi.object().keys({
    userId: Joi.required().custom(objectId),
  }),
  body: Joi.object()
    .keys({
      email: Joi.string().email(),
      password: Joi.string().custom(password),
      name: Joi.string(),
      role: Joi.string().valid('admin', 'aqsd', 'master'),
      department: Joi.string(),
      rollNumber: Joi.string().custom(rollNumber),
      branchAccess: branchAccessSchema.min(1),
      profilePicture: Joi.string().uri().allow('').optional(),
      phoneNumber: Joi.string().pattern(/^\+?[\d\s-()]+$/).allow(''),
      isActive: Joi.boolean(),
      isCompleteProfile: Joi.boolean().optional(),
      ...studentAdmissionUpdateFields,
      emergencyContact: Joi.object({
        name: Joi.string().trim().allow(''),
        relationship: Joi.string().trim().allow(''),
        phone: Joi.string()
          .trim()
          .pattern(/^\+?[\d\s-()]+$/)
          .messages({
            'string.pattern.base': 'Emergency contact number must be a valid phone number',
          }),
        email: Joi.string().trim().email().allow(''),
      }),
      motherName: Joi.string().trim().max(120).allow(''),
      fatherName: Joi.string().trim().max(120).allow(''),
      guardians: Joi.array().max(3).items(guardianInput),
    })
    .min(1),
};

export const deactivateUser = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId).required(),
  }),
  body: Joi.object().keys({
    reason: Joi.string().trim().max(DEACTIVATION_REASON_MAX_LENGTH).allow(''),
  }),
};

export const activateUser = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId).required(),
  }),
};

export const completeProfileCard = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId).required(),
  }),
  body: Joi.object().keys({
    motherName: Joi.string().trim().max(120).allow(''),
    fatherName: Joi.string().trim().max(120).allow(''),
    guardians: Joi.array().max(3).items(profileCardGuardianInput),
  }),
};

export const updateProfilePicture = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId).required(),
  }),
};

export const deleteUser = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId),
  }),
};

export const getUsersByRole = {
  query: Joi.object().keys({
    role: Joi.string()
      .required()
      .valid(...roles),
  }),
};

export const getStudentsByGradeLevel = {
  query: Joi.object().keys({
    gradeLevel: Joi.string().required(),
  }),
};

export const getTeachersByDepartment = {
  query: Joi.object().keys({
    department: Joi.string().required(),
  }),
};
