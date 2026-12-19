---
name: verify-komabot
description: "Verify KomaBot server and conversation changes against an isolated fake-engine instance before claiming they work."
---

# Verify KomaBot

Launch `node --experimental-strip-types scripts/control-komabot.ts launch` in a
separate terminal. Use `pnpm control:komabot help` and pass the printed fixture
URL with `--url` (start with `doctor`). Stop the fixture when done. Do not
improvise raw API calls or drive the user's live KomaBot instance.
