/**
 * Pure client-side evaluation helpers for handwriting tracing and speech/reading alignment.
 */

/**
 * Evaluates handwriting tracing accuracy by comparing drawn ink pixel density
 * on an HTML5 Canvas against expected coverage scaled by target text length.
 * @param {HTMLCanvasElement|{width:number,height:number,getContext:Function}} userCanvas
 * @param {string} targetText
 * @returns {number} Score between 0 and 100
 */
export const evaluateDrawingAccuracy = (userCanvas, targetText) => {
  if (!userCanvas || !targetText) return 0;

  const userCtx = userCanvas.getContext("2d");
  const userData = userCtx.getImageData(0, 0, userCanvas.width, userCanvas.height).data;

  let userPixels = 0;
  const totalPixels = userCanvas.width * userCanvas.height;
  if (totalPixels === 0) return 0;

  for (let i = 0; i < userData.length; i += 4) {
    if (userData[i + 3] > 80) userPixels++;
  }

  const charCount = [...targetText].length;
  const minExpectedCoverage = Math.min(0.03 + charCount * 0.012, 0.18);
  const maxExpectedCoverage = Math.min(0.08 + charCount * 0.025, 0.45);

  const userCoverage = userPixels / totalPixels;

  if (userCoverage < minExpectedCoverage * 0.25) return 0;

  let score;
  if (userCoverage >= minExpectedCoverage && userCoverage <= maxExpectedCoverage) {
    score = 100;
  } else if (userCoverage < minExpectedCoverage) {
    score = Math.round((userCoverage / minExpectedCoverage) * 100);
  } else {
    score = Math.max(60, Math.round(100 - ((userCoverage - maxExpectedCoverage) / maxExpectedCoverage) * 40));
  }

  return Math.min(100, score);
};

/**
 * Strips punctuation and normalizes case/whitespace for word-level comparison.
 * @param {string} w
 * @returns {string}
 */
export const cleanWord = (w) => {
  return String(w || "").replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?]/g, "").toLowerCase().trim();
};

/**
 * Computes a boolean match mask over targetWords aligned via Longest Common Subsequence.
 * @param {string[]} targetWords
 * @param {string[]} spokenWords
 * @returns {boolean[]}
 */
export const getLCSMask = (targetWords, spokenWords) => {
  const m = targetWords.length;
  const n = spokenWords.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (targetWords[i - 1] === spokenWords[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }
  const mask = new Array(m).fill(false);
  let i = m, j = n;
  while (i > 0 && j > 0) {
    if (targetWords[i - 1] === spokenWords[j - 1]) {
      mask[i - 1] = true;
      i--;
      j--;
    } else if (dp[i - 1][j] >= dp[i][j - 1]) {
      i--;
    } else {
      j--;
    }
  }
  return mask;
};

/**
 * Evaluates spoken transcript against target text using LCS word alignment.
 * @param {string} transcript
 * @param {string} targetText
 * @returns {{matchedCount:number, totalWords:number, accuracyPct:number, scores:boolean[]}}
 */
export const evaluateSpeechMatch = (transcript, targetText) => {
  const targetWords = String(targetText || "").split(/\s+/).filter(Boolean);
  const cleanedTargetWords = targetWords.map(cleanWord);
  const spokenWords = String(transcript || "").split(/\s+/).filter(Boolean).map(cleanWord);
  const scores = getLCSMask(cleanedTargetWords, spokenWords);
  const matchedCount = scores.filter(Boolean).length;
  const totalWords = targetWords.length;
  const accuracyPct = totalWords > 0 ? Math.round((matchedCount / totalWords) * 100) : 0;
  return { matchedCount, totalWords, accuracyPct, scores };
};
