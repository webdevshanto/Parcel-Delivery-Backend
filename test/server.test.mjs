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
const {
  loginZodSchema,
  resetPasswordZodSchema,
} = cjsRequire("../dist/app/modules/auth/auth.validation");
const { ParcelServices } = cjsRequire(
  "../dist/app/modules/parcel/parcel.service"
);
const { UserServices } = cjsRequire(
  "../dist/app/modules/user/user.service"
);
const { AuthServices } = cjsRequire(
  "../dist/app/modules/auth/auth.service"
);
const { QueryBuilder } = cjsRequire("../dist/app/utils/QueryBuilder");
const { Role } = cjsRequire("../dist/app/modules/user/user.interface");
const { EStatus } = cjsRequire(
  "../dist/app/modules/parcel/parcel.interface"
);
const { AppError } = cjsRequire("../dist/app/errorHelpers/AppError");
const bcryptjs = cjsRequire("bcryptjs");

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

test("root route serves the ParcelFlow API dashboard", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => closeServer(server));

  const response = await globalThis.fetch(
    `http://127.0.0.1:${server.address().port}/`
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(html, /ParcelFlow — API Control Room/);
  assert.match(html, /API process/);
  assert.match(html, /\/parcel\/:trackingId/);
});

test("Postman collection and guide are available from the dashboard", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => closeServer(server));

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const collectionResponse = await globalThis.fetch(
    `${baseUrl}/postman/Parcel-Delivery-Backend.postman_collection.json`
  );
  const guideResponse = await globalThis.fetch(`${baseUrl}/postman/README.md`);

  assert.equal(collectionResponse.status, 200);
  assert.equal(guideResponse.status, 200);
  assert.match(collectionResponse.headers.get("content-type"), /application\/json/);
  assert.match(await guideResponse.text(), /Postman/);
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
  assert.equal(
    loginZodSchema.safeParse({
      email: "sender@example.test",
      password: "A2b@5678",
    }).success,
    true
  );
  assert.equal(
    resetPasswordZodSchema.safeParse({
      oldPassword: "old",
      newPassword: "weak",
    }).success,
    false
  );
});

test("senders can create parcels only for their own account", async (t) => {
  const senderId = "sender-id";
  t.mock.method(mongoose.model("User"), "findById", async () => ({
    _id: { toString: () => senderId },
    role: Role.SENDER,
  }));
  const createParcel = t.mock.method(
    mongoose.model("Parcel"),
    "create",
    async (payload) => payload
  );
  const payload = { sender: senderId, receiver: {} };

  await assert.rejects(
    ParcelServices.createParcelService(payload, {
      role: Role.SENDER,
      userId: "another-sender",
    }),
    (error) => error instanceof AppError && error.statusCode === 403
  );
  assert.equal(createParcel.mock.callCount(), 0);

  const created = await ParcelServices.createParcelService(payload, {
    role: Role.SENDER,
    userId: senderId,
  });
  assert.equal(created, payload);
  assert.equal(createParcel.mock.callCount(), 1);
});

test("user updates enforce ownership and privileged role rules", async (t) => {
  const targetId = "target-user";
  const targetUser = { _id: targetId, role: Role.SENDER };
  t.mock.method(mongoose.model("User"), "findById", async () => targetUser);
  const updateById = t.mock.method(
    mongoose.model("User"),
    "findByIdAndUpdate",
    async (_id, payload) => ({
      toObject: () => ({ ...payload, password: "hashed-password" }),
    })
  );

  await assert.rejects(
    UserServices.updateUser(
      targetId,
      { name: "Changed" },
      { userId: "other-user", role: Role.SENDER }
    ),
    (error) => error instanceof AppError && error.statusCode === 403
  );
  await assert.rejects(
    UserServices.updateUser(
      targetId,
      { isDeleted: false },
      { userId: targetId, role: Role.SENDER }
    ),
    (error) => error instanceof AppError && error.statusCode === 403
  );
  targetUser.role = Role.SUPER_ADMIN;
  await assert.rejects(
    UserServices.updateUser(
      targetId,
      { name: "Changed" },
      { userId: "admin-id", role: Role.ADMIN }
    ),
    (error) => error instanceof AppError && error.statusCode === 403
  );
  targetUser.role = Role.SENDER;
  await assert.rejects(
    UserServices.updateUser(
      targetId,
      { role: Role.SUPER_ADMIN },
      { userId: "admin-id", role: Role.ADMIN }
    ),
    (error) => error instanceof AppError && error.statusCode === 403
  );
  assert.equal(updateById.mock.callCount(), 0);

  const updated = await UserServices.updateUser(
    targetId,
    { role: Role.ADMIN },
    { userId: "root-id", role: Role.SUPER_ADMIN }
  );
  assert.deepEqual(updated, { role: Role.ADMIN });
});

