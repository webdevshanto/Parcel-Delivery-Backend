import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createConnection, createServer } from "node:net";
import { createRequire } from "node:module";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import test from "node:test";

const cjsRequire = createRequire(import.meta.url);

Object.assign(process.env, {
  PORT: "0",
  DB_URL: "mongodb://127.0.0.1:27017/parcel-delivery-test",
  NODE_ENV: "test",
  BCRYPT_SALT_ROUND: "10",
  JWT_ACCESS_EXPIRES: "15m",
  JWT_ACCESS_SECRET: "test-access-secret",
  SUPER_ADMIN_EMAIL: "admin@example.invalid",
  SUPER_ADMIN_PASSWORD: "test-password",
  JWT_REFRESH_SECRET: "test-refresh-secret",
  JWT_REFRESH_EXPIRES: "7d",
  GOOGLE_CLIENT_SECRET: "test-google-secret",
  GOOGLE_CLIENT_ID: "test-google-client",
  GOOGLE_CALLBACK_URL: "http://127.0.0.1/auth/google/callback",
  EXPRESS_SESSION_SECRET: "test-session-secret",
  FRONTEND_URL: "http://127.0.0.1:3000",
});

const mongoose = cjsRequire("mongoose");
const app = cjsRequire("../dist/app").default;
const {
  createUserZodSchema,
  updateUserZodSchema,
} = cjsRequire("../dist/app/modules/user/user.validation");
const { updateParcelSchema } = cjsRequire(
  "../dist/app/modules/parcel/parcel.validation"
);

const getFreePort = async () => {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });

  const { port } = listener.address();
  await new Promise((resolve, reject) => {
    listener.close((error) => (error ? reject(error) : resolve()));
  });

  return port;
};

const closeServer = (server) =>
  new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });

const waitForOutput = (child, getOutput, expectedText) =>
  new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout.off("data", checkOutput);
      child.stderr.off("data", checkOutput);
      child.off("exit", handleExit);
    };
    const checkOutput = () => {
      if (getOutput().includes(expectedText)) {
        cleanup();
        resolve();
      }
    };
    const handleExit = (code) => {
      cleanup();
      reject(new Error(`Child exited with code ${code} before ${expectedText}`));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${expectedText}`));
    }, 10_000);

    child.stdout.on("data", checkOutput);
    child.stderr.on("data", checkOutput);
    child.once("exit", handleExit);
    checkOutput();
  });

const waitForExit = (child, timeoutMs = 10_000, getOutput = () => "") =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Server process did not exit after shutdown\n${getOutput()}`));
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });

