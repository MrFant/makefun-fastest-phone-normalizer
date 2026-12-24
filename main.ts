// Entry point for the Fastest Phone Normalizer bounty.
// The grader names the input and output directories in the environment
// (MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR), falling back to /input and /output.
import { normalizeFile } from "./phone.mjs";

const inputDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";

normalizeFile(inputDir, outputDir);