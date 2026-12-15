import test from "node:test";
import assert from "node:assert/strict";
import { evaluateDrawingAccuracy, cleanWord, getLCSMask, evaluateSpeechMatch } from "../src/evaluators.js";

/** Creates a mock HTML5 Canvas with synthetic RGBA pixel buffer of given alpha coverage ratio. */
const createMockCanvas = (width, height, coverageRatio) => {
  const totalPixels = width * height;
  const inkedPixels = Math.round(totalPixels * coverageRatio);
  const data = new Uint8ClampedArray(totalPixels * 4);
  for (let i = 0; i < inkedPixels; i++) {
    data[i * 4 + 3] = 255;
  }
  return {
    width,
    height,
    getContext: () => ({
      getImageData: () => ({ data }),
    }),
  };
};

test("evaluateDrawingAccuracy scores empty, under-inked, ideal, and over-inked canvases", () => {
  assert.equal(evaluateDrawingAccuracy(null, "A"), 0);
  assert.equal(evaluateDrawingAccuracy(createMockCanvas(200, 100, 0), "A"), 0);

  // For 1 char ("A"): minExpected = 0.042, maxExpected = 0.105
  assert.equal(evaluateDrawingAccuracy(createMockCanvas(200, 100, 0.005), "A"), 0);
  const underInked = evaluateDrawingAccuracy(createMockCanvas(200, 100, 0.021), "A");
  assert.ok(underInked > 0 && underInked < 100, `Expected partial score, got ${underInked}`);

  assert.equal(evaluateDrawingAccuracy(createMockCanvas(200, 100, 0.07), "A"), 100);

  const overInked = evaluateDrawingAccuracy(createMockCanvas(200, 100, 0.30), "A");
  assert.ok(overInked >= 60 && overInked < 100, `Expected penalized score >= 60, got ${overInked}`);
});

test("cleanWord strips punctuation and normalizes case", () => {
  assert.equal(cleanWord("Hello,"), "hello");
  assert.equal(cleanWord("School!"), "school");
  assert.equal(cleanWord("  WORLD?  "), "world");
});

test("getLCSMask and evaluateSpeechMatch align spoken words against target sentences", () => {
  const exact = evaluateSpeechMatch("The cat sat on the mat.", "The cat sat on the mat.");
  assert.equal(exact.matchedCount, 6);
  assert.equal(exact.totalWords, 6);
  assert.equal(exact.accuracyPct, 100);
  assert.deepEqual(exact.scores, [true, true, true, true, true, true]);

  const partial = evaluateSpeechMatch("the cat on mat", "The cat sat on the mat.");
  assert.equal(partial.matchedCount, 4);
  assert.equal(partial.totalWords, 6);
  assert.equal(partial.accuracyPct, 67);
  assert.deepEqual(partial.scores, [true, true, false, true, false, true]);

  const empty = evaluateSpeechMatch("", "The sun is hot");
  assert.equal(empty.matchedCount, 0);
  assert.equal(empty.accuracyPct, 0);
});
