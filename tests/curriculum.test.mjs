import test from "node:test";
import assert from "node:assert/strict";
import {
  CURRICULUM_SECTIONS,
  SKILL_CATEGORIES,
  getLCSLength,
  getRandomAssessment,
  computeAdaptiveDiagnosedLevel,
  computeSkillScores,
  classifyProficiency,
  getProficiencyName,
  getStrongSkillKeys,
  getWeakSkillKeys,
  generateLearningPath,
  getOrderedSections,
} from "../src/curriculumData.js";

test("CURRICULUM_SECTIONS contains 12 unique sections with units and lessons", () => {
  assert.ok(Array.isArray(CURRICULUM_SECTIONS));
  assert.equal(CURRICULUM_SECTIONS.length, 12);

  const sectionIds = new Set();
  for (const section of CURRICULUM_SECTIONS) {
    assert.ok(section.id && section.title);
    assert.equal(sectionIds.has(section.id), false, `Duplicate section id: ${section.id}`);
    sectionIds.add(section.id);
    assert.ok(Array.isArray(section.units) && section.units.length > 0);
    for (const unit of section.units) {
      assert.ok(Array.isArray(unit.lessons) && unit.lessons.length > 0);
    }
  }
});

test("getLCSLength computes longest common subsequence word length accurately", () => {
  assert.equal(getLCSLength(["the", "cat", "sat"], ["the", "cat", "sat"]), 3);
  assert.equal(getLCSLength(["the", "cat", "sat"], ["the", "sat"]), 2);
  assert.equal(getLCSLength(["a", "b", "c"], ["c", "b", "a"]), 1);
  assert.equal(getLCSLength([], ["a", "b"]), 0);
});

test("getRandomAssessment generates 16 items (10 comprehension + 3 reading + 3 writing) across languages & age groups", () => {
  const cases = [
    { age: 8, lang: "English", exp: "I am completely new to this language" },
    { age: 15, lang: "Hindi", exp: "I can recognize some letters and words" },
    { age: 32, lang: "Kannada", exp: "I can read simple sentences" },
    { age: 65, lang: "Tamil", exp: "I can read paragraphs and understand basic content" },
    { age: 25, lang: "Telugu", exp: "I want to improve my vocabulary and communication skills" },
  ];

  for (const { age, lang, exp } of cases) {
    const assessment = getRandomAssessment(age, "Primary", lang, exp);
    const comp = assessment.questions.filter((q) => q.type === "comprehension");
    const reading = assessment.questions.filter((q) => q.type === "reading");
    const writing = assessment.questions.filter((q) => q.type === "writing");

    assert.equal(comp.length, 10, `Expected 10 comprehension questions for ${lang}`);
    assert.equal(reading.length, 3, `Expected 3 reading questions for ${lang}`);
    assert.equal(writing.length, 3, `Expected 3 writing questions for ${lang}`);

    const compIds = new Set(comp.map((q) => q.id));
    assert.equal(compIds.size, 10, `Expected unique comprehension question IDs for ${lang}`);

    for (const w of writing) {
      const perfect = w.evaluator(w.rawQuestion.dictation);
      assert.equal(perfect.score, 10);
      const empty = w.evaluator("");
      assert.equal(empty.score, 0);
    }
  }
});

test("computeAdaptiveDiagnosedLevel advances on high scores and stays bounded 1..5", () => {
  const assessment = getRandomAssessment(25, "Primary", "English", "completely new");
  const allCorrect = {};
  const allWrong = {};

  assessment.questions.forEach((q, idx) => {
    if (q.type === "comprehension") {
      allCorrect[idx] = q.correctIndex;
      allWrong[idx] = (q.correctIndex + 1) % 4;
    }
  });

  const advancedLevel = computeAdaptiveDiagnosedLevel(assessment.questions, allCorrect, assessment.startLevel);
  const baseLevel = computeAdaptiveDiagnosedLevel(assessment.questions, allWrong, assessment.startLevel);

  assert.ok(advancedLevel >= assessment.startLevel && advancedLevel <= 5);
  assert.ok(advancedLevel > baseLevel);
  assert.equal(baseLevel, 1);
});

test("computeSkillScores produces bounded 0..100 scores for all SKILL_CATEGORIES", () => {
  const assessment = getRandomAssessment(28, "Secondary", "English", "simple sentences");
  const selectedAnswers = {};
  const readingAttempts = {};
  const writingAnswers = {};

  assessment.questions.forEach((q, idx) => {
    if (q.type === "comprehension") {
      selectedAnswers[idx] = q.correctIndex;
    } else if (q.type === "reading") {
      readingAttempts[idx] = { matchedCount: 4, totalWords: 5 };
    } else if (q.type === "writing") {
      writingAnswers[idx] = q.rawQuestion.dictation;
    }
  });

  const scores = computeSkillScores(assessment.questions, selectedAnswers, readingAttempts, writingAnswers);
  for (const skill of Object.keys(SKILL_CATEGORIES)) {
    assert.equal(typeof scores[skill], "number", `Missing numeric score for ${skill}`);
    assert.ok(scores[skill] >= 0 && scores[skill] <= 100, `Out-of-range score for ${skill}: ${scores[skill]}`);
  }
  assert.equal(scores.reading_ability, 80);
  assert.equal(scores.writing_ability, 100);
});

test("proficiency classification, skill sorting, and adaptive learning path ordering work as expected", () => {
  const sampleScores = {
    letter_recognition: 95,
    word_recognition: 88,
    vocabulary_recognition: 62,
    sentence_understanding: 55,
    reading_comprehension: 25,
    practical_literacy: 72,
    reading_ability: 78,
    writing_ability: 60,
  };

  const level = classifyProficiency(sampleScores);
  assert.ok(level >= 1 && level <= 12);
  const info = getProficiencyName(level, "English");
  assert.ok(info.name && info.desc);

  const strong = getStrongSkillKeys(sampleScores);
  const weak = getWeakSkillKeys(sampleScores);
  assert.equal(strong[0], "letter_recognition");
  assert.equal(weak[0], "reading_comprehension");

  const path = generateLearningPath(sampleScores);
  assert.ok(Array.isArray(path) && path.length > 0);
  assert.equal(path[0].sectionId, "s6"); // reading_comprehension is weakest (40)

  const ordered = getOrderedSections(sampleScores);
  assert.equal(ordered.length, 12);
});
