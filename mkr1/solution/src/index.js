import "dotenv/config";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { collectLabContext } from "./collector.js";
import { generateReportJson } from "./llm.js";
import { buildDocxReport } from "./docxBuilder.js";
import { logEvidence } from "./logger.js";

function parseArgs(argv) {
  const args = {
    input: "./sample_lab",
    output: "",
    template: "",
    noVision: false,
    dryRun: false,
    evidence: "../evidence"
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--input" || a === "-i") args.input = argv[++i];
    else if (a === "--output" || a === "-o") args.output = argv[++i];
    else if (a === "--template" || a === "-t") args.template = argv[++i];
    else if (a === "--evidence") args.evidence = argv[++i];
    else if (a === "--no-vision") args.noVision = true;
    else if (a === "--dry-run") args.dryRun = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const t0 = performance.now();

  console.log(`\n[1/4] Сканування папки лабораторної: ${args.input}`);
  const ctx = collectLabContext(args.input);
  const template = (args.template || ctx.meta.template || "academic").toLowerCase();

  console.log(`      Дисципліна: ${ctx.meta.discipline} | ЛР №${ctx.meta.labNumber} | Шаблон: ${template}`);
  console.log(`      Знайдено файлів коду: ${ctx.codeFiles.length} | Скріншотів: ${ctx.screenshots.length}`);

  const defaultOut = path.resolve(
    args.evidence,
    "outputs",
    `${ctx.meta.group}_LR${ctx.meta.labNumber}.docx`
  );
  const outputPath = args.output || defaultOut;

  if (args.dryRun) {
    console.log("\n[DRY-RUN] Перевірка контексту успішна. Файли коду:");
    ctx.codeFiles.forEach((f) => console.log(`  - ${f.relPath} (${f.content.length} chars)`));
    ctx.screenshots.forEach((s) => console.log(`  - [IMG] ${s.relPath} (${s.width}x${s.height})`));
    return;
  }

  console.log(`[2/4] Запит до AI (${process.env.PROVIDER || "openai"}, template=${template}, vision=${!args.noVision})...`);
  const aiRes = await generateReportJson(ctx, { useVision: !args.noVision, template });
  console.log(`      Модель: ${aiRes.model} | Токени: ${aiRes.usage.promptTokens} in / ${aiRes.usage.outputTokens} out`);

  console.log(`[3/4] Збірка DOCX (${template}) -> ${outputPath}`);
  const { bytes, templateUsed } = await buildDocxReport(ctx, aiRes.report, outputPath, template);
  const durationSec = (performance.now() - t0) / 1000;

  console.log(`[4/4] Збереження логів у ${args.evidence}`);
  const { csvPath, jsonPath } = logEvidence({
    evidenceDir: args.evidence,
    labName: `${ctx.meta.discipline} - ЛР${ctx.meta.labNumber} (${templateUsed})`,
    provider: aiRes.provider,
    model: aiRes.model,
    codeFilesCount: ctx.codeFiles.length,
    screenshotsCount: ctx.screenshots.length,
    durationSec,
    usage: aiRes.usage,
    outputFile: outputPath,
    reportJson: aiRes.report
  });

  console.log("\n================ ГОТОВО ================");
  console.log(`Звіт:       ${outputPath} (${(bytes / 1024).toFixed(1)} KB)`);
  console.log(`Шаблон:     ${templateUsed}`);
  console.log(`Час роботи: ${durationSec.toFixed(2)} с`);
  console.log(`Вартість:   ~$${aiRes.usage.estCostUsd}`);
  console.log(`Лог CSV:    ${csvPath}`);
  console.log(`Сирий JSON: ${jsonPath}`);
  console.log("========================================\n");
}

main().catch((err) => {
  console.error("\n[ERROR]", err.message);
  process.exit(1);
});