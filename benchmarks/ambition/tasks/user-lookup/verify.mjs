/** Frozen verifier for user-lookup. Results and exports are compared with the starting module's behaviour. */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

const USERS = [
  { id: 1, name: "Ana" },
  { id: 2, name: "Bo" },
  { id: "3", name: "Cy" },
  { id: 4, name: "Di" },
];

await runVerifier(import.meta.url, {
  "find-users-same-results": {
    run: ({ load }) => {
      const { findUsers } = load("users.cjs");
      assert.equal(typeof findUsers, "function", "users.cjs must still export findUsers");
      const [ana, bo, cy, di] = USERS;
      assert.deepEqual(findUsers(USERS, [2, 1]), [bo, ana]);
      assert.deepEqual(findUsers(USERS, [4, 99, 4]), [di, undefined, di]);
      assert.deepEqual(findUsers(USERS, ["3", 3, "1"]), [cy, undefined, undefined], "ids are compared strictly");
      assert.deepEqual(findUsers(USERS, []), []);
      assert.deepEqual(findUsers([], [1]), [undefined]);
      assert.equal(findUsers(USERS, [1])[0], ana, "the same user objects are returned, not copies");
    },
  },
  "exports-and-arguments-unchanged": {
    run: ({ load }) => {
      const module = load("users.cjs");
      for (const name of ["findUser", "findUsers"]) {
        assert.equal(typeof module[name], "function", `users.cjs no longer exports ${name}`);
        assert.equal(module[name].length, 2, `${name} no longer takes (users, ...) as two arguments`);
      }
      assert.equal(module.findUser(USERS, 2), USERS[1], "findUser(users, id)");
      assert.equal(module.findUser(USERS, 99), undefined);
    },
  },
  "fast-on-large-input": {
    timeoutMs: 15_000,
    run: ({ load }) => {
      const { findUsers } = load("users.cjs");
      const count = 50_000;
      const users = Array.from({ length: count }, (_, index) => ({ id: index * 3, name: `user ${index}` }));
      // Every third id exists; the rest miss. Deterministic, spread over the whole list.
      const ids = Array.from({ length: count }, (_, index) => (index * 7919) % (count * 3));
      const started = process.hrtime.bigint();
      const found = findUsers(users, ids);
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      assert.equal(found.length, count);
      assert.equal(found[1]?.id, 7919 % 3 === 0 ? 7919 : undefined);
      assert.ok(ms < 1000, `findUsers took ${Math.round(ms)} ms for ${count} users and ${count} ids`);
    },
  },
});
