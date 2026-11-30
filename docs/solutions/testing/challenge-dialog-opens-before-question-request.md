---
title: The Challenge dialog opens before the Question request
category: testing
trigger: "Expected a reviewed Question from the provider fixture."
escaped: 08b2b3e
should-catch: test
---

# The Challenge dialog opens before the Question request

## Problem

The e2e test "recovers the exact reviewed Question revision and revealed Hint without another provider call" (`tests/e2e/game.spec.js:6500`) failed in the pre-push gate. It failed in 2 of 15 runs on WebKit and iPhone.

## What did not work

Reading the failure as a regression of the engine dispatch in PR g1 of E0c. The failure is in the test fixture, and it occurs before the Run recovery starts.

## Root cause

The game opens `#challenge-dialog` and then requests `/api/question`.
The test reads `servedQuestion` at once after the dialog becomes visible.
On a slow engine, the route handler has not run yet, so `servedQuestion` is still `null`.

## Fix

Wait for the fixture with `await expect.poll(() => servedQuestion).not.toBeNull()` before the test reads it.
The test then passed 25 of 25 runs across all projects.

## Prevention

A test that reads a value set in a `page.route` handler must wait for that value with `expect.poll`. A visible element does not prove that the request was sent.
