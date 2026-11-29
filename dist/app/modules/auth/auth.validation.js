"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resetPasswordZodSchema = exports.loginZodSchema = void 0;
const zod_1 = require("zod");
const passwordSchema = zod_1.z
    .string()
    .min(8, "Password must be at least 8 characters long.")
    .regex(/^(?=.*[A-Z])/, "Password must contain at least 1 uppercase letter.")
    .regex(/^(?=.*[!@#$%^&*])/, "Password must contain at least 1 special character.")
    .regex(/^(?=.*\d)/, "Password must contain at least 1 number.");
exports.loginZodSchema = zod_1.z.object({
    email: zod_1.z.string().email("Invalid email address format."),
    password: zod_1.z.string().min(1, "Password is required."),
});
exports.resetPasswordZodSchema = zod_1.z.object({
    oldPassword: zod_1.z.string().min(1, "Current password is required."),
    newPassword: passwordSchema,
});