test("registration normalizes email and never returns a password hash", async (t) => {
  t.mock.method(mongoose.model("User"), "findOne", async () => null);
  t.mock.method(mongoose.model("User"), "create", async (payload) => ({
    toObject: () => ({ _id: "new-user", ...payload }),
  }));

  const created = await UserServices.createUserService({
    name: "Test Sender",
    email: "  Sender@Example.Test ",
    password: "Test@1234",
    role: Role.SENDER,
    auths: [],
  });

  assert.equal(created.email, "sender@example.test");
  assert.equal("password" in created, false);
});

test("admin parcel status updates write the new status to history", async (t) => {
  const currentParcel = {
    currentStatus: EStatus.REQUESTED,
    sender: { equals: () => false },
  };
  t.mock.method(mongoose.model("Parcel"), "findOne", async () => currentParcel);
  let updateDocument;
  t.mock.method(mongoose.model("Parcel"), "findOneAndUpdate", (...args) => {
    const query = {
      populate() {
        return query;
      },
      lean: async () => ({ currentStatus: EStatus.APPROVED }),
    };
    updateDocument = args;
    return query;
  });

  await ParcelServices.updateParcelService({
    user: { userId: "admin-id", role: Role.ADMIN },
    params: { trkId: "TRK-TEST" },
    body: { currentStatus: EStatus.APPROVED },
  });

  assert.equal(updateDocument[1].$set.currentStatus, EStatus.APPROVED);
  assert.equal(
    updateDocument[1].$push.statusLog.status,
    EStatus.APPROVED
  );
  assert.ok(
    mongoose.model("Parcel").schema.path("receiverConfirmationDate")
  );
});

test("delivery personnel can only advance parcels assigned to them", async (t) => {
  const unassignedParcel = {
    currentStatus: EStatus.APPROVED,
    sender: { equals: () => false },
  };
  t.mock.method(mongoose.model("Parcel"), "findOne", async () => unassignedParcel);
  let updateDocument;
  const updateParcel = t.mock.method(
    mongoose.model("Parcel"),
    "findOneAndUpdate",
    (...args) => {
      updateDocument = args;
      const query = {
        populate() {
          return query;
        },
        lean: async () => ({ currentStatus: EStatus.PICKED }),
      };
      return query;
    }
  );

  await assert.rejects(
    ParcelServices.updateParcelService({
      user: { userId: "driver-id", role: Role.DELIVERY_MAN },
      params: { trkId: "TRK-TEST" },
      body: { currentStatus: EStatus.PICKED },
    }),
    (error) => error instanceof AppError && error.statusCode === 403
  );
  assert.equal(updateParcel.mock.callCount(), 0);

  const assignedParcel = {
    currentStatus: EStatus.APPROVED,
    deliveryMan: { equals: (id) => id === "driver-id" },
    sender: { equals: () => false },
  };
  unassignedParcel.deliveryMan = assignedParcel.deliveryMan;

  await assert.rejects(
    ParcelServices.updateParcelService({
      user: { userId: "driver-id", role: Role.DELIVERY_MAN },
      params: { trkId: "TRK-TEST" },
      body: { currentStatus: EStatus.IN_TRANSIT },
    }),
    (error) => error instanceof AppError && error.statusCode === 400
  );
  assert.equal(updateParcel.mock.callCount(), 0);

  await ParcelServices.updateParcelService({
    user: { userId: "driver-id", role: Role.DELIVERY_MAN },
    params: { trkId: "TRK-TEST" },
    body: { currentStatus: EStatus.PICKED },
  });
  assert.equal(updateDocument[1].$set.currentStatus, EStatus.PICKED);
  assert.equal(updateDocument[1].$push.statusLog.status, EStatus.PICKED);
});

test("admins cannot skip parcel lifecycle states", async (t) => {
  t.mock.method(mongoose.model("Parcel"), "findOne", async () => ({
    currentStatus: EStatus.REQUESTED,
    sender: { equals: () => false },
  }));
  const updateParcel = t.mock.method(
    mongoose.model("Parcel"),
    "findOneAndUpdate",
    async () => null
  );

  await assert.rejects(
    ParcelServices.updateParcelService({
      user: { userId: "admin-id", role: Role.ADMIN },
      params: { trkId: "TRK-TEST" },
      body: { currentStatus: EStatus.DELIVERED },
    }),
    (error) => error instanceof AppError && error.statusCode === 400
  );
  assert.equal(updateParcel.mock.callCount(), 0);
});

