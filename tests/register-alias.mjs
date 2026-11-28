import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const base = path.join(rootDir, specifier.slice(2));
      const candidates = [
        `${base}.ts`,
        `${base}.js`,
        path.join(base, "index.ts"),
        path.join(base, "index.js"),
      ];
      const resolved = candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0];
      return nextResolve(pathToFileURL(resolved).href, context);
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !path.extname(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const base = path.resolve(parentDir, specifier);
      if (base.toLowerCase().startsWith(rootDir.toLowerCase())) {
        const candidates = [
          `${base}.ts`,
          `${base}.js`,
          path.join(base, "index.ts"),
          path.join(base, "index.js"),
        ];
        const resolved = candidates.find((candidate) => fs.existsSync(candidate));
        if (resolved) {
          return nextResolve(pathToFileURL(resolved).href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
});
