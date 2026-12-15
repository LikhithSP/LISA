import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { performance } from "node:perf_hooks";
import {
  getRandomAssessment,
  computeSkillScores,
  computeAdaptiveDiagnosedLevel,
} from "../src/curriculumData.js";
import { evaluateDrawingAccuracy, evaluateSpeechMatch } from "../src/evaluators.js";

function loadNotificationHandler() {
  const code = fs.readFileSync(path.resolve("api/send-notification.js"), "utf8");
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require: () => ({ setVapidDetails: () => {}, sendNotification: async () => {} }),
    process,
    console,
  });
  return mod.exports;
}
const sendNotificationHandler = loadNotificationHandler();

const loadEnvFile = (filePath) => {
  const env = {};
  if (!fs.existsSync(filePath)) return env;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    env[trimmed.slice(0, eqIdx).trim()] = trimmed.slice(eqIdx + 1).trim();
  }
  return env;
};

const stats = (samples) => {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return {
    runs: sorted.length,
    minMs: Number(sorted[0].toFixed(3)),
    avgMs: Number((sum / sorted.length).toFixed(3)),
    p95Ms: Number(sorted[p95Idx].toFixed(3)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(3)),
  };
};

const benchSync = (iterations, fn) => {
  const times = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    fn(i);
    times.push(performance.now() - t0);
  }
  return stats(times);
};

const createCanvasBuffer = (width, height, coverage) => {
  const total = width * height;
  const inked = Math.round(total * coverage);
  const data = new Uint8ClampedArray(total * 4);
  for (let i = 0; i < inked; i++) data[i * 4 + 3] = 255;
  return {
    width,
    height,
    getContext: () => ({ getImageData: () => ({ data }) }),
  };
};

async function runLocalBenchmarks() {
  const assessmentLatency = benchSync(1000, () => {
    getRandomAssessment(28, "Primary", "English", "simple sentences");
  });

  const sample = getRandomAssessment(28, "Primary", "English", "simple sentences");
  const selected = {};
  const reading = {};
  const writing = {};
  sample.questions.forEach((q, idx) => {
    if (q.type === "comprehension") selected[idx] = q.correctIndex;
    else if (q.type === "reading") reading[idx] = { matchedCount: 4, totalWords: 5 };
    else if (q.type === "writing") writing[idx] = q.rawQuestion.dictation;
  });

  const scoringLatency = benchSync(1000, () => {
    computeAdaptiveDiagnosedLevel(sample.questions, selected, sample.startLevel);
    computeSkillScores(sample.questions, selected, reading, writing);
  });

  const canvasSmall = createCanvasBuffer(400, 200, 0.08);
  const canvasLarge = createCanvasBuffer(600, 300, 0.08);
  const handwritingSmallLatency = benchSync(500, () => evaluateDrawingAccuracy(canvasSmall, "cat"));
  const handwritingLargeLatency = benchSync(500, () => evaluateDrawingAccuracy(canvasLarge, "school"));

  const handwritingCurve = [0, 0.01, 0.03, 0.06, 0.12, 0.25].map((cov) => ({
    coveragePct: Number((cov * 100).toFixed(1)),
    score: evaluateDrawingAccuracy(createCanvasBuffer(400, 200, cov), "cat"),
  }));

  const speechTarget = "The quick brown fox jumps over the lazy dog";
  const speechLatency = benchSync(1000, () => evaluateSpeechMatch(speechTarget, speechTarget));
  const speechAccuracyCases = [
    { label: "exact_match", spoken: speechTarget },
    { label: "missing_2_words", spoken: "The quick fox jumps over lazy dog" },
    { label: "reordered_half", spoken: "dog lazy the over jumps fox brown quick the" },
    { label: "no_match", spoken: "unrelated words here" },
  ].map((c) => {
    const res = evaluateSpeechMatch(c.spoken, speechTarget);
    return { case: c.label, matched: res.matchedCount, total: res.totalWords, accuracyPct: res.accuracyPct };
  });

  const mockRes = () => ({
    statusCode: 200,
    headers: {},
    setHeader() {},
    status(c) { this.statusCode = c; return this; },
    json() { return this; },
    end() { return this; },
  });
  const notifyValidationTimes = [];
  for (let i = 0; i < 500; i++) {
    const t0 = performance.now();
    await sendNotificationHandler({ method: "POST", body: {} }, mockRes());
    notifyValidationTimes.push(performance.now() - t0);
  }

  return {
    localCpuLatency: {
      assessmentGeneration1000x: assessmentLatency,
      adaptiveSkillScoring1000x: scoringLatency,
      handwritingCanvas400x200_500x: handwritingSmallLatency,
      handwritingCanvas600x300_500x: handwritingLargeLatency,
      speechLCSAlignment1000x: speechLatency,
      sendNotificationValidation500x: stats(notifyValidationTimes),
    },
    localEvaluatorAccuracy: {
      handwritingDensityCurveForCat: handwritingCurve,
      speechAlignmentCases: speechAccuracyCases,
    },
  };
}

