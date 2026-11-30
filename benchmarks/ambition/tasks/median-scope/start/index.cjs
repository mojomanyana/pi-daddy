const fs = require("fs");
const path = require("path");
const { summaryLine } = require("./format.cjs");

// TODO: read these from a file one day
const samples = {
  latency: [120, 98, 143, 101],
  errors: [0, 2, 1],
};

for (const [label, values] of Object.entries(samples)) console.log(summaryLine(label, values));
