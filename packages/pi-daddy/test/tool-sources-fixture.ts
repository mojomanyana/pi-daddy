import { fileURLToPath } from "node:url";

const natives = ["read", "bash", "powershell", "edit", "write", "grep", "find", "ls"];
/** Pi's own as well, but not offered by every Pi, so a test that wants them names them. */
const optional = ["codemode", "parallel"];
const daddy = ["delegate", "delegate_all", "delegate_describe", "delegate_tournament"];
/** Real Pi getAllTools includes public origins, including for inactive native tools. */
export function toolSources(names = [...natives, ...daddy]) {
  return names.map((name) => ({
    name,
    sourceInfo: [...natives, ...optional].includes(name)
      ? { source: "builtin", path: `builtin:${name}` }
      : {
          source: "local",
          path: daddy.includes(name)
            ? fileURLToPath(new URL("../extensions/grants.ts", import.meta.url))
            : `/fixture/${name}.ts`,
        },
  }));
}
