import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { openDatabase } from "../src/db.js";
import type { NoteExtractor } from "../src/extractor.js";

/** Start the real app on a random port with a throwaway in-memory DB. */
async function startServer(extractor?: NoteExtractor) {
  const db = openDatabase(":memory:");
  const app = createApp({ db, extractor });
  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No server address");
  return {
    base: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
      }),
  };
}

async function postNote(base: string, studentId: string, note: unknown) {
  const response = await fetch(`${base}/students/${studentId}/updates`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ note }),
  });
  return { status: response.status, body: (await response.json()) as any };
}

let server: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  server = await startServer();
});
after(async () => {
  await server.close();
});

test("a normal note creates the student and fills the profile", async () => {
  const { status, body } = await postNote(
    server.base,
    "hasin",
    "I dropped biology club, built a Discord bot in TypeScript, and now want a remote backend internship.",
  );

  assert.equal(status, 201);
  assert.equal(body.duplicate, false);
  assert.deepEqual(body.profile.skills, ["TypeScript"]);
  assert.deepEqual(body.profile.experiences, ["Built a Discord bot"]);
  assert.deepEqual(body.profile.goals, ["Remote backend internship"]);
  // Biology was dropped in the note, so it must not be added as an interest.
  assert.deepEqual(body.profile.interests, []);

  const profileResponse = await fetch(`${server.base}/students/hasin/profile`);
  assert.equal(profileResponse.status, 200);
  const profileBody = (await profileResponse.json()) as any;
  assert.deepEqual(profileBody.profile.skills, ["TypeScript"]);
  assert.ok(profileBody.recentChanges.length >= 3);
  assert.match(profileBody.recentChanges[0].sourceNote, /Discord bot/);
});

test("duplicates are not saved twice, and a changed mind removes the old item", async () => {
  await postNote(server.base, "ayesha", "I am interested in biology and learning Python.");

  // Exact same note again: accidental double-submit.
  const duplicate = await postNote(
    server.base,
    "ayesha",
    "I am interested in biology and learning Python.",
  );
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.duplicate, true);
  assert.deepEqual(duplicate.body.profile.skills, ["Python"]);
  assert.deepEqual(duplicate.body.profile.interests, ["Biology"]);

  // New note, same skill, but biology is dropped now.
  const changed = await postNote(
    server.base,
    "ayesha",
    "I dropped biology club and I am still learning Python. I want a data science internship.",
  );
  assert.equal(changed.status, 201);
  assert.deepEqual(changed.body.profile.skills, ["Python"]); // still only once
  assert.deepEqual(changed.body.profile.interests, []); // biology removed
  assert.deepEqual(changed.body.profile.goals, ["Data science internship"]);
  assert.ok(
    changed.body.changes.alreadyPresent.some(
      (item: { category: string; value: string }) =>
        item.category === "skill" && item.value === "Python",
    ),
  );
  assert.ok(
    changed.body.changes.removed.some(
      (item: { category: string; value: string }) =>
        item.category === "interest" && item.value === "Biology",
    ),
  );
});

test("empty, oversized and malformed input get helpful errors, not crashes", async () => {
  const empty = await postNote(server.base, "hasin", "   ");
  assert.equal(empty.status, 400);
  assert.equal(empty.body.error.code, "INVALID_NOTE");

  const tooLong = await postNote(server.base, "hasin", "x".repeat(1001));
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.body.error.code, "INVALID_NOTE");

  const wrongType = await postNote(server.base, "hasin", 42);
  assert.equal(wrongType.status, 400);

  const malformed = await fetch(`${server.base}/students/hasin/updates`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{ this is not json",
  });
  assert.equal(malformed.status, 400);
  assert.equal(((await malformed.json()) as any).error.code, "INVALID_JSON");

  const unknown = await fetch(`${server.base}/students/nobody/profile`);
  assert.equal(unknown.status, 404);
  assert.equal(((await unknown.json()) as any).error.code, "STUDENT_NOT_FOUND");

  // Server is still alive and the earlier profile is untouched.
  const health = await fetch(`${server.base}/health`);
  assert.equal(health.status, 200);
});

test("broken extractor output (bad JSON / wrong shape) saves nothing", async () => {
  for (const broken of ["{ not json", { skills: "TypeScript" }, { surprise: [] }]) {
    const brokenServer = await startServer({
      extract: () => broken,
    });
    try {
      const { status, body } = await postNote(
        brokenServer.base,
        "hasin",
        "I built a Discord bot in TypeScript.",
      );
      assert.equal(status, 502);
      assert.equal(body.error.code, "EXTRACTION_FAILED");

      // Nothing was saved: the student does not even exist yet.
      const profile = await fetch(`${brokenServer.base}/students/hasin/profile`);
      assert.equal(profile.status, 404);
    } finally {
      await brokenServer.close();
    }
  }
});
