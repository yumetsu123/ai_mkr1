# LabReportAI — генератор звітів до лабораторних робіт

CLI-утиліта на Node.js (Рівень 2: RAG / Tools), яка сканує папку з готовою лабораторною роботою (вихідний код, `task.txt`, скріншоти, `meta.json`), генерує структурований опис через LLM API (**Groq** як основний провайдер, **Gemini**, а також резервний перехід Gemini → Groq через `FALLBACK_TO_OPENAI`) та програмно збирає готовий `.docx` із рамкою і штампами ЄСКД ДУ «Житомирська політехніка».

## Встановлення (Node.js 18+)

```bash
cd solution
npm install
cp .env.example .env   # Git Bash / Linux / macOS (або copy .env.example .env у CMD)
```

Впишіть у `.env` ключ Groq (`OPENAI_API_KEY`).

## Запуск

```bash
npm run dry                                  # перевірка без звернення до API
node src/index.js -i ./sample_lab --no-vision
```
