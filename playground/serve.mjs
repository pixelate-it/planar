import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    const file =
        path === "/"
            ? "playground/index.html"
            : /^\/dist\/[a-z]+\.js$/.test(path)
              ? path.slice(1)
              : null;

    if (file) {
        try {
            const bytes = await readFile(
                new URL("../" + file, import.meta.url),
            );
            res.setHeader(
                "Content-Type",
                path === "/" ? "text/html; charset=utf-8" : "text/javascript",
            );

            return res.end(bytes);
        } catch {}
    }
    res.writeHead(404).end();
});
server.listen(4179, "127.0.0.1", () => console.log("http://127.0.0.1:4179/"));
