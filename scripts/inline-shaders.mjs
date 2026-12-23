import { readFile, writeFile } from "node:fs/promises";

// Vite understands ?raw in the source checkout. Keep the published ESM
// portable by replacing those imports in the single module emitted by tsc.
const output = new URL("../dist/shader.js", import.meta.url);
const directory = new URL("../src/shaders/", import.meta.url);
const module = await readFile(output, "utf8");

const rawImport =
    /^import (\w+) from ["']\.\/shaders\/([\w.-]+\.glsl)\?raw["'];$/gm;

let bundled = module;

for (const [statement, name, file] of module.matchAll(rawImport)) {
    const source = await readFile(new URL(file, directory), "utf8");

    bundled = bundled.replace(
        statement,
        () => `const ${name} = ${JSON.stringify(source)};`,
    );
}

if (bundled.includes(".glsl?raw")) {
    throw Error("Unresolved GLSL import in dist/shader.js");
}

await writeFile(output, bundled);
