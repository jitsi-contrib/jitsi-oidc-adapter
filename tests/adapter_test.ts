import assert from "node:assert/strict";
import {
  ClientType,
  detectClientType,
  escapeHtml,
  generateHash,
  getMeetingUri,
  getSub,
} from "../src/adapter.ts";

// -----------------------------------------------------------------------------
// detectClientType
// -----------------------------------------------------------------------------
Deno.test("detectClientType: app flags in the state", () => {
  assert.equal(detectClientType({ room: "r", ios: true }), ClientType.ios);
  assert.equal(
    detectClientType({ room: "r", android: true }),
    ClientType.android,
  );
  assert.equal(
    detectClientType({ room: "r", electron: true }),
    ClientType.electron,
  );
});

Deno.test("detectClientType: browser without any app flag", () => {
  assert.equal(detectClientType({ room: "r" }), ClientType.browser);
  assert.equal(detectClientType({ room: "r", ios: false }), ClientType.browser);
});

// -----------------------------------------------------------------------------
// escapeHtml
// -----------------------------------------------------------------------------
Deno.test("escapeHtml: escapes the special characters", () => {
  assert.equal(
    escapeHtml(`<a href="x" title='y'>&</a>`),
    "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;",
  );
});

Deno.test("escapeHtml: escapes an existing entity again", () => {
  assert.equal(escapeHtml("&lt;"), "&amp;lt;");
});

Deno.test("escapeHtml: keeps a normal meeting URI", () => {
  const uri = "jitsi-meet://meet.example.com/team/room#adapter=true";
  assert.equal(escapeHtml(uri), uri);
});

// -----------------------------------------------------------------------------
// generateHash
// -----------------------------------------------------------------------------
Deno.test("generateHash: only the adapter flag without overrides", () => {
  assert.equal(generateHash(JSON.stringify({ room: "r" })), "adapter=true");
});

Deno.test("generateHash: keeps only the allowed overrides", () => {
  const state = {
    room: "r",
    tenant: "t",
    electron: true,
    jwt: "x",
    "config.startWithAudioMuted": true,
    "interfaceConfig.APP_NAME": "My Meet",
    "iceServers.replace": [{ urls: "turn:t" }],
    "configX.foo": 1,
  };

  assert.equal(
    generateHash(JSON.stringify(state)),
    "adapter=true" +
      "&config.startWithAudioMuted=true" +
      "&interfaceConfig.APP_NAME=%22My%20Meet%22" +
      "&iceServers.replace=%5B%7B%22urls%22%3A%22turn%3At%22%7D%5D",
  );
});

Deno.test("generateHash: encodes the special characters", () => {
  const state = { room: "r", "config.subject": `a&b#c "d"` };

  assert.equal(
    generateHash(JSON.stringify(state)),
    "adapter=true&config.subject=%22a%26b%23c%20%5C%22d%5C%22%22",
  );
});

Deno.test("generateHash: only the adapter flag for an invalid state", () => {
  const error = console.error;
  console.error = () => {};
  try {
    assert.equal(generateHash("not json"), "adapter=true");
  } finally {
    console.error = error;
  }
});

// -----------------------------------------------------------------------------
// getMeetingUri
// -----------------------------------------------------------------------------
const HOST = "meet.example.com";
const HASH = "adapter=true";
const JWT = "aaa.bbb.ccc";

Deno.test("getMeetingUri: browser without a token", () => {
  assert.equal(
    getMeetingUri(HOST, undefined, "room", undefined, HASH, ClientType.browser),
    "https://meet.example.com/room#adapter=true",
  );
});

Deno.test("getMeetingUri: browser with a token in the hash", () => {
  assert.equal(
    getMeetingUri(HOST, undefined, "room", JWT, HASH, ClientType.browser),
    "https://meet.example.com/room#adapter=true&jwt=%22aaa.bbb.ccc%22",
  );
});

Deno.test("getMeetingUri: tenant and extra slashes", () => {
  assert.equal(
    getMeetingUri(HOST, "/team//a/", "room", undefined, HASH, ClientType.ios),
    "org.jitsi.meet://meet.example.com/team/a/room#adapter=true",
  );
});

Deno.test("getMeetingUri: scheme of each app", () => {
  assert.equal(
    getMeetingUri(HOST, "", "room", JWT, HASH, ClientType.ios),
    "org.jitsi.meet://meet.example.com/room#adapter=true&jwt=%22aaa.bbb.ccc%22",
  );
  assert.equal(
    getMeetingUri(HOST, "", "room", JWT, HASH, ClientType.electron),
    "jitsi-meet://meet.example.com/room#adapter=true&jwt=%22aaa.bbb.ccc%22",
  );
});

Deno.test("getMeetingUri: android intent after the hash", () => {
  assert.equal(
    getMeetingUri(HOST, "", "room", JWT, HASH, ClientType.android),
    "intent://meet.example.com/room#adapter=true&jwt=%22aaa.bbb.ccc%22" +
      "#Intent;scheme=org.jitsi.meet;package=org.jitsi.meet;end",
  );
});

Deno.test("getMeetingUri: keeps an encoded room as it is", () => {
  assert.equal(
    getMeetingUri(HOST, "", "%C3%BCroom", undefined, HASH, ClientType.browser),
    "https://meet.example.com/%C3%BCroom#adapter=true",
  );
});

Deno.test("getMeetingUri: encodes a non-ASCII room", () => {
  assert.equal(
    getMeetingUri(
      HOST,
      "tak\u0131m",
      "\u015Fehir",
      undefined,
      HASH,
      ClientType.ios,
    ),
    "org.jitsi.meet://meet.example.com/tak%C4%B1m/%C5%9Fehir#adapter=true",
  );
});

// -----------------------------------------------------------------------------
// getSub
// -----------------------------------------------------------------------------
Deno.test("getSub: host without a tenant", () => {
  assert.equal(getSub(HOST, undefined), HOST);
  assert.equal(getSub(HOST, ""), HOST);
  assert.equal(getSub(HOST, "/"), HOST);
});

Deno.test("getSub: last folder of the tenant", () => {
  assert.equal(getSub(HOST, "team"), "team");
  assert.equal(getSub(HOST, "org/team"), "team");
  assert.equal(getSub(HOST, "org/team//"), "team");
});
