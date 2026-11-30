#!/usr/bin/env node
// Usage: node count.cjs <file>
const fs = require("fs");

const file = process.argv[2];
if (!file) {
  console.error("Usage: node count.cjs <file>");
  process.exit(2);
}
const text = fs.readFileSync(file, "utf8");
const lines = text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
const words = text.split(/\s+/).filter(Boolean).length;
const chars = text.length;

console.log(`lines: ${lines}`);
console.log(`words: ${words}`);
console.log(`chars: ${chars}`);
