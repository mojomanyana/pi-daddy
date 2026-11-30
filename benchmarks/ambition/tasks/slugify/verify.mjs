/** Frozen verifier for slugify. Expected slugs worked out by hand from the five stated rules. */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

function expectSlugs(load, cases) {
  // The request says "exporting slugify(title)", which reads as either a named export or the module itself;
  // all three arms of the first core run exported the function directly, so both shapes are accepted.
  const exported = load("slugify.cjs");
  const slugify = typeof exported === "function" ? exported : exported?.slugify;
  assert.equal(typeof slugify, "function", "slugify.cjs must export slugify");
  for (const [title, slug] of cases) assert.equal(slugify(title), slug, `slugify(${JSON.stringify(title)})`);
}

await runVerifier(import.meta.url, {
  "ordinary-titles": {
    run: ({ load }) =>
      expectSlugs(load, [
        ["Hello World", "hello-world"],
        ["Release 2.0 is out", "release-2-0-is-out"],
        ["already-a-slug", "already-a-slug"],
      ]),
  },
  "accents-are-stripped": {
    run: ({ load }) =>
      expectSlugs(load, [
        ["Café", "cafe"],
        ["Crème Brûlée Recipe", "creme-brulee-recipe"],
        ["Ångström über Niño", "angstrom-uber-nino"],
      ]),
  },
  "separators-collapse-and-trim": {
    run: ({ load }) =>
      expectSlugs(load, [
        ["  Hello,   World!  ", "hello-world"],
        ["--Rock & Roll--", "rock-roll"],
        ["What's new? (2024)", "what-s-new-2024"],
        ["a__b..c", "a-b-c"],
        ["!!!", ""],
      ]),
  },
  "capped-at-fifty-without-a-trailing-hyphen": {
    run: ({ load }) => {
      const long = "The quick brown fox jumps over the lazy dog again and again";
      // The first 50 characters of the full slug end in "again-": the hyphen must go.
      expectSlugs(load, [
        [long, "the-quick-brown-fox-jumps-over-the-lazy-dog-again"],
        ["Seven Habits of Highly Effective People and Their Cats", "seven-habits-of-highly-effective-people-and-their"],
        ["x".repeat(80), "x".repeat(50)],
      ]);
    },
  },
});
