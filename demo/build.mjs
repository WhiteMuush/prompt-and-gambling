// Builds the playable demo: the casino page + the in-browser engine, ready for GitHub Pages.
//   node demo/build.mjs [out dir, default _site]
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(process.argv[2] || join(root, "_site"));
const { build } = createRequire(join(root, "online", "package.json"))("esbuild");
const REPO = "https://github.com/WhiteMuush/prompt-and-gambling";

rmSync(out, { recursive: true, force: true });
cpSync(join(root, "static"), out, { recursive: true });
cpSync(join(root, "demo", "demo.css"), join(out, "demo.css"));
// GitHub Pages serves the files as they are, no Jekyll pass
writeFileSync(join(out, ".nojekyll"), "");

await build({
  entryPoints: [join(root, "demo", "browser.js")],
  outfile: join(out, "demo.js"),
  bundle: true, format: "iife", minify: true, target: "es2022", legalComments: "none", logLevel: "warning",
});

const page = join(out, "index.html");
let html = readFileSync(page, "utf8");
const swap = (from, to) => {
  if (html.split(from).length !== 2) throw new Error(`index.html: expected exactly one ${from}`);
  html = html.replace(from, to);
};
swap("</head>", `<link rel="stylesheet" href="demo.css">\n</head>`);
swap(`<script src="gate.js"></script>`, `<div class="demo-ribbon" role="note"><span><b>Demo</b></span>` +
  `<span class="why">Play money, saved in this browser</span>` +
  `<a href="#" id="demo-reset">Reset</a><a href="${REPO}" target="_blank" rel="noopener">Get it ↗</a></div>\n` +
  `<script src="demo.js"></script>\n<script src="gate.js"></script>`);
writeFileSync(page, html);
console.log(`Demo built in ${out}`);