test("admins can approve a parcel and assign an active delivery person", async (t) => {
  const parcel = {
    currentStatus: EStatus.REQUESTED,
    sender: { equals: () => false },
  };
  t.mock.method(mongoose.model("Parcel"), "findOne", async () => parcel);
  t.mock.method(mongoose.model("User"), "findById", async () => ({
    _id: "driver-id",
    role: Role.DELIVERY_MAN,
    isActive: "ACTIVE",
    isDeleted: false,
  }));
  let updateDocument;
  t.mock.method(mongoose.model("Parcel"), "findOneAndUpdate", (...args) => {
    updateDocument = args;
    const query = {
      populate() {
        return query;
      },
      lean: async () => ({ currentStatus: EStatus.APPROVED }),
    };
    return query;
  });

  await ParcelServices.updateParcelService({
    user: { userId: "admin-id", role: Role.ADMIN },
    params: { trkId: "TRK-TEST" },
    body: {
      currentStatus: EStatus.APPROVED,
      deliveryMan: "driver-id",
    },
  });

  assert.equal(updateDocument[1].$set.currentStatus, EStatus.APPROVED);
  assert.equal(updateDocument[1].$set.deliveryMan, "driver-id");
  assert.equal(updateDocument[1].$push.statusLog.status, EStatus.APPROVED);
});

test("recipients cannot confirm delivery for another email address", async (t) => {
  t.mock.method(mongoose.model("Parcel"), "findOne", async () => ({
    currentStatus: EStatus.IN_TRANSIT,
    receiver: { email: "someone-else@example.test" },
    sender: { equals: () => false },
  }));
  const updateParcel = t.mock.method(
    mongoose.model("Parcel"),
    "findOneAndUpdate",
    async () => null
  );

  await assert.rejects(
    ParcelServices.updateParcelService({
      user: { userId: "recipient-id", email: "recipient@example.test", role: Role.RECIVER },
      params: { trkId: "TRK-TEST" },
      body: { currentStatus: EStatus.DELIVERED },
    }),
    (error) => error instanceof AppError && error.statusCode === 403
  );
  assert.equal(updateParcel.mock.callCount(), 0);
});

test("recipient confirmation records delivery and recipient history", async (t) => {
  const parcel = {
    _id: "parcel-id",
    currentStatus: EStatus.IN_TRANSIT,
    receiver: { email: "recipient@example.test" },
    sender: { equals: () => false },
  };
  t.mock.method(mongoose.model("Parcel"), "findOne", async () => parcel);
  let updateDocument;
  t.mock.method(mongoose.model("Parcel"), "findOneAndUpdate", (...args) => {
    updateDocument = args;
    const query = {
      populate() {
        return query;
      },
      lean: async () => ({ currentStatus: EStatus.DELIVERED }),
    };
    return query;
  });
  let historyUpdate;
  t.mock.method(
    mongoose.model("User"),
    "findOneAndUpdate",
    async (...args) => {
      historyUpdate = args;
    }
  );

  await ParcelServices.updateParcelService({
    user: {
      userId: "recipient-id",
      email: "recipient@example.test",
      role: Role.RECIVER,
    },
    params: { trkId: "TRK-TEST" },
    body: { currentStatus: EStatus.DELIVERED },
  });

  assert.equal(updateDocument[1].$set.currentStatus, EStatus.DELIVERED);
  assert.ok(updateDocument[1].$set.receiverConfirmationDate instanceof Date);
  assert.equal(historyUpdate[0].email, "recipient@example.test");
  assert.equal(historyUpdate[1].$addToSet.deliveryHistory, "parcel-id");
});

test("query metadata counts documents matching search and filters", async (t) => {
  const parcelModel = mongoose.model("Parcel");
  let receivedFilter;
  t.mock.method(parcelModel, "countDocuments", async (filter) => {
    receivedFilter = filter;
    return 3;
  });

  const queryBuilder = new QueryBuilder(parcelModel.find(), {
    searchTerm: "receiver@example.com",
    page: "2",
    limit: "2",
  });
  queryBuilder
    .search(["receiver.email"])
    .filter({ sender: "sender-id" })
    .paginate();

  const meta = await queryBuilder.getMeta();
  assert.equal(meta.total, 3);
  assert.equal(meta.totalPage, 2);
  assert.equal(receivedFilter.sender, "sender-id");
  assert.equal(
    receivedFilter.$or[0]["receiver.email"].$regex,
    "receiver@example.com"
  );
});

test("password reset reports missing users and waits for persistence", async (t) => {
  let userToReturn = null;
  t.mock.method(
    mongoose.model("User"),
    "findById",
    async () => userToReturn
  );
  await assert.rejects(
    AuthServices.resetPassword("Old@1234", "New@1234", {
      userId: "missing-user",
    }),
    (error) => error instanceof AppError && error.statusCode === 404
  );
  userToReturn = { password: undefined };
  await assert.rejects(
    AuthServices.resetPassword("Old@1234", "New@1234", {
      userId: "google-only-user",
    }),
    (error) => error instanceof AppError && error.statusCode === 400
  );

  const currentHash = await bcryptjs.hash("Old@1234", 4);
  let saved = false;
  const user = {
    password: currentHash,
    async save() {
      await new Promise((resolve) => setTimeout(resolve, 25));
      saved = true;
    },
  };
  userToReturn = user;

  await AuthServices.resetPassword("Old@1234", "New@5678", {
    userId: "existing-user",
  });
  assert.equal(saved, true);
  assert.equal(await bcryptjs.compare("New@5678", user.password), true);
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
