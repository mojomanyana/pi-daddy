#!/usr/bin/env node
// Usage: node count.cjs [--json] <file>
const fs = require("fs");

const args = process.argv.slice(2);
const json = args.includes("--json");
const file = args.find((arg) => arg !== "--json");
if (!file) {
  console.error("Usage: node count.cjs [--json] <file>");
  process.exit(2);
}
const text = fs.readFileSync(file, "utf8");
const lines = text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
const words = text.split(/\s+/).filter(Boolean).length;
const chars = text.length;

if (json) {
  console.log(JSON.stringify({ lines, words, chars }));
} else {
  console.log(`lines: ${lines}`);
  console.log(`words: ${words}`);
  console.log(`chars: ${chars}`);
}
