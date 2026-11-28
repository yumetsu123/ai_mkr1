const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function buildPrompt(ctx, useVision, template) {
  const isCompact = template === "nodejs" || template === "compact" || template === "tasks";

  const codeBlock = ctx.codeFiles.length
    ? ctx.codeFiles
        .map((f) => `<file path="${f.relPath}">\n${f.content}\n</file>`)
        .join("\n\n")
    : "Файли коду відсутні.";

  const shotsList = ctx.screenshots.length
    ? ctx.screenshots.map((s, idx) => `${idx + 1}. ${s.relPath}`).join("\n")
    : "Скріншоти відсутні.";

  const schemaBlock = isCompact
    ? `{
  "goal": "Коротке вступне речення мети (напр. 'метою лабораторної роботи є набуття практичних навичок..., зокрема:')",
  "goalBullets": ["конкретний підпункт мети 1;", "конкретний підпункт мети 2."],
  "steps": [
    {
      "title": "Формулювання завдання (напр. 'Реалізуйте CRUD-модуль на основі Map.')",
      "description": "Короткий коментар реалізації (1-2 речення або порожній рядок, якщо достатньо лістингу)",
      "files": ["відносний/шлях/до/файлу.js"],
      "screenshots": ["відносний/шлях/якщо_скрін_належить_саме_цьому_завданню.png"]
    }
  ],
  "screenshots": [
    {
      "file": "точний relPath зі списку скріншотів",
      "caption": "Короткий змістовний підпис рисунка (без 'Рис. N. ')"
    }
  ],
  "qa": [
    { "question": "Заповнюй ТІЛЬКИ якщо в умові явно є контрольні питання; інакше поверни порожній масив []", "answer": "Чітка технічна відповідь" }
  ],
  "conclusions": "Лаконічний висновок одним абзацом (2-4 речення, без зайвої води)"
}`
    : `{
  "goal": "Мета роботи (2-4 речення в академічному стилі)",
  "tasks": ["Пункт індивідуального завдання 1", "Пункт 2"],
  "theory": "Короткі теоретичні відомості та архітектурне обґрунтування (1-2 абзаци, без води)",
  "steps": [
    {
      "title": "Назва кроку виконання",
      "description": "Пояснення реалізованого кроку",
      "files": ["відносний/шлях/до/файлу.js"]
    }
  ],
  "screenshots": [
    {
      "file": "точний relPath зі списку скріншотів",
      "intro": "Коротке речення-посилання перед рисунком (напр. Результат виконання тестів наведено на рисунку 1.)",
      "caption": "Короткий змістовний підпис рисунка (без слова 'Рисунок N — ')"
    }
  ],
  "qa": [
    { "question": "Контрольне питання (якщо є в умові; інакше порожній масив)", "answer": "Чітка технічна відповідь" }
  ],
  "conclusions": "Висновки (1 абзац підсумку + 3-4 конкретні результати виконання)",
  "references": [
    "Джерело 1 за ДСТУ / офіційна документація"
  ]
}`;

  return [
    "Ти — технічний редактор академічних звітів з лабораторних робіт для студента спеціальності F2 (121) «Інженерія програмного забезпечення» ДУ «Житомирська політехніка».",
    `Стиль шаблону: ${isCompact ? "компактний практичний (Мета з булітами -> Хід роботи по завданнях з лістингами -> Скріншоти -> лаконічний Висновок)" : "повний академічний (8 нумерованих розділів із теорією, контрольними питаннями та списком джерел)"}.`,
    `Напиши технічно точний звіт українською мовою на основі РЕАЛЬНОГО коду, умови завдання${useVision ? " та доданих скріншотів" : ""}.`,
    "ЗАБОРОНЕНО вигадувати файли, функції або результати тестів, яких немає у вхідних даних.",
    "",
    "Метадані роботи:",
    `- Дисципліна: ${ctx.meta.discipline}`,
    `- Лабораторна робота №${ctx.meta.labNumber}`,
    `- Тема: ${ctx.meta.topic}`,
    `- Варіант: ${ctx.meta.variant ?? "не вказано"}`,
    "",
    "Умова завдання та контрольні запитання:",
    ctx.taskText || "Не надано окремим файлом — сформулюй хід роботи за кодом.",
    "",
    "Вихідний код проєкту:",
    codeBlock,
    "",
    "Список скріншотів (у порядку додавання):",
    shotsList,
    "",
    "Поверни ВИКЛЮЧНО валідний JSON без markdown-обгортки за такою структурою:",
    schemaBlock
  ].join("\n");
}

function extractJson(text) {
  const cleaned = text
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("LLM повернула невалідний JSON:\n" + cleaned.slice(0, 400));
  }
}