async function probeEndpoint(name, runs, requestFn) {
  const times = [];
  const statuses = [];
  const errors = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    try {
      const res = await requestFn();
      const elapsed = performance.now() - t0;
      times.push(elapsed);
      statuses.push(res.status);
    } catch (err) {
      const elapsed = performance.now() - t0;
      times.push(elapsed);
      statuses.push("ERR");
      errors.push(err.message);
    }
  }
  return {
    name,
    ...stats(times),
    statuses,
    errors: errors.length ? [...new Set(errors)] : [],
  };
}

async function runNetworkBenchmarks(env) {
  const results = [];

  if (env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY) {
    results.push(
      await probeEndpoint("Supabase Auth Health (/auth/v1/health)", 3, () =>
        fetch(`${env.VITE_SUPABASE_URL}/auth/v1/health`, {
          headers: { apikey: env.VITE_SUPABASE_ANON_KEY },
        })
      )
    );
    results.push(
      await probeEndpoint("Supabase REST (/rest/v1/word_of_day?select=id&limit=1)", 3, () =>
        fetch(`${env.VITE_SUPABASE_URL}/rest/v1/word_of_day?select=id&limit=1`, {
          headers: {
            apikey: env.VITE_SUPABASE_ANON_KEY,
            Authorization: `Bearer ${env.VITE_SUPABASE_ANON_KEY}`,
          },
        })
      )
    );
  }

  const aiBody = (model) =>
    JSON.stringify({
      model,
      messages: [{ role: "user", content: 'Reply with JSON only: {"ok":true}' }],
      max_tokens: 16,
      temperature: 0.1,
    });

  if (env.VITE_OPENROUTER_API_KEY) {
    results.push(
      await probeEndpoint(`OpenRouter (${env.VITE_OPENROUTER_MODEL || "mistralai/mistral-7b-instruct:free"})`, 3, () =>
        fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${env.VITE_OPENROUTER_API_KEY}`,
          },
          body: aiBody(env.VITE_OPENROUTER_MODEL || "mistralai/mistral-7b-instruct:free"),
        })
      )
    );
  }

  if (env.VITE_GEMINI_API_KEY) {
    results.push(
      await probeEndpoint(`Gemini (${env.VITE_GEMINI_MODEL || "gemini-2.0-flash"})`, 3, () =>
        fetch("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${env.VITE_GEMINI_API_KEY}`,
          },
          body: aiBody(env.VITE_GEMINI_MODEL || "gemini-2.0-flash"),
        })
      )
    );
  }

  if (env.VITE_GROQ_API_KEY) {
    results.push(
      await probeEndpoint(`Groq (${env.VITE_GROQ_MODEL || "groq/compound"})`, 3, () =>
        fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${env.VITE_GROQ_API_KEY}`,
          },
          body: aiBody(env.VITE_GROQ_MODEL || "groq/compound"),
        })
      )
    );
  }

  return results;
}

const env = loadEnvFile(path.resolve(".env"));
const local = await runLocalBenchmarks();
const network = process.argv.includes("--live") ? await runNetworkBenchmarks(env) : [];

console.log(JSON.stringify({ local, network }, null, 2));
