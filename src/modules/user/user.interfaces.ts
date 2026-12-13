import mongoose, { Model, Document } from 'mongoose';
import { QueryResult } from '../paginate/paginate';
import { AccessAndRefreshTokens } from '../token/token.interfaces';
import { Gender, ReferralSource } from './admission.constants';

export interface IGuardian {
  name: string;
  relation: string;
}

export interface IUser {
  name: string;
  email: string;
  password: string;
  role: string;
  rollNumber?: string;
  /** Staff-only: branch ids (1–12) whose students this user may access via rollNumber */
  branchAccess?: number[];
  isEmailVerified: boolean;
  // Academy-specific fields
  department?: string;
  gradeLevel?: string;
  subjects?: string[];
  enrollmentDate?: Date;
  graduationDate?: Date;
  isActive: boolean;
  /** Set while deactivated; use the activate/deactivate endpoints rather than writing these directly. */
  deactivatedAt?: Date;
  deactivatedBy?: mongoose.Types.ObjectId;
  deactivationReason?: string;
  isCompleteProfile: boolean;
  profilePicture?: string;
  phoneNumber?: string;
  /** Single-line residential address. Required when adding a student. */
  address?: string;
  dateOfBirth?: Date;
  occupation?: string;
  whatsappNumber?: string;
  gender?: Gender;
  /** How the student heard about the academy. `other` requires referralSourceOther. */
  referralSource?: ReferralSource;
  referralSourceOther?: string;
  dateOfJoining?: Date;
  emergencyContact?: {
    name: string;
    relationship: string;
    phone: string;
    email: string;
  };
  /** Collected on the profile card when the student is 15 or younger. */
  motherName?: string;
  fatherName?: string;
  guardians?: IGuardian[];
  /** Set after the student submits the profile card with the required details. */
  isProfileCardComplete: boolean;
  // Relationship fields
  classes?: mongoose.Types.ObjectId[];
  courses?: mongoose.Types.ObjectId[];
  progress?: mongoose.Types.ObjectId[];
}

export interface IUserDoc extends IUser, Document {
  isPasswordMatch(password: string): Promise<boolean>;
}

export interface IUserModel extends Model<IUserDoc> {
  isEmailTaken(email: string, excludeUserId?: mongoose.Types.ObjectId): Promise<boolean>;
  isRollNumberTaken(rollNumber: string, excludeUserId?: mongoose.Types.ObjectId): Promise<boolean>;
  paginate(filter: Record<string, any>, options: Record<string, any>): Promise<QueryResult>;
}

export type UpdateUserBody = Partial<IUser>;

export type NewRegisteredUser = Omit<IUser, 'isEmailVerified' | 'isActive'>;

export type NewCreatedUser = Omit<IUser, 'isEmailVerified'>;

export interface IUserWithTokens {
  user: IUserDoc;
  tokens: AccessAndRefreshTokens;
}
