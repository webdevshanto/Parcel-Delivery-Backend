import { Request, Response } from "express";
import app from "./app";
import { connectToDatabase } from "./app/config/database";
import { seedSuperAdmin } from "./app/utils/seedSuperAdmin";

let seedPromise: Promise<void> | undefined;

const initialize = async (): Promise<void> => {
  await connectToDatabase();

  if (!seedPromise) {
    seedPromise = seedSuperAdmin().catch((error: unknown) => {
      seedPromise = undefined;
      throw error;
    });
  }

  await seedPromise;
};

export default async function handler(
  req: Request,
  res: Response
): Promise<void> {
  const path = req.url ? req.url.split("?")[0] : "/";

  if (path.startsWith("/api/v1")) {
    await initialize();
  } else if (path === "/ready" || path === "/health") {
    await connectToDatabase();
  }

  app(req, res);
}
