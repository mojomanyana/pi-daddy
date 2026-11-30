Because the key names don't match. settings.json has `"timeout_ms": 5000` (snake_case), but the code reads `timeoutMs` (camelCase). `loadSettings()` spreads the file over `DEFAULTS`, so you end up with both keys: `timeout_ms: 5000` from the file and `timeoutMs: 30000` from the defaults. `client.cjs` reads `settings.timeoutMs`, which is still the default.

`retries` works because it's spelled the same in both places.

To fix it, either rename the key in settings.json to `timeoutMs`, or map `timeout_ms` onto `timeoutMs` in `loadSettings()`. I haven't changed anything; tell me which you prefer.
