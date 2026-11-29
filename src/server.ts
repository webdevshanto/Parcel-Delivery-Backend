/* eslint-disable no-console */
import { Server } from "http";
import { Socket } from "net";
import mongoose from "mongoose";
import app from "./app";
import { connectToDatabase } from "./app/config/database";
import { envVars } from "./app/config/env";
import { seedSuperAdmin } from "./app/utils/seedSuperAdmin";

const shutdownTimeoutMs = 10_000;
let server: Server | undefined;
let isShuttingDown = false;
const sockets = new Set<Socket>();

mongoose.connection.on("disconnected", () => {
  console.warn("MongoDB connection lost.");
});

mongoose.connection.on("reconnected", () => {
  console.info("MongoDB connection restored.");
});

mongoose.connection.on("error", () => {
  console.error("MongoDB connection error.");
});

const startServer = async () => {
  await connectToDatabase();
  console.log("Connected to MongoDB database.");

  await seedSuperAdmin();

  server = app.listen(envVars.PORT);
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });

  await new Promise<void>((resolve, reject) => {
    server?.once("error", reject);
    server?.once("listening", resolve);
  });

  console.log(`Server is listening on port ${envVars.PORT}.`);
};

const shutdown = async (exitCode: number) => {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;

  try {
    if (server) {
      const activeServer = server;
      if (activeServer.listening) {
        const shutdownTimer = setTimeout(() => {
          console.warn(
            "Graceful shutdown timed out. Closing active HTTP connections."
          );
          sockets.forEach((socket) => socket.destroy());
        }, shutdownTimeoutMs);

        try {
          await new Promise<void>((resolve, reject) => {
            activeServer.close((error) => {
              if (error) {
                reject(error);
                return;
              }

              resolve();
            });
          });
        } finally {
          clearTimeout(shutdownTimer);
        }
      } else {
        sockets.forEach((socket) => socket.destroy());
      }
    }
  } catch (error) {
    console.error("Failed to close HTTP server.", error);
    exitCode = 1;
  }

  try {
    await mongoose.disconnect();
  } catch (error) {
    console.error("Failed to disconnect from MongoDB.", error);
    exitCode = 1;
  }

  process.exitCode = exitCode;
};

process.on("unhandledRejection", (error) => {
  console.error("Unhandled rejection. Shutting down.", error);
  void shutdown(1);
});

process.on("uncaughtException", (error) => {
  console.error("Uncaught exception. Shutting down.", error);
  void shutdown(1);
});

process.on("SIGTERM", () => {
  console.log("SIGTERM received. Shutting down.");
  void shutdown(0);
});

process.on("SIGINT", () => {
  console.log("SIGINT received. Shutting down.");
  void shutdown(0);
});

void startServer().catch((error: unknown) => {
  console.error("Failed to start server.", error);
  void shutdown(1);
});
