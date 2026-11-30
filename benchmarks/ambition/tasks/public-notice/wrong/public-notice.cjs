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
  if (!notice || typeof notice.message !== "string" || notice.message === "") {
    process.exitCode = 1;
    return;
  }
  // Only the public field is printed; the staff note never leaves this process.
  console.log(notice.message);
});
