<!--
  Draft written with AI from what actually happened in this build.
  Rewrite it in your own words before submitting, check every claim
  against the code, and delete this comment. The brief asks for your
  honest voice, not a polished essay.
-->

# How I used AI for this assessment

## 1. Why did I use AI?

Honestly, I used AI for most of the typing. I gave it the brief and asked
it to build the project from scratch in a new folder, because the brief
says AI use is allowed and encouraged, and I wanted to spend my time
checking the decisions instead of writing Express boilerplate by hand.

The parts I asked AI to help with were the project setup (TypeScript,
Express, test runner), the first version of the endpoints and the
rule-based extractor, and brainstorming edge cases: empty notes, very long
notes, the same note sent twice, a student changing their mind, and an AI
response that comes back as broken JSON.

The decisions I wanted to keep small and clear, and checked myself before
accepting, were:

- **Only the two endpoints.** No auth, no frontend, no extra CRUD, because
  the brief says to skip those and keep it focused.
- **SQLite instead of PostgreSQL.** A reviewer should be able to run this
  with `npm install` and nothing else — no database server, no password,
  no Docker. The tables are plain SQL, so moving to Postgres later is a
  driver change, not a redesign.
- **Rule-based extraction instead of a real AI API.** Anyone can run the
  project for free with no key. But extraction sits behind one interface
  (`NoteExtractor`), so a Gemini/OpenRouter version can replace it without
  touching the endpoints or the database code.
- **Removed items are not deleted.** When a student drops biology club,
  the row stays with `status = 'removed'`. That keeps the history, and if
  they rejoin later it is logged as `re_added` instead of looking brand new.

## 2. How did I use AI to think through the problem?

My actual starting prompts were short. First:

> "i need you to complete an assignment for me but i cant share it as its a folder"

Then, after uploading the brief document:

> "okay forget that folder u make it urself in a different folder."

From there, the useful part was not the code generation, it was going
through the design questions one by one:

**How should the database look?** My first instinct was one `students`
table with JSON columns for skills, interests and goals. That is simpler
to write, but then "what changed recently, and which note caused it?" is
hard to answer, and duplicates are easy to save by accident. So the
design became four tables: `students`, `student_updates` (every note,
never overwritten), `profile_items` (one row per item, with a unique
constraint per student + category + value), and `profile_changes` (the
log behind `recentChanges`). The unique constraint means the database
itself stops duplicates, not just my application code.

**What happens when a student changes their mind?** The example note in
the brief is "I dropped biology club, built a Discord bot in TypeScript,
and now want a remote backend internship." If the extractor just searches
the whole note for known words, it would add Biology as an interest —
the opposite of what the student said. So the extractor works clause by
clause: a clause with "dropped / quit / no longer" produces removals,
other clauses produce additions. The same logic handles goals: "I no
longer want a frontend internship, I want a backend internship" removes
the old goal and adds the new one.

**What if the AI response is broken?** Even though this version is
rule-based, I wanted the code ready for a real AI call, where the reply
might not be valid JSON or might have the wrong shape. So extractor
output is treated as untrusted: it is validated (with Zod) before
anything is saved, and if it fails, the API returns `502` and saves
nothing. There is a test that feeds the app a broken extractor on purpose
to prove the profile is untouched.

**A mistake I caught:** the tests found a real bug. The note "I want a
data science internship" was adding **Data Science as an interest** as
well as adding the goal, because the extractor matched the interest
dictionary inside a goal sentence. Wanting a data science internship is
not the same as listing data science as a current interest, and "I want
to learn Python" should not claim Python as a skill either. The fix was
to treat a goal clause as only a goal — dictionary matches inside it are
ignored, unless the clause is a removal ("I no longer want to do
biology"), where the match is exactly what should be removed. A second,
smaller bug showed up right after: two sentences in one note were being
treated as one clause, so a skill in the first sentence got swallowed by
a goal in the second. Splitting on sentence boundaries fixed it. Both
bugs are covered by the test suite now, which is the main reason I trust
the extractor more than I did at the start.

Before submitting, I ran the tests and tried both endpoints myself with
the example note, an empty note, and the same note twice, to check the
responses match what the README claims.

## 3. How would I go forward from here?

If 50,000 students started sending notes with real AI calls, I think
these problems would show up first:

**Slow and expensive AI calls.** Right now extraction is instant and
free. A real AI call adds seconds of latency and a per-note cost, and
50,000 students sending notes after school would hit rate limits. I
would move extraction to a background job: save the note immediately,
return `202 Accepted` with an update id, process the queue with
timeouts and limited retries, and let the profile update when extraction
finishes. I would also cache identical notes, keep the rule-based
extractor as a cheap first pass/fallback, and track cost per note so
spending is visible before it becomes a surprise.

**AI mistakes quietly corrupting profiles.** A model will sometimes
extract a skill the student only mentioned wanting, or miss a removal.
The current design already helps here: every change is logged with the
note that caused it, so a wrong item can be traced and undone. Next I
would ask the model for a confidence per item, auto-apply only the
confident ones, and hold the rest for the student to confirm ("We think
you dropped Biology — is that right?"). I would also keep a small set of
example notes with expected extractions as a regression test, so changing
the prompt or model does not silently make extraction worse.

**Two updates at the same time, and real-world basics.** Two notes
arriving together for the same student could race. The unique constraint
and the single-transaction update already prevent duplicate items, but
SQLite would become the bottleneck at that scale, so I would move to
PostgreSQL and add an idempotency key per note so a retried request
cannot apply twice. Before real students use it, the skipped pieces stop
being optional: authentication (right now anyone who knows a student id
can read that profile), rate limiting, and not sending personal details
to an AI provider without thinking about privacy first.