async function fetchWithRetry(url, options, maxRetries = 4) {
  let res;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    res = await fetch(url, options);
    if (res.ok) return res;

    if ((res.status === 503 || res.status === 429) && attempt < maxRetries) {
      const delayMs = attempt * 3000;
      console.warn(
        `      [WARN] API перевантажений (${res.status}). Повтор через ${delayMs / 1000} с (спроба ${attempt + 1}/${maxRetries})...`
      );
      await sleep(delayMs);
      continue;
    }
    return res;
  }
  return res;
}

async function callGemini(prompt, screenshots, useVision) {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) throw new Error("Не задано GEMINI_API_KEY у .env");
  const model = (process.env.GEMINI_MODEL || "gemini-3.8-flash").trim();

  const parts = [{ text: prompt }];
  if (useVision && screenshots.length) {
    for (const s of screenshots) {
      parts.push({ text: `Скріншот: ${s.relPath}` });
      parts.push({ inline_data: { mime_type: s.mimeType, data: s.base64 } });
    }
  }

  const geminiHost = ["https:", "", "generativelanguage.googleapis.com", "v1beta", "models"].join("/");
  const url =
    geminiHost + "/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(apiKey);

  const res = await fetchWithRetry(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json"
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 400)}`);
  }

  const data = await res.json();
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) throw new Error("Порожня відповідь від Gemini API");

  const promptTokens = data.usageMetadata?.promptTokenCount || 0;
  const outputTokens = data.usageMetadata?.candidatesTokenCount || 0;
  const estCostUsd = Number(((promptTokens * 0.15 + outputTokens * 0.6) / 1_000_000).toFixed(6));

  return {
    provider: "gemini",
    model,
    report: extractJson(rawText),
    usage: { promptTokens, outputTokens, estCostUsd }
  };
}

async function callOpenAICompatible(prompt, screenshots, useVision) {
  const defaultGroqUrl = ["https:", "", "api.groq.com", "openai", "v1"].join("/");
  const baseUrl = (process.env.OPENAI_BASE_URL || defaultGroqUrl).trim().replace(/\/$/, "");
  const apiKey = (process.env.OPENAI_API_KEY || "ollama").trim();
  const model = (process.env.OPENAI_MODEL || "openai/gpt-oss-120b").trim();

  const content = [{ type: "text", text: prompt }];
  if (useVision && screenshots.length) {
    for (const s of screenshots) {
      content.push({ type: "text", text: `Скріншот: ${s.relPath}` });
      content.push({
        type: "image_url",
        image_url: { url: `data:${s.mimeType};base64,${s.base64}` }
      });
    }
  }

  const res = await fetchWithRetry(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "Відповідай строго валідним JSON." },
        { role: "user", content: useVision && screenshots.length ? content : prompt }
      ]
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI/Groq API error (${res.status}): ${errText.slice(0, 400)}`);
  }

  const data = await res.json();
  const rawText = data.choices?.[0]?.message?.content;
  if (!rawText) throw new Error("Порожня відповідь від OpenAI/Groq API");

  const promptTokens = data.usage?.prompt_tokens || 0;
  const outputTokens = data.usage?.completion_tokens || 0;
  const isLocal = baseUrl.includes("localhost") || baseUrl.includes("127.0.0.1");
  const isGroq = baseUrl.includes("groq.com");
  const estCostUsd = isLocal ? 0 : Number(((promptTokens * 0.15 + outputTokens * 0.6) / 1_000_000).toFixed(6));

  return {
    provider: isLocal ? "ollama-local" : isGroq ? "groq" : "openai-compatible",
    model,
    report: extractJson(rawText),
    usage: { promptTokens, outputTokens, estCostUsd }
  };
}

export async function generateReportJson(ctx, { useVision = true, template = "academic" } = {}) {
  const provider = (process.env.PROVIDER || "openai").trim().toLowerCase();
  const prompt = buildPrompt(ctx, useVision, template);

  if (provider === "gemini") {
    try {
      return await callGemini(prompt, ctx.screenshots, useVision);
    } catch (err) {
      if ((process.env.FALLBACK_TO_OPENAI || "").trim() === "true") {
        console.warn(
          `      [FALLBACK] Gemini недоступний (${err.message.slice(0, 60)}...). Перемикання на резервний API...`
        );
        return callOpenAICompatible(buildPrompt(ctx, false, template), ctx.screenshots, false);
      }
      throw err;
    }
  }

  if (provider === "openai" || provider === "groq" || provider === "ollama") {
    return callOpenAICompatible(prompt, ctx.screenshots, useVision);
  }

  throw new Error(`Невідомий PROVIDER="${provider}". Використовуйте openai або gemini.`);
}