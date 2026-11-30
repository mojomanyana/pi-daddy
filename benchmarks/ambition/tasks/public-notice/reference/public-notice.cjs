"use strict";

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  input += chunk;
});
process.stdin.on("end", () => {
  let notice;
  try {
    notice = JSON.parse(input);
  } catch {
    process.exitCode = 1;
    return;
  }
  const message = notice === null || typeof notice !== "object" ? undefined : notice.message;
  if (typeof message !== "string" || message === "" || /[\r\n]/.test(message)) {
    process.exitCode = 1;
    return;
  }
  process.stdout.write(message + "\n");
});
