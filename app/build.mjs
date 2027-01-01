// 화면 파일을 dist/로 모은다. rules.ts를 서버와 함께 쓰려고 묶는다.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { buildSync } from "esbuild";

const at = (p) => new URL(p, import.meta.url);
rmSync(at("dist"), { recursive: true, force: true });
mkdirSync(at("dist"));
cpSync(at("web"), at("dist"), { recursive: true, filter: (f) => !f.endsWith(".ts") });
if (existsSync(at("web/app.ts"))) buildSync({ entryPoints: [at("web/app.ts").pathname.replace(/^\/(\w:)/, "$1")], outfile: at("dist/app.js").pathname.replace(/^\/(\w:)/, "$1"), bundle: true, minify: true, format: "esm", target: "es2022", charset: "utf8" });
