import bcryptjs from "bcryptjs";
import httpStatus from "http-status-codes";
import { JwtPayload } from "jsonwebtoken";
import { envVars } from "../../config/env";
import { AppError } from "../../errorHelpers/AppError";
import { QueryBuilder } from "../../utils/QueryBuilder";
import { userSearchableFields } from "./user.constants";
import { IAuthProvider, IUser, Role } from "./user.interface";
import { User } from "./user.model";

const createUserService = async (payload: Partial<IUser>) => {
  const { email, password, ...rest } = payload;
  const normalizedEmail = email?.trim().toLowerCase();

  const isUserExist = await User.findOne({ email: normalizedEmail });

  if (isUserExist) {
    throw new AppError(httpStatus.BAD_REQUEST, "User Already Exist");
  }

  const hashedPassword = await bcryptjs.hash(
    password as string,
    Number(envVars.BCRYPT_SALT_ROUND)
  );

  const authProvider: IAuthProvider = {
    provider: "credentials",
    providerId: normalizedEmail as string,
  };

  const user = await User.create({
    password: hashedPassword,
    auths: [authProvider],
    ...rest,
    email: normalizedEmail,
  });

  const safeUser = user.toObject();
  delete safeUser.password;
  return safeUser;
};

const getAllUsers = async (query: Record<string, string>) => {
  const queryBuilder = new QueryBuilder(User.find(), query);

  const users = queryBuilder
    .search(userSearchableFields)
    .filter()
    .sort()
    .fields()
    .selectField("-password")
    .paginate();

  const [data, meta] = await Promise.all([
    users.build(),
    queryBuilder.getMeta(),
  ]);

  return {
    data,
    meta,
  };
};

const updateUser = async (
  userId: string,
  payload: Partial<IUser>,
  decodedToken: JwtPayload
) => {
  const ifUserExist = await User.findById(userId);

  if (!ifUserExist) {
    throw new AppError(httpStatus.NOT_FOUND, "User Not Found");
  }

  const isAdmin =
    decodedToken.role === Role.ADMIN ||
    decodedToken.role === Role.SUPER_ADMIN;
  const isSuperAdmin = decodedToken.role === Role.SUPER_ADMIN;
  const isSelf = String(decodedToken.userId) === String(ifUserExist._id);
  if (payload.deliveryHistory !== undefined) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "Delivery history is managed automatically"
    );
  }

  const hasPrivilegedFields = [
    "role",
    "isActive",
    "isDeleted",
    "isVerified",
  ].some((field) => payload[field as keyof IUser] !== undefined);

  if (!isAdmin && !isSelf) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "You can only update your own profile"
    );
  }

  if (hasPrivilegedFields && !isAdmin) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "You are not authorized to update account permissions"
    );
  }

  if (
    decodedToken.role === Role.ADMIN &&
    ifUserExist.role === Role.SUPER_ADMIN
  ) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "Admins cannot update a Super Admin account"
    );
  }

  if (payload.role === Role.SUPER_ADMIN && !isSuperAdmin) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "Only a Super Admin can assign the Super Admin role"
    );
  }

  if (isSelf && hasPrivilegedFields) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "You cannot change your own role or account status"
    );
  }

  if (payload.password) {
    payload.password = await bcryptjs.hash(
      payload.password,
      envVars.BCRYPT_SALT_ROUND
    );
  }

  const newUpdatedUser = await User.findByIdAndUpdate(userId, payload, {
    new: true,
    runValidators: true,
  });

  if (!newUpdatedUser) {
    throw new AppError(httpStatus.NOT_FOUND, "User Not Found");
  }

  const safeUser = newUpdatedUser.toObject();
  delete safeUser.password;
  return safeUser;
};

const getMe = async (userId: string) => {
  const user = await User.findById(userId).select("-password");
  return {
    data: user,
  };
};
export const UserServices = {
  createUserService,
  getAllUsers,
  updateUser,
  getMe,
};
