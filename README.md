# EduLens Backend — Student Notes to Living Profile

A small REST API with exactly the two endpoints from the assessment brief.
A student sends a short note; the API extracts structured profile items
(skills, interests, experiences, goals), updates their profile without
erasing history or saving duplicates, and can return the current profile
with a "what changed recently" log.

**Stack:** Node.js + TypeScript + Express + SQLite (Node's built-in
`node:sqlite` driver, so there is no database server to install and no
native module to compile). Extraction is a local rule-based helper, so
**no AI API key and no cost** are needed to run it. See
[AI_WORKFLOW.md](AI_WORKFLOW.md) for how AI was used and what would change
with real AI calls at scale.

## Run it

Requires Node.js **22.5 or newer** (check with `node --version`).

```bash
npm install
npm run dev
```

The server starts on <http://localhost:3000> and creates its database at
`./data/edulens.db` on first use. Configuration is optional — copy
`.env.example` to `.env` only if you want to change the port, database
path, or maximum note length.

Production-style run:

```bash
npm run build
npm start
```

## Try the two endpoints

### 1. Send a note

```bash
curl -X POST http://localhost:3000/students/demo/updates \
  -H "Content-Type: application/json" \
  -d '{"note": "I dropped biology club, built a Discord bot in TypeScript, and now want a remote backend internship."}'
```

On Windows PowerShell, use `curl.exe` (plain `curl` is a different command
there), or:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/students/demo/updates `
  -ContentType "application/json" `
  -Body '{"note":"I dropped biology club, built a Discord bot in TypeScript, and now want a remote backend internship."}'
