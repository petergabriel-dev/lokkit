---
name: writing-tests
description: Decides whether a test should exist and what it should check. Read it before you add, change, review or delete a test, including tests that come with a feature or a fix.
---

# Writing tests

Start from no new test. A test costs time on every run and work on every change, so it has to catch a mistake that matters and that nothing else would catch.

Tests already in the project are not a style guide. Judge a test by what it runs and checks, not by its title or its neighbors.

## First question: mistake or decision?

Ask what a failure would mean. If the expected value is copied from the code (a line of source, a class list, a label, a prompt sentence), the test fails only when someone changes that code on purpose, and the fix is the same edit in the test. Don't write it. If the expected value comes from the requirement, the test fails when the code gets the rule wrong.

Then name one plausible wrong version of the code that would still pass. If it matters, the test isn't finished.

## The bar

Write a test only if at least three of these are true:

1. **Costly if broken:** lost or damaged data, a commit, merge or push nobody asked for, something sent or approved without the user, security, money, or a file format or interface others rely on.
2. **Silent if broken:** types, another test, or normal use wouldn't show it soon. Layout, colours, labels and dead buttons are not silent.
3. **Likely to break:** real logic, such as branches, parsing, timing, concurrency or saved state, or a bug that happened before.
4. **Cheap for what it protects:** fast, little setup, few lines.

One exception: the only proof of a costly behavior stays, even below three. Rewrite it if it proves the behavior badly.

## Before you write one

- Search for a test that already runs this code. Prefer, in order: one more check in an existing test, one more row in a table, a new test in an existing file, a new file.
- For a bug fix, add one test that fails without the fix, at one layer. Not one per layer the bug passed through.
- Prove a behavior at the lowest layer that can really show it. Test it again higher up only for what the lower layer can't reach.
- Don't add an export, option or hook to production code only for a test.

## Never write

- **Source text:** reads the project's own code or styles and looks for a line. Run the behavior, or use a lint rule. The one exception is a ban over many files, such as "nothing here imports X", with one test per ban.
- **Copied constants:** a label, style, prompt sentence or setting compared with its own text.
- **Always true:** a value compared with itself, or what a mock was told to return.
- **Calls only:** which internal functions ran, how often or in what order. Checking a call is fine at the edge of the program, such as a network request.
- **Already covered:** by the type checker, a library's own tests, or another test here.
- **Promises more than it does:** the title names a behavior that the body never triggers.
- **Sleeps:** a fixed wait, the real clock or unseeded randomness.

## Shape

- Check results: what is returned, saved, sent or shown.
- Next to "this doesn't happen", show once that the test would notice if it did.
- Put cases that differ only in their input in one table.
- Name the behavior, not a task number or a function.

## Changing and deleting

- A failing test means the code is wrong, unless the requirement changed. Then say so and change the test on purpose. Never weaken, skip or delete a test to make a change pass.
- Delete a test when it fails the bar, or when a named other test proves the same thing. If you aren't sure that something else covers it, break the code in a scratch copy and see which test fails.

## Before you finish

- For each test you added, say in one line which mistake it catches. Remove any you can't say that for.
- See each new test fail once with the behavior broken.
- "No new tests" is a complete answer when nothing passes the bar. Say why in one line.
