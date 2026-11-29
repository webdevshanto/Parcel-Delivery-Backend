"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __rest = (this && this.__rest) || function (s, e) {
    var t = {};
    for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
        t[p] = s[p];
    if (s != null && typeof Object.getOwnPropertySymbols === "function")
        for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
            if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                t[p[i]] = s[p[i]];
        }
    return t;
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.UserServices = void 0;
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const http_status_codes_1 = __importDefault(require("http-status-codes"));
const env_1 = require("../../config/env");
const AppError_1 = require("../../errorHelpers/AppError");
const QueryBuilder_1 = require("../../utils/QueryBuilder");
const user_constants_1 = require("./user.constants");
const user_interface_1 = require("./user.interface");
const user_model_1 = require("./user.model");
const createUserService = (payload) => __awaiter(void 0, void 0, void 0, function* () {
    const { email, password } = payload, rest = __rest(payload, ["email", "password"]);
    const normalizedEmail = email === null || email === void 0 ? void 0 : email.trim().toLowerCase();
    const isUserExist = yield user_model_1.User.findOne({ email: normalizedEmail });
    if (isUserExist) {
        throw new AppError_1.AppError(http_status_codes_1.default.BAD_REQUEST, "User Already Exist");
    }
    const hashedPassword = yield bcryptjs_1.default.hash(password, Number(env_1.envVars.BCRYPT_SALT_ROUND));
    const authProvider = {
        provider: "credentials",
        providerId: normalizedEmail,
    };
    const user = yield user_model_1.User.create(Object.assign(Object.assign({ password: hashedPassword, auths: [authProvider] }, rest), { email: normalizedEmail }));
    const safeUser = user.toObject();
    delete safeUser.password;
    return safeUser;
});
const getAllUsers = (query) => __awaiter(void 0, void 0, void 0, function* () {
    const queryBuilder = new QueryBuilder_1.QueryBuilder(user_model_1.User.find(), query);
    const users = queryBuilder
        .search(user_constants_1.userSearchableFields)
        .filter()
        .sort()
        .fields()
        .selectField("-password")
        .paginate();
    const [data, meta] = yield Promise.all([
        users.build(),
        queryBuilder.getMeta(),
    ]);
    return {
        data,
        meta,
    };
});
const updateUser = (userId, payload, decodedToken) => __awaiter(void 0, void 0, void 0, function* () {
    const ifUserExist = yield user_model_1.User.findById(userId);
    if (!ifUserExist) {
        throw new AppError_1.AppError(http_status_codes_1.default.NOT_FOUND, "User Not Found");
    }
    const isAdmin = decodedToken.role === user_interface_1.Role.ADMIN ||
        decodedToken.role === user_interface_1.Role.SUPER_ADMIN;
    const isSuperAdmin = decodedToken.role === user_interface_1.Role.SUPER_ADMIN;
    const isSelf = String(decodedToken.userId) === String(ifUserExist._id);
    if (payload.deliveryHistory !== undefined) {
        throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "Delivery history is managed automatically");
    }
    const hasPrivilegedFields = [
        "role",
        "isActive",
        "isDeleted",
        "isVerified",
    ].some((field) => payload[field] !== undefined);
    if (!isAdmin && !isSelf) {
        throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "You can only update your own profile");
    }
    if (hasPrivilegedFields && !isAdmin) {
        throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "You are not authorized to update account permissions");
    }
    if (decodedToken.role === user_interface_1.Role.ADMIN &&
        ifUserExist.role === user_interface_1.Role.SUPER_ADMIN) {
        throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "Admins cannot update a Super Admin account");
    }
    if (payload.role === user_interface_1.Role.SUPER_ADMIN && !isSuperAdmin) {
        throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "Only a Super Admin can assign the Super Admin role");
    }
    if (isSelf && hasPrivilegedFields) {
        throw new AppError_1.AppError(http_status_codes_1.default.FORBIDDEN, "You cannot change your own role or account status");
    }
    if (payload.password) {
        payload.password = yield bcryptjs_1.default.hash(payload.password, env_1.envVars.BCRYPT_SALT_ROUND);
    }
    const newUpdatedUser = yield user_model_1.User.findByIdAndUpdate(userId, payload, {
        new: true,
        runValidators: true,
    });
    if (!newUpdatedUser) {
        throw new AppError_1.AppError(http_status_codes_1.default.NOT_FOUND, "User Not Found");
    }
    const safeUser = newUpdatedUser.toObject();
    delete safeUser.password;
    return safeUser;
});
const getMe = (userId) => __awaiter(void 0, void 0, void 0, function* () {
    const user = yield user_model_1.User.findById(userId).select("-password");
    return {
        data: user,
    };
});
exports.UserServices = {
    createUserService,
    getAllUsers,
    updateUser,
    getMe,
};
