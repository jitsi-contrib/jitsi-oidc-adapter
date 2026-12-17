import assert from "node:assert/strict";
import { createContext } from "../src/context.ts";

Deno.test("createContext: user from the user info", () => {
  const context = createContext({
    sub: "u1",
    name: " Jane Doe ",
    preferred_username: "jane",
    email: " jane@example.com ",
    picture: " https://example.com/jane.png ",
  });

  assert.deepEqual(context, {
    user: {
      id: "u1",
      name: "Jane Doe",
      email: "jane@example.com",
      avatar: "https://example.com/jane.png",
      lobby_bypass: true,
      security_bypass: true,
    },
  });
});

Deno.test("createContext: username when there is no name", () => {
  const context = createContext({
    sub: "u1",
    name: "  ",
    preferred_username: "jane",
  });

  assert.equal(context.user.name, "jane");
});

Deno.test("createContext: empty values when the user info has only sub", () => {
  const context = createContext({ sub: "u1" });

  assert.equal(context.user.name, "");
  assert.equal(context.user.email, "");
  assert.equal(context.user.avatar, "");
});
