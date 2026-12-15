import assert from "node:assert/strict";
import {
  ClientType,
  detectClientType,
  escapeHtml,
  generateHash,
  getBackendSafeRoomName,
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
  assert.equal(generateHash({ room: "r" }), "adapter=true");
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
    generateHash(state),
    "adapter=true" +
      "&config.startWithAudioMuted=true" +
      "&interfaceConfig.APP_NAME=%22My%20Meet%22" +
      "&iceServers.replace=%5B%7B%22urls%22%3A%22turn%3At%22%7D%5D",
  );
});

Deno.test("generateHash: encodes the special characters", () => {
  const state = { room: "r", "config.subject": `a&b#c "d"` };

  assert.equal(
    generateHash(state),
    "adapter=true&config.subject=%22a%26b%23c%20%5C%22d%5C%22%22",
  );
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
// getBackendSafeRoomName
// -----------------------------------------------------------------------------
Deno.test("getBackendSafeRoomName: same result for raw and encoded", () => {
  const safe = "besprechung-%c3%bcbung";
  assert.equal(getBackendSafeRoomName("Besprechung-\u00DCbung"), safe);
  assert.equal(getBackendSafeRoomName("Besprechung-%C3%9Cbung"), safe);
  assert.equal(getBackendSafeRoomName("besprechung-%c3%bcbung"), safe);
});

Deno.test("getBackendSafeRoomName: ASCII room", () => {
  assert.equal(getBackendSafeRoomName("MyRoom"), "myroom");
  assert.equal(getBackendSafeRoomName("my%20room"), "my%20room");
});

Deno.test("getBackendSafeRoomName: removes the characters not allowed", () => {
  assert.equal(getBackendSafeRoomName("Emrah's(room)!"), "emrahsroom");
  // Jitsi removes them before decoding, so encoded ones stay.
  assert.equal(getBackendSafeRoomName("a%27b%28c"), "a'b(c");
});

Deno.test("getBackendSafeRoomName: keeps a room that is not encoded", () => {
  assert.equal(getBackendSafeRoomName("100%"), "100%25");
});

Deno.test("getBackendSafeRoomName: normalizes the characters", () => {
  // The ligature fi becomes f and i.
  assert.equal(getBackendSafeRoomName("\uFB01le"), "file");
});

// The expected values come from Jitsi's own getBackendSafeRoomName, run on
// the same URL paths.
Deno.test("getBackendSafeRoomName: same as Jitsi for the edge cases", () => {
  const cases: [string, string][] = [
    // Lowercasing the Turkish capital I adds a combining dot.
    ["%C4%B0stanbul", "i%cc%87stanbul"],
    ["\u0130stanbul", "i%cc%87stanbul"],
    // An encoded slash or question mark stays encoded.
    ["a%2Fb", "a%2fb"],
    ["a%3Fb", "a%3fb"],
    // Decoded only once.
    ["a%2541", "a%2541"],
  ];

  for (const [room, safe] of cases) {
    assert.equal(getBackendSafeRoomName(room), safe, room);
  }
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

Deno.test("getSub: tenant as Jitsi names it", () => {
  assert.equal(getSub(HOST, "Team"), "team");
  assert.equal(getSub(HOST, "\u00DCbung"), "\u00FCbung");
  assert.equal(getSub(HOST, "%C3%9Cbung"), "\u00FCbung");
  assert.equal(getSub(HOST, "Org.Unit"), "org_unit");
  assert.equal(getSub(HOST, "100%"), "100%");
});
