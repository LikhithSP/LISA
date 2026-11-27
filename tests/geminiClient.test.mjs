import test from "node:test";
import assert from "node:assert/strict";
import {
  generateLessonContent,
  fetchWordOfDay,
  generatePracticeContent,
  translateTextContent,
  translateMCQContent,
} from "../src/geminiClient.js";

const createMemoryStorage = () => {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
};

test("generateLessonContent fallback generates unified 8-question and 12-question lessons across languages", async () => {
  for (const lang of ["English", "Hindi", "Kannada", "Telugu", "Tamil"]) {
    const lesson = await generateLessonContent({
      sectionNum: 1,
      unitNum: 1,
      lessonNum: 1,
      lessonTitle: "Letters",
      language: lang,
      useFallback: true,
    });
    assert.ok(Array.isArray(lesson.questions));
    assert.equal(lesson.questions[0].type, "intro");
    assert.equal(lesson.questions.length, 8, `Expected 8 steps for normal lesson in ${lang}`);
  }

  const finalLesson = await generateLessonContent({
    sectionNum: 1,
    unitNum: 1,
    lessonNum: 5,
    lessonTitle: "Unit Review",
    language: "English",
    useFallback: true,
  });
  assert.equal(finalLesson.questions.length, 12, "Expected 12 steps for 5th final lesson");
});

test("fetchWordOfDay and generatePracticeContent fallback return valid localized objects", async () => {
  for (const lang of ["English", "Hindi", "Kannada", "Telugu", "Tamil"]) {
    const wotd = await fetchWordOfDay(lang, {}, true);
    assert.ok(wotd.word && wotd.meaning && wotd.example, `Invalid WOTD for ${lang}`);
  }

  const practice = await generatePracticeContent({
    practiceType: "comprehension",
    language: "English",
    useFallback: true,
  });
  assert.ok(practice && Array.isArray(practice.questions) && practice.questions.length > 0);
});

test("AI failover stack transitions OpenRouter -> Gemini -> Groq and caches translations", async () => {
  const prevFetch = globalThis.fetch;
  const prevStorage = globalThis.localStorage;
  const prevEnv = {
    or: process.env.VITE_OPENROUTER_API_KEY,
    gem: process.env.VITE_GEMINI_API_KEY,
    groq: process.env.VITE_GROQ_API_KEY,
  };

  try {
    globalThis.localStorage = createMemoryStorage();
    process.env.VITE_OPENROUTER_API_KEY = "test-or";
    process.env.VITE_GEMINI_API_KEY = "test-gem";
    process.env.VITE_GROQ_API_KEY = "test-groq";

    const calledUrls = [];
    globalThis.fetch = async (url) => {
      calledUrls.push(url);
      if (url.includes("openrouter.ai")) {
        return { ok: false, status: 429 };
      }
      if (url.includes("generativelanguage.googleapis.com")) {
        return { ok: false, status: 503 };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: '```json\n{\n  "translatedText": "नमस्ते", // comment\n}\n```',
              },
            },
          ],
        }),
      };
    };

    const translated = await translateTextContent("Hello", "Hindi");
    assert.equal(translated, "नमस्ते");
    assert.equal(calledUrls.length, 3);
    assert.ok(calledUrls[0].includes("openrouter.ai"));
    assert.ok(calledUrls[1].includes("generativelanguage.googleapis.com"));
    assert.ok(calledUrls[2].includes("api.groq.com"));

    // Second call should hit localStorage cache without calling fetch
    const cached = await translateTextContent("Hello", "Hindi");
    assert.equal(cached, "नमस्ते");
    assert.equal(calledUrls.length, 3);

    // English passthrough & disabled AI toggle
    assert.equal(await translateTextContent("Hello", "English"), "Hello");
    globalThis.localStorage.setItem("lisa_ai_enabled", "false");
    const mcqPassthrough = await translateMCQContent("Q?", ["A", "B", "C", "D"], "Hindi");
    assert.deepEqual(mcqPassthrough, { question: "Q?", options: ["A", "B", "C", "D"] });
  } finally {
    globalThis.fetch = prevFetch;
    globalThis.localStorage = prevStorage;
    process.env.VITE_OPENROUTER_API_KEY = prevEnv.or;
    process.env.VITE_GEMINI_API_KEY = prevEnv.gem;
    process.env.VITE_GROQ_API_KEY = prevEnv.groq;
  }
});