```

Response (`201 Created`; the student is created by their first note —
there is deliberately no separate create-student endpoint):

```json
{
  "studentId": "demo",
  "updateId": 1,
  "duplicate": false,
  "extracted": {
    "skills": ["TypeScript"],
    "interests": [],
    "experiences": ["Built a Discord bot"],
    "goals": ["Remote backend internship"],
    "removedSkills": [],
    "removedInterests": ["Biology"],
    "removedExperiences": [],
    "removedGoals": []
  },
  "changes": {
    "added": [
      { "action": "added", "category": "skill", "value": "TypeScript" },
      { "action": "added", "category": "experience", "value": "Built a Discord bot" },
      { "action": "added", "category": "goal", "value": "Remote backend internship" }
    ],
    "removed": [],
    "alreadyPresent": []
  },
  "profile": {
    "skills": ["TypeScript"],
    "interests": [],
    "experiences": ["Built a Discord bot"],
    "goals": ["Remote backend internship"]
  }
}
```

Note that Biology is **not** added as an interest: the extractor works
clause by clause, so "dropped biology club" is a removal, while the other
clauses still contribute the skill, experience and goal.

### 2. Get the profile

```bash
curl http://localhost:3000/students/demo/profile
```

```json
{
  "studentId": "demo",
  "profile": {
    "skills": ["TypeScript"],
    "interests": [],
    "experiences": ["Built a Discord bot"],
    "goals": ["Remote backend internship"]
  },
  "recentChanges": [
    {
      "action": "added",
      "category": "goal",
      "value": "Remote backend internship",
      "sourceNote": "I dropped biology club, built a Discord bot in TypeScript, and now want a remote backend internship.",
      "createdAt": "2026-12-30T05:42:00.665Z"
    }
  ]
}
```

`recentChanges` (newest first, up to 20) shows which note added, removed
or re-added each item. A ready-made set of requests is in
[`requests.http`](requests.http) for VS Code REST Client / Bruno-style tools.

## Tests

```bash
npm test
npm run typecheck
```

Four tests, each against the real app with a throwaway in-memory database:

1. A normal note creates the student and fills the profile (and a dropped
   interest is not added).
2. Duplicates are not saved twice, and a changed mind removes the old item.
3. Empty, oversized and malformed input get helpful errors, not crashes.
4. Broken extractor output (bad JSON / wrong shape) saves nothing.

## Design decisions

### Database (SQLite, plain relational tables)

| Table | Purpose |
| --- | --- |
| `students` | One row per student, created on their first note. |
| `student_updates` | Every note ever sent, plus the JSON extracted from it. History is never overwritten. |
| `profile_items` | The current profile: one row per item, `UNIQUE(student, category, normalized_value)`. Removed items keep their row with `status = 'removed'`. |
| `profile_changes` | The change log behind `recentChanges`: which note did what to which item. |

The schema is ordinary SQL and would move to PostgreSQL with only a driver
change. SQLite was chosen so a reviewer can run everything with one
`npm install` — no server, no credentials, no Docker.

### Updating a profile safely

- Each note is applied in **one transaction**: note, items and change log
  are all saved, or none are.
- Sending the **exact same note twice in a row** is treated as an
  accidental double-submit: `200` with `"duplicate": true`, nothing new saved.
- An item that is **already active** is never duplicated (the unique
  constraint backs this up); it is reported under `changes.alreadyPresent`.
- **Removals** ("I dropped biology club", "I no longer want a frontend
  internship") flip the item to `removed` instead of deleting it, so the
  history survives and re-adding it later is logged as `re_added`.
  A removal matches an existing item exactly or by containment, so wording
  does not have to be identical. Removing something never recorded is not
  an error.
- A **goal clause is not a skill/interest**: "I want a data science
  internship" adds a goal, not a Data Science interest, and "I want to
  learn Python" does not claim Python as a current skill.

### Extraction, and swapping in a real AI API

Extraction sits behind one small interface (`NoteExtractor` in
`src/extractor.ts`). The default `RuleBasedExtractor` is free and offline:
a known-skills/interests dictionary plus a few sentence patterns
("built …", "learning …", "interested in …", "I want …"), applied clause
by clause so removals work.

Whatever an extractor returns is treated as untrusted and validated with
Zod before it can touch the database. If a future Gemini/OpenRouter call
returns text that is not JSON, or JSON with the wrong shape, the API
returns `502 EXTRACTION_FAILED` and **saves nothing** instead of crashing
or half-updating a profile. Adding a real AI extractor means writing one
new class; validation, storage and the endpoints do not change.

### Validation and errors

All errors use one shape: `{ "error": { "code", "message", "details"? } }`.

| Case | Result |
| --- | --- |
| Empty / whitespace-only note, note over 1000 chars, missing or non-string `note`, unexpected fields | `400 INVALID_NOTE` |
| Body is not valid JSON | `400 INVALID_JSON` |
| Body over 16 KB | `413 BODY_TOO_LARGE` |
| Student id with characters other than letters, numbers, `-`, `_` (max 64) | `400 INVALID_STUDENT_ID` |
| Profile requested for a student who has never sent a note | `404 STUDENT_NOT_FOUND` |
| Extractor returns unusable output | `502 EXTRACTION_FAILED`, nothing saved |

### Deliberately skipped (per the brief)

No login/JWT auth, no frontend, no Docker setup, no extra CRUD endpoints.
`GET /health` exists only as a liveness check.

## Project structure

```text
src/
  server.ts          entry point: config from env, start listening
  app.ts             the two endpoints, validation, error handling
  extractor.ts       NoteExtractor interface, rule-based extractor, output validation
  profileService.ts  apply a note to a profile (transaction, dedupe, removals)
  db.ts              SQLite schema
tests/
  api.test.ts        the four tests above
requests.http        sample requests
AI_WORKFLOW.md       how AI was used, and next steps at scale
.env.example         optional configuration
```

## Known limitations

- The rule-based extractor only knows the skills/interests in its
  dictionary and a few sentence patterns. A note phrased very differently
  may extract nothing; the note is still logged and the profile is left
  unchanged rather than guessed at.
- There is no authentication, so anyone who knows a student id can read or
  update that profile. That is per the brief for this assessment; it is
  the first thing to add before real students use it.
