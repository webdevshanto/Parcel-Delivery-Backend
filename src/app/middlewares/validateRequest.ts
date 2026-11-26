import { NextFunction, Request, Response } from "express";
import { z } from "zod";

export const validateRequest =
  (zodSchema: z.ZodType) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      req.body = await zodSchema.parseAsync(req.body);
      next();
    } catch (error) {
      next(error);
    }
  };

export const validateRequestObject =
  (
    schema: z.ZodType
  ) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      req.body = await schema.parseAsync(req.body);
      next();
    } catch (error) {
      next(error);
    }
  };
