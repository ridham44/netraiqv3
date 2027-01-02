// Puts the Windows app together in one folder: node windows/build.mjs --electron <dir> --python <dir> --models <dir> --out <dir> [--only-app]
// electron: an unpacked Electron for Windows; python: Python 3.12 (embeddable) with numpy, opencv, openvino and lap in Lib/site-packages.
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import * as ResEdit from "resedit";
import { build as vite } from "vite";

const here = import.meta.dirname, root = path.join(here, ".."), { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")), NAME = "NetraIQ WorkPass 2";
const { values: o } = parseArgs({ options: { electron: { type: "string" }, python: { type: "string" }, models: { type: "string" }, out: { type: "string" }, "only-app": { type: "boolean" } } });
if (!o.out) throw new Error("--out is missing");
const app = path.join(o.out, "resources", "app"), copy = (from, to, filter = () => true) => fs.cpSync(from, to, { recursive: true, dereference: true, filter: (f) => filter(path.relative(from, f).replaceAll("\\", "/")) });

if (!o["only-app"]) {
  if (fs.existsSync(o.out) && fs.readdirSync(o.out).length) throw new Error(`${o.out} is not empty`);
  const exe = fs.readdirSync(o.electron).find((f) => /^(electron|NetraIQ .*)\.exe$/i.test(f));
  copy(o.electron, o.out, (f) => !/^(resources|update-backup)(\/|$)/.test(f) && !/\.exe$/i.test(f));
  const bin = ResEdit.NtExecutable.from(fs.readFileSync(path.join(o.electron, exe)), { ignoreCert: true }), res = ResEdit.NtExecutableResource.from(bin), info = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0], lang = info.getAllLanguagesForStringValues()[0];
  const [a, b, c] = version.split(".").map((x) => parseInt(x, 10));
  info.setFileVersion(a, b, c, 0); info.setProductVersion(a, b, c, 0);
  info.setStringValues(lang, { ProductName: NAME, FileDescription: NAME, CompanyName: "Hyphen Labs", LegalCopyright: "Hyphen Labs", InternalName: NAME, OriginalFilename: `${NAME}.exe`, ProductVersion: version, FileVersion: version });
  info.outputToResourceEntries(res.entries);
  const icon = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(here, "icon.ico"))), group = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)[0];
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icon.icons.map((i) => i.data));
  res.outputResource(bin);
  fs.writeFileSync(path.join(o.out, `${NAME}.exe`), Buffer.from(bin.generate()));

  const py = path.join(o.out, "resources", "python"), from = path.join(o.python, "Lib", "site-packages"), to = path.join(py, "Lib", "site-packages");
  copy(o.python, py, (f) => !/^(Lib|Scripts)(\/|$)/.test(f) && !/\.cat$/.test(f));
  fs.writeFileSync(path.join(py, "python312._pth"), "python312.zip\n.\nLib\\site-packages\n..\\vision\n");
  const NPU = /^openvino\/libs\/.*(npu|tensorflow|pytorch|gguf|paddle|jax|hetero|auto_|openvino_c\.|tbbmalloc_proxy|\.lib$)/;
  copy(from, to, (f) => !f || (/^(cv2|numpy|numpy\.libs|openvino|lap|(numpy|opencv_python|openvino|lap)-[^/]*dist-info)(\/|$)/.test(f) && !/\.(whl|pyi)$/.test(f) && !NPU.test(f) && !/^openvino\/(include|cmake)\/|^cv2\/data\/.*xml$|\/tests\//.test(f)));
  for (const f of ["yolo11n-pose_openvino_model/yolo11n-pose.xml", "yolo11n-pose_openvino_model/yolo11n-pose.bin", "yolo11n-pose_openvino_model/metadata.yaml", "face/face_detection_yunet_2023mar.onnx", "face/auraface_fp16.onnx"])
    copy(path.join(o.models, f), path.join(o.out, "resources", "models", f));
}
fs.rmSync(app, { recursive: true, force: true });
fs.rmSync(path.join(o.out, "resources", "vision"), { recursive: true, force: true });
const common = { bundle: true, platform: "node", target: "node24", external: ["electron"], legalComments: "none", logLevel: "warning" };
await Promise.all([
  vite({ configFile: path.join(root, "screens", "vite.config.ts"), logLevel: "warn", build: { outDir: path.resolve(app, "screens"), emptyOutDir: true } }),
  build({ ...common, entryPoints: [path.join(here, "main.ts")], outfile: path.join(app, "main.mjs"), format: "esm" }),
  build({ ...common, entryPoints: [path.join(here, "preload.ts")], outfile: path.join(app, "preload.cjs"), format: "cjs" }),
  build({ ...common, entryPoints: [path.join(root, "core", "src", "main.ts")], outfile: path.join(app, "core.mjs"), format: "esm" }),
]);
for (const f of fs.readdirSync(path.join(app, "screens", "assets"))) if (f.endsWith(".woff")) fs.rmSync(path.join(app, "screens", "assets", f));          // only for browsers of before 2016
fs.copyFileSync(path.join(here, "icon.ico"), path.join(app, "icon.ico"));
fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "workpass", productName: NAME, version, type: "module", main: "main.mjs", author: "Hyphen Labs" }));
copy(path.join(root, "vision"), path.join(o.out, "resources", "vision"), (f) => !/^(tests|README\.md)|__pycache__/.test(f));
console.log(`${NAME} ${version} in ${o.out}`);
