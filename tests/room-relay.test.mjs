import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { io as createClient } from "socket.io-client";
import test from "node:test";
import { attachRoomRelay } from "../src/backend/room-relay.js";
import { decryptData, encryptData, generateEncryptionKey } from "../src/crypto/aes-gcm.js";

function nextEvent(socket, eventName) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, onEvent);
      reject(new Error(`Timed out waiting for ${eventName}`));
    }, 5000);
    const onEvent = (...args) => {
      clearTimeout(timer);
      resolve(args);
    };
    socket.once(eventName, onEvent);
  });
}

async function withRelay(run) {
  const server = createServer();
  const relay = attachRoomRelay(server);
  const clients = [];
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}`;

  try {
    await run({
      connect: async () => {
        const socket = createClient(url, {
          path: "/api/socket.io",
          autoConnect: false,
          reconnection: false,
          transports: ["websocket"],
        });
        clients.push(socket);
        const initialized = nextEvent(socket, "init-room");
        const connected = once(socket, "connect");
        socket.connect();
        await connected;
        await initialized;
        return socket;
      },
    });
  } finally {
    for (const socket of clients) socket.disconnect();
    await new Promise((resolve) => relay.close(resolve));
  }
}

test("sends init-room, first-in-room, and member updates as clients join", async () => {
  await withRelay(async ({ connect }) => {
    const first = await connect();
    const firstRoom = nextEvent(first, "first-in-room");
    const firstMembers = nextEvent(first, "room-user-change");
    first.emit("join-room", "room-1");
    assert.deepEqual(await firstRoom, []);
    assert.deepEqual((await firstMembers)[0], [first.id]);

    const firstNewUser = nextEvent(first, "new-user");
    const firstMembersAfterJoin = nextEvent(first, "room-user-change");
    const second = await connect();
    const secondMembers = nextEvent(second, "room-user-change");
    second.emit("join-room", "room-1");

    assert.deepEqual(await firstNewUser, [second.id]);
    assert.deepEqual((await firstMembersAfterJoin)[0], [first.id, second.id]);
    assert.deepEqual((await secondMembers)[0], [first.id, second.id]);
  });
});

test("relays room broadcasts and removes disconnected sockets", async () => {
  await withRelay(async ({ connect }) => {
    const first = await connect();
    const firstRoom = nextEvent(first, "first-in-room");
    const firstInitialMembers = nextEvent(first, "room-user-change");
    first.emit("join-room", "room-1");
    await firstRoom;
    await firstInitialMembers;

    const firstJoin = nextEvent(first, "new-user");
    const firstMembers = nextEvent(first, "room-user-change");
    const second = await connect();
    const secondMembers = nextEvent(second, "room-user-change");
    second.emit("join-room", "room-1");
    await firstJoin;
    await firstMembers;
    await secondMembers;

    const encryptedPayload = Uint8Array.from([1, 2, 128, 255]);
    const iv = Uint8Array.from({ length: 12 }, (_, index) => index);
    const received = nextEvent(first, "client-broadcast");
    second.emit("server-broadcast", "room-1", encryptedPayload, iv);
    const [ciphertext, receivedIV] = await received;
    assert.deepEqual(new Uint8Array(ciphertext), encryptedPayload);
    assert.deepEqual(new Uint8Array(receivedIV), iv);

    const leftRoom = nextEvent(first, "room-user-change");
    second.disconnect();
    assert.deepEqual((await leftRoom)[0], [first.id]);
  });
});

test("relays volatile pointer updates between clients in the same room", async () => {
  await withRelay(async ({ connect }) => {
    const first = await connect();
    const firstRoom = nextEvent(first, "first-in-room");
    const firstMembers = nextEvent(first, "room-user-change");
    first.emit("join-room", "pointer-room");
    await firstRoom;
    await firstMembers;

    const second = await connect();
    const joined = nextEvent(first, "room-user-change");
    const secondMembers = nextEvent(second, "room-user-change");
    second.emit("join-room", "pointer-room");
    await joined;
    await secondMembers;

    const pointerUpdate = {
      type: "MOUSE_LOCATION",
      payload: {
        pointer: { x: 123, y: 234, tool: "pointer" },
        button: "down",
        socketId: second.id,
      },
    };
    const key = await generateEncryptionKey();
    const encrypted = await encryptData(key, JSON.stringify(pointerUpdate));
    const received = nextEvent(first, "client-broadcast");
    second.emit(
      "server-volatile-broadcast",
      "pointer-room",
      encrypted.encryptedBuffer,
      encrypted.iv,
    );
    const [encryptedPayload, iv] = await received;
    const decryptedPayload = await decryptData(iv, encryptedPayload, key);
    assert.deepEqual(
      JSON.parse(new TextDecoder().decode(decryptedPayload)),
      pointerUpdate,
    );
    assert.deepEqual(new Uint8Array(iv), encrypted.iv);
  });
});
