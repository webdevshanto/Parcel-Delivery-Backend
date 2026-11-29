import { z } from "zod";

const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters long.")
  .regex(/^(?=.*[A-Z])/, "Password must contain at least 1 uppercase letter.")
  .regex(/^(?=.*[!@#$%^&*])/, "Password must contain at least 1 special character.")
  .regex(/^(?=.*\d)/, "Password must contain at least 1 number.");

export const loginZodSchema = z.object({
  email: z.string().email("Invalid email address format."),
  password: z.string().min(1, "Password is required."),
});

export const resetPasswordZodSchema = z.object({
  oldPassword: z.string().min(1, "Current password is required."),
  newPassword: passwordSchema,
});
