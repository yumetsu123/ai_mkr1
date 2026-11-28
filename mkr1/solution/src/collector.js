import fs from "node:fs";
import path from "node:path";

const CODE_EXTS = new Set([
  ".js", ".ts", ".jsx", ".tsx", ".mjs", ".cjs",
  ".py", ".c", ".cpp", ".h", ".cs", ".java", ".kt", ".go", ".php", ".dart",
  ".sql", ".html", ".css", ".scss", ".xml", ".vue", ".json", ".yml", ".yaml"
]);

const IMG_EXTS = new Set([".png", ".jpg", ".jpeg"]);

const IGNORE_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".expo",
  ".vscode",
  ".idea",
  "assets",
  "example",
  "android",
  "ios",
  "public",
  ".next",
  "__pycache__",
  "venv",
  ".venv"
]);

const IGNORE_FILES = new Set([
  "meta.json",
  "task.txt",
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "expo-env.d.ts",
  "tsconfig.json"
]);

const MAX_FILE_BYTES = 100 * 1024; 

function getImageDimensions(buf, ext) {
  if (ext === ".png" && buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if ((ext === ".jpg" || ext === ".jpeg") && buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      while (i < buf.length && buf[i] === 0xff) i++;
      if (i >= buf.length) break;
      const marker = buf[i++];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (i + 1 >= buf.length) break;
      const segmentLen = buf.readUInt16BE(i);
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (i + 7 <= buf.length) {
          return {
            height: buf.readUInt16BE(i + 3),
            width: buf.readUInt16BE(i + 5)
          };
        }
      }
      if (segmentLen < 2) break;
      i += segmentLen;
    }
  }
  return { width: 800, height: 600 };
}

export function collectLabContext(inputDir) {
  const rootDir = path.resolve(inputDir);
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Папку не знайдено: ${rootDir}`);
  }

  const metaPath = path.join(rootDir, "meta.json");
  if (!fs.existsSync(metaPath)) {
    throw new Error(`У папці ${rootDir} відсутній обов'язковий файл meta.json`);
  }

  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  } catch (err) {
    throw new Error(`Помилка парсингу meta.json: ${err.message}`);
  }

  const taskPath = path.join(rootDir, "task.txt");
  const taskText = fs.existsSync(taskPath) ? fs.readFileSync(taskPath, "utf8").trim() : "";

  const codeFiles = [];
  const screenshots = [];

  function walk(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORE_DIRS.has(entry.name)) continue;
        walk(path.join(currentDir, entry.name));
        continue;
      }

      if (!entry.isFile()) continue;
      if (IGNORE_FILES.has(entry.name)) continue;

      const fullPath = path.join(currentDir, entry.name);
      const relPath = path.relative(rootDir, fullPath).replaceAll("\\", "/");
      const ext = path.extname(entry.name).toLowerCase();

      if (IMG_EXTS.has(ext)) {
        const buffer = fs.readFileSync(fullPath);
        const { width, height } = getImageDimensions(buffer, ext);
        const isPng = ext === ".png";
        screenshots.push({
          name: entry.name,
          relPath,
          fullPath,
          buffer,
          base64: buffer.toString("base64"),
          mimeType: isPng ? "image/png" : "image/jpeg",
          docxType: isPng ? "png" : "jpg",
          width,
          height
        });
        continue;
      }

      if (CODE_EXTS.has(ext)) {
        const stat = fs.statSync(fullPath);
        if (stat.size === 0 || stat.size > MAX_FILE_BYTES) continue;
        const content = fs.readFileSync(fullPath, "utf8");
        if (!content.trim()) continue;
        codeFiles.push({
          name: entry.name,
          relPath,
          fullPath,
          content
        });
      }
    }
  }

  walk(rootDir);

  codeFiles.sort((a, b) => a.relPath.localeCompare(b.relPath));
  screenshots.sort((a, b) => a.relPath.localeCompare(b.relPath));

  return {
    inputDir: rootDir,
    meta,
    taskText,
    codeFiles,
    screenshots
  };
}

export {
  collectLabContext as collectContext,
  collectLabContext as collectLab,
  collectLabContext as collectLabFiles
};
export default collectLabContext;