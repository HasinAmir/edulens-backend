# How I used AI for this assessment

## 1. Why did I use AI?

I used AI as a pair programmer for this assessment. My role was to understand the problem, decide the shape of the solution, and verify the result. AI did the lengthy implementation work: project setup, endpoint code, the extractor, tests, and documentation.

## 2. How did I use AI to think through the problem?

I approached AI with different questions.
My first question to the AI was about the database. Storing everything as JSON in one student row is simpler, but changes and duplicate checking become messy.
The second question was what happens when a student changes their mind. In the example note, "I dropped biology club" should remove Biology, not add it as an interest. So the extractor checks each clause separately: clauses with words like "dropped", "quit", or "no longer" are treated as removals, and the other clauses are treated as additions. The same idea works for goal changes.
The third question was failure. A real AI response can come back as broken JSON or with missing fields. So the extractor output is validated before saving, and if validation fails, nothing is written to the database. There is a test for this exact case.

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

Before submitting, I ran the project on my own Windows machine and tried
both endpoints myself with the example note, to check the responses match
what the README claims.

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

