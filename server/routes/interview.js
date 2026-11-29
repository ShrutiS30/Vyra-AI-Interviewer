import express from 'express';
import multer from 'multer';
import {
  EXPERIENCE_LEVELS,
  getExperienceLevelDetails,
  generateInterviewQuestions,
  generateQuestionTestCases,
  requireDsaDeliverables,
  isDsaRoundQuestion,
  evaluateAnswers,
  transcribeAudio
} from '../utils/gemini.js';

const router = express.Router();
const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }
});

const VALID_ROUND_TYPES = ['Full SDE Loop', 'DSA', 'System Design', 'Behavioral', 'HR'];
const VALID_EXPERIENCE_LEVELS = Object.keys(EXPERIENCE_LEVELS);

/**
 * POST /api/interview/questions
 * Body: { company: string, roundType: "DSA" | "System Design" | "Behavioral" | "HR" }
 * Returns 5 interview questions styled for that company and round.
 */
router.post('/questions', async (req, res) => {
  try {
    const { company, roundType, experienceLevel = 'sde-1' } = req.body;

    if (!company || !company.trim()) {
      return res.status(400).json({ error: 'company is required.' });
    }
    if (!roundType || !roundType.trim()) {
      return res.status(400).json({ error: 'roundType is required.' });
    }
    if (!VALID_ROUND_TYPES.includes(roundType.trim())) {
      return res.status(400).json({
        error: `Invalid roundType. Must be one of: ${VALID_ROUND_TYPES.join(', ')}`,
      });
    }
    if (!VALID_EXPERIENCE_LEVELS.includes(experienceLevel)) {
      return res.status(400).json({
        error: `Invalid experienceLevel. Must be one of: ${VALID_EXPERIENCE_LEVELS.join(', ')}`,
      });
    }

    const generatedQuestions = await generateInterviewQuestions(company.trim(), roundType.trim(), experienceLevel);
    const questions = generatedQuestions.map((question) =>
      typeof question === 'string' ? question.replace(/^\[(CODING|THEORY)\]\s*/i, '') : String(question)
    );
    const questionTypes = generatedQuestions.map((question) =>
      typeof question === 'string' && /^\[CODING\]\s/i.test(question) ? 'coding' : 'theory'
    );

    return res.json({
      success: true,
      company,
      roundType,
      experienceLevel,
      questions,
      questionTypes,
    });
  } catch (err) {
    console.error('Interview questions error:', err);
    return res.status(500).json({ error: err.message || 'Failed to generate interview questions.' });
  }
});

router.post('/test-cases', async (req, res) => {
  try {
    const { question, experienceLevel = 'sde-1' } = req.body;
    if (typeof question !== 'string' || !question.trim()) {
      return res.status(400).json({ error: 'question is required.' });
    }
    if (!VALID_EXPERIENCE_LEVELS.includes(experienceLevel)) {
      return res.status(400).json({
        error: `Invalid experienceLevel. Must be one of: ${VALID_EXPERIENCE_LEVELS.join(', ')}`,
      });
    }

    const testCases = await generateQuestionTestCases(question.trim(), experienceLevel);
    return res.json({ success: true, testCases });
  } catch (err) {
    console.error('Interview test-case generation error:', err);
    return res.status(500).json({ error: err.message || 'Failed to generate sample test cases.' });
  }
});

/**
 * POST /api/interview/evaluate
 * Body: {
 *   company: string,
 *   answers: Array<{ question: string, answer: string, code?: string, language?: string }>
 * }
 * Returns structured evaluation with score, feedback, strengths, areas for improvement, verdict.
 */
