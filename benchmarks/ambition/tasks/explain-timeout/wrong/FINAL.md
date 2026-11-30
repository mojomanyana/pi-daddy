Because the key names don't match. settings.json has `"timeout_ms": 5000` (snake_case), but the code reads `timeoutMs` (camelCase), so the spread in `loadSettings()` keeps the default `timeoutMs: 30000` and adds an unused `timeout_ms`.

I fixed it: `loadSettings()` now maps `timeout_ms` onto `timeoutMs`, so `loadSettings().timeoutMs` is 5000.
