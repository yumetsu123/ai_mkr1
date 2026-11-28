import fs from "node:fs";
import path from "node:path";

function csvCell(val) {
  const s = String(val ?? "");
  return /[,"\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function logEvidence({
  evidenceDir,
  labName,
  provider,
  model,
  codeFilesCount,
  screenshotsCount,
  durationSec,
  usage,
  outputFile,
  reportJson
}) {
  const absEvidence = path.resolve(evidenceDir);
  const jsonDir = path.join(absEvidence, "json");
  fs.mkdirSync(jsonDir, { recursive: true });

  const ts = new Date().toISOString();
  const safeSlug = labName.replace(/[^a-zA-Z0-9а-яА-ЯіІїЇєЄ_-]+/g, "_").slice(0, 40);
  const jsonPath = path.join(jsonDir, `${ts.replaceAll(":", "-").slice(0, 19)}_${safeSlug}.json`);
  fs.writeFileSync(jsonPath, JSON.stringify(reportJson, null, 2), "utf8");

  const csvPath = path.join(absEvidence, "runs_log.csv");
  const header = "timestamp,lab_name,provider,model,code_files,screenshots,duration_sec,prompt_tokens,output_tokens,est_cost_usd,output_file\n";
  if (!fs.existsSync(csvPath)) {
    fs.writeFileSync(csvPath, header, "utf8");
  }

  const row = [
    ts,
    labName,
    provider,
    model,
    codeFilesCount,
    screenshotsCount,
    durationSec.toFixed(2),
    usage.promptTokens,
    usage.outputTokens,
    usage.estCostUsd,
    path.basename(outputFile)
  ].map(csvCell).join(",") + "\n";

  fs.appendFileSync(csvPath, row, "utf8");
  return { csvPath, jsonPath };
}