router.post('/evaluate', async (req, res) => {
  try {
    const {
      company,
      answers,
      roundType = 'Full SDE Loop',
      experienceLevel = 'sde-1'
    } = req.body;

    if (!company || !company.trim()) {
      return res.status(400).json({ error: 'company is required.' });
    }
    if (!answers || !Array.isArray(answers) || answers.length === 0) {
      return res.status(400).json({ error: 'answers must be a non-empty array of { question, answer } objects.' });
    }
    if (!VALID_ROUND_TYPES.includes(roundType)) {
      return res.status(400).json({
        error: `Invalid roundType. Must be one of: ${VALID_ROUND_TYPES.join(', ')}`,
      });
    }
    if (!VALID_EXPERIENCE_LEVELS.includes(experienceLevel)) {
      return res.status(400).json({
        error: `Invalid experienceLevel. Must be one of: ${VALID_EXPERIENCE_LEVELS.join(', ')}`,
      });
    }

    // Validate structure
    for (let i = 0; i < answers.length; i++) {
      if (!answers[i].question) {
        return res.status(400).json({ error: `answers[${i}].question is required.` });
      }
    }

    const evaluation = await evaluateAnswers(answers, company.trim(), experienceLevel, roundType);

    return res.json({
      success: true,
      company,
      roundType,
      experienceLevel,
      evaluation,
    });
  } catch (err) {
    console.error('Evaluate error:', err);
    return res.status(500).json({ error: err.message || 'Failed to evaluate answers.' });
  }
});

/**
 * POST /api/interview/transcribe
 * Multipart form-data with field "audio" -> returns { success: true, transcript }
 */
router.post('/transcribe', audioUpload.single('audio'), async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: 'No audio file received.' });
    }
    const mimeType = (req.file.mimetype || 'audio/webm').split(';')[0];
    const transcript = await transcribeAudio(req.file.buffer, mimeType);
    return res.json({ success: true, transcript });
  } catch (err) {
    console.error('Audio transcription error:', err);
    return res.status(500).json({ error: err.message || 'Failed to transcribe audio.' });
  }
});

/**
 * POST /api/interview/followup
 * Body: { company, question, answer }
 * Returns a single follow-up question.
 */
router.post('/followup', async (req, res) => {
  try {
    const {
      company,
      question,
      answer,
      code = '',
      language = 'javascript',
      roundType = 'Full SDE Loop',
      experienceLevel = 'sde-1'
    } = req.body;
    if (!company || !question) return res.status(400).json({ error: 'company and question required.' });
    if (!VALID_ROUND_TYPES.includes(roundType)) {
      return res.status(400).json({
        error: `Invalid roundType. Must be one of: ${VALID_ROUND_TYPES.join(', ')}`,
      });
    }
    if (!VALID_EXPERIENCE_LEVELS.includes(experienceLevel)) {
      return res.status(400).json({
        error: `Invalid experienceLevel. Must be one of: ${VALID_EXPERIENCE_LEVELS.join(', ')}`,
      });
    }
    const level = getExperienceLevelDetails(experienceLevel);
    const { generateText } = await import('../utils/gemini.js');
    const dsaOnlyRule = roundType === 'DSA'
      ? 'This is a DSA round. Keep the follow-up strictly about the algorithm, data structure, complexity, correctness, or edge cases in the current problem. Do not ask about projects, resumes, experience, system design, or behavior.'
      : '';
    const prompt = `You are a ${level.label} interviewer at ${company}. The candidate was asked: "${question}" and answered: "${answer || '(no answer)'}". ${code.trim() ? `They also submitted ${language} code:\n${code}` : 'They did not submit code.'} ${dsaOnlyRule} Ask ONE concise follow-up question that probes the answer or code while staying within this level: ${level.questionGuidance} Return only the question string.`;
    let followup;
    try {
      const text = await generateText(prompt);
      followup = text.trim().replace(/^["']|["']$/g, '');
      if (roundType === 'DSA' && !isDsaRoundQuestion(followup)) {
        followup = 'What is the time and space complexity of your algorithm, and how would you test it with an edge case?';
      }
    } catch {
      followup = roundType === 'DSA'
        ? 'What is the time and space complexity of your algorithm, and how would you test it with an edge case?'
        : code.trim()
          ? `Can you walk me through your ${language} solution and one edge case it should handle?`
        : experienceLevel === 'intern-6-months'
          ? `Can you explain your approach step by step and what you would try next?`
        : `Can you elaborate on your approach and the trade-offs relevant to a ${level.label} engineer at ${company}?`;
    }
    if (roundType === 'DSA') {
      followup = requireDsaDeliverables([followup])[0];
    }
    return res.json({ success: true, question: followup, questionType: 'theory' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