const startMockedServer = async (signal, holdOpenConnection = false) => {
  const port = await getFreePort();
  const childCode = `
    const mongoose = require('mongoose');
    mongoose.connect = async () => { mongoose.connection.readyState = 1; };
    mongoose.disconnect = async () => {
      mongoose.connection.readyState = 0;
      process.stdout.write('TEST_DB_DISCONNECTED\\\\n');
    };
    const { User } = require('./dist/app/modules/user/user.model');
    User.findOne = async () => ({ _id: 'test-admin' });
    const app = require('./dist/app').default;
    if (${holdOpenConnection}) {
      const listen = app.listen.bind(app);
      app.listen = (...args) => {
        const activeServer = listen(...args);
        activeServer.once('connection', () => process.stdout.write('TEST_SOCKET_ACCEPTED\\\\n'));
        return activeServer;
      };
    }
    require('./dist/server.js');
    process.on('message', (message) => {
      if (message === 'SIGINT' || message === 'SIGTERM') process.emit(message);
    });
  `;
  const child = spawn(process.execPath, ["-e", childCode], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let output = "";
  child.stdout.on("data", (data) => {
    output += data.toString();
  });
  child.stderr.on("data", (data) => {
    output += data.toString();
  });
  let heldSocket;

  try {
    await waitForOutput(child, () => output, "Server is listening");
    const healthResponse = await globalThis.fetch(`http://127.0.0.1:${port}/ready`, {
      headers: { connection: "close" },
    });
    assert.equal(healthResponse.status, 200);
    assert.deepEqual(await healthResponse.json(), {
      status: "ok",
      database: "connected",
    });

    if (holdOpenConnection) {
      heldSocket = createConnection(port, "127.0.0.1");
      await new Promise((resolve, reject) => {
        heldSocket.once("error", reject);
        heldSocket.once("connect", resolve);
      });
      heldSocket.write("GET / HTTP/1.1\r\nHost: localhost\r\n");
      await waitForOutput(child, () => output, "TEST_SOCKET_ACCEPTED");
    }

    const exitPromise = waitForExit(child, 15_000);
    await new Promise((resolve, reject) => {
      child.send(signal, (error) => {
        if (error) {
          reject(error);
          return;
        }

        child.disconnect();
        resolve();
      });
    });
    const exit = await exitPromise;
    heldSocket?.destroy();
    assert.equal(exit.code, 0, output);
    assert.match(output, /TEST_DB_DISCONNECTED/);
    if (holdOpenConnection) {
      assert.match(output, /Graceful shutdown timed out/);
    }
  } catch (error) {
    heldSocket?.destroy();
    if (child.connected) {
      child.disconnect();
    }
    child.kill();
    throw error;
  }
};

test("liveness and readiness report the correct state", async (t) => {
  const originalReadyState = mongoose.connection.readyState;
  const hadOwnReadyState = Object.prototype.hasOwnProperty.call(
    mongoose.connection,
    "readyState"
  );
  const server = app.listen(0, "127.0.0.1");

  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    if (hadOwnReadyState) {
      mongoose.connection.readyState = originalReadyState;
    } else {
      delete mongoose.connection.readyState;
    }
    await closeServer(server);
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const livenessResponse = await globalThis.fetch(`${baseUrl}/live`);
  assert.equal(livenessResponse.status, 200);
  assert.deepEqual(await livenessResponse.json(), { status: "alive" });

  mongoose.connection.readyState = 0;
  const unavailableResponse = await globalThis.fetch(`${baseUrl}/ready`);
  assert.equal(unavailableResponse.status, 503);
  assert.deepEqual(await unavailableResponse.json(), {
    status: "unavailable",
    database: "disconnected",
  });

  mongoose.connection.readyState = 1;
  const readyResponse = await globalThis.fetch(`${baseUrl}/ready`);
  assert.equal(readyResponse.status, 200);
  assert.deepEqual(await readyResponse.json(), {
    status: "ok",
    database: "connected",
  });
});

test("Zod schemas preserve user and parcel validation", () => {
  const invalidUser = createUserZodSchema.safeParse({
    name: 12,
    email: "not-an-email",
    password: "short",
  });
  assert.equal(invalidUser.success, false);
  if (!invalidUser.success) {
    const nameIssue = invalidUser.error.issues.find(
      (issue) => issue.path[0] === "name"
    );
    assert.equal(nameIssue?.message, "Name must be string");
  }

  const validUser = createUserZodSchema.safeParse({
    name: "Test User",
    email: "test@example.com",
    password: "A2b@5678",
  });
  assert.equal(validUser.success, true);

  assert.equal(updateUserZodSchema.safeParse({ role: "ADMIN" }).success, true);
  assert.equal(
    updateUserZodSchema.safeParse({ role: "INVALID_ROLE" }).success,
    false
  );
  assert.equal(
    updateParcelSchema.safeParse({ currentStatus: "INVALID_STATUS" }).success,
    false
  );
});

test("startup exits if super-admin seeding fails", async () => {
  const port = await getFreePort();
  const childCode = `
    const mongoose = require('mongoose');
    mongoose.connect = async () => { mongoose.connection.readyState = 1; };
    mongoose.disconnect = async () => { process.stdout.write('TEST_DB_DISCONNECTED\\\\n'); };
    const { User } = require('./dist/app/modules/user/user.model');
    User.findOne = async () => { throw new Error('test seed failure'); };
    require('./dist/server.js');
  `;
  const child = spawn(process.execPath, ["-e", childCode], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (data) => {
    output += data.toString();
  });
  child.stderr.on("data", (data) => {
    output += data.toString();
  });

  const exit = await waitForExit(child, 10_000, () => output);
  assert.equal(exit.code, 1, output);
  assert.match(output, /Failed to start server/);
  assert.match(output, /TEST_DB_DISCONNECTED/);
  assert.doesNotMatch(output, /Server is listening/);
});

test("startup exits when MongoDB is unavailable on loopback", async () => {
  const port = await getFreePort();
  const child = spawn(process.execPath, ["dist/server.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      DB_URL:
        "mongodb://127.0.0.1:1/parcel-delivery-test?serverSelectionTimeoutMS=500",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (data) => {
    output += data.toString();
  });
  child.stderr.on("data", (data) => {
    output += data.toString();
  });

  const exit = await waitForExit(child, 10_000, () => output);
  assert.equal(exit.code, 1, output);
  assert.match(output, /Failed to start server/);
  assert.match(output, /127\.0\.0\.1:1/);
  assert.doesNotMatch(output, /Server is listening/);
});

test("startup exits when the HTTP port is already in use", async () => {
  const occupiedServer = createServer();
  await new Promise((resolve, reject) => {
    occupiedServer.once("error", reject);
    occupiedServer.listen(0, resolve);
  });
  const port = occupiedServer.address().port;
  const childCode = `
    const mongoose = require('mongoose');
    mongoose.connect = async () => { mongoose.connection.readyState = 1; };
    mongoose.disconnect = async () => { process.stdout.write('TEST_DB_DISCONNECTED\\\\n'); };
    const { User } = require('./dist/app/modules/user/user.model');
    User.findOne = async () => ({ _id: 'test-admin' });
    require('./dist/server.js');
  `;
  const child = spawn(process.execPath, ["-e", childCode], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (data) => {
    output += data.toString();
  });
  child.stderr.on("data", (data) => {
    output += data.toString();
  });

  try {
    const exit = await waitForExit(child, 10_000, () => output);
    assert.equal(exit.code, 1, output);
    assert.match(output, /EADDRINUSE/);
    assert.match(output, /TEST_DB_DISCONNECTED/);
    assert.doesNotMatch(output, /Server is listening/);
  } finally {
    child.kill();
    await closeServer(occupiedServer);
  }
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  test(`${signal} closes the server and MongoDB connection`, async () => {
    await startMockedServer(signal);
  });
}

test("shutdown force-closes active HTTP connections after the timeout", async () => {
  await startMockedServer("SIGTERM", true);
});
