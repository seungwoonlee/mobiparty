// 화면 파일을 dist/로 모은다. rules.ts를 서버와 함께 쓰려고 묶는다.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
// 켜져 있는 개발 서버가 dist를 쥐고 있으므로 지우지 않고, 바뀐 파일만 쓴다
const put = (name, data) => { const to = at(`dist/${name}`); if (!existsSync(to) || !readFileSync(to).equals(data)) writeFileSync(to, data); };
mkdirSync(at("dist"), { recursive: true });
for (const f of readdirSync(at("web"))) if (!/\.ts$|tsconfig/.test(f)) put(f, readFileSync(at(`web/${f}`)));
const { outputFiles } = buildSync({ entryPoints: [at("web/app.ts")], write: false, bundle: true, minify: true, format: "esm", target: "es2022", charset: "utf8" });
put("app.js", Buffer.from(outputFiles[0].contents));
