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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const mongoose_1 = __importDefault(require("mongoose"));
const app_1 = __importDefault(require("./app"));
const database_1 = require("./app/config/database");
const env_1 = require("./app/config/env");
const seedSuperAdmin_1 = require("./app/utils/seedSuperAdmin");
const shutdownTimeoutMs = 10000;
let server;
let isShuttingDown = false;
const sockets = new Set();
mongoose_1.default.connection.on("disconnected", () => {
    console.warn("MongoDB connection lost.");
});
mongoose_1.default.connection.on("reconnected", () => {
    console.info("MongoDB connection restored.");
});
mongoose_1.default.connection.on("error", () => {
    console.error("MongoDB connection error.");
});
const startServer = () => __awaiter(void 0, void 0, void 0, function* () {
    yield (0, database_1.connectToDatabase)();
    console.log("Connected to MongoDB database.");
    yield (0, seedSuperAdmin_1.seedSuperAdmin)();
    server = app_1.default.listen(env_1.envVars.PORT);
    server.on("connection", (socket) => {
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
    });
    yield new Promise((resolve, reject) => {
        server === null || server === void 0 ? void 0 : server.once("error", reject);
        server === null || server === void 0 ? void 0 : server.once("listening", resolve);
    });
    console.log(`Server is listening on port ${env_1.envVars.PORT}.`);
});
const shutdown = (exitCode) => __awaiter(void 0, void 0, void 0, function* () {
    if (isShuttingDown) {
        return;
    }
    isShuttingDown = true;
    try {
        if (server) {
            const activeServer = server;
            if (activeServer.listening) {
                const shutdownTimer = setTimeout(() => {
                    console.warn("Graceful shutdown timed out. Closing active HTTP connections.");
                    sockets.forEach((socket) => socket.destroy());
                }, shutdownTimeoutMs);
                try {
                    yield new Promise((resolve, reject) => {
                        activeServer.close((error) => {
                            if (error) {
                                reject(error);
                                return;
                            }
                            resolve();
                        });
                    });
                }
                finally {
                    clearTimeout(shutdownTimer);
                }
            }
            else {
                sockets.forEach((socket) => socket.destroy());
            }
        }
    }
    catch (error) {
        console.error("Failed to close HTTP server.", error);
        exitCode = 1;
    }
    try {
        yield mongoose_1.default.disconnect();
    }
    catch (error) {
        console.error("Failed to disconnect from MongoDB.", error);
        exitCode = 1;
    }
    process.exitCode = exitCode;
});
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
void startServer().catch((error) => {
    console.error("Failed to start server.", error);
    void shutdown(1);
});
