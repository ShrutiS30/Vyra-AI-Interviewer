import { GoogleGenerativeAI } from '@google/generative-ai';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
dotenv.config({ path: join(__dirname, '..', '.env') });

const MODEL_CANDIDATES = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest'];
const genAI = process.env.GEMINI_API_KEY ? new GoogleGenerativeAI(process.env.GEMINI_API_KEY) : null;

const EXPERIENCE_LEVELS = {
  'intern-6-months': {
    label: '6-Month SDE Internship',
    experience: 'student or up to six months of experience',
    difficulty: 'foundational',
    questionGuidance: 'Use beginner-friendly arrays, strings, loops, hash maps, simple debugging, and small project questions. Explain concepts plainly. Do not use hard algorithms, advanced dynamic programming, distributed systems, production ownership, or assume prior full-time experience.',
    evaluationGuidance: 'Reward clear fundamentals, curiosity, communication, and reasoning through a simple solution. Do not expect production experience, advanced optimization, large-scale design, or leadership scope.'
  },
  'sde-1': {
    label: 'SDE I / New Grad',
    experience: 'entry-level or up to two years of experience',
    difficulty: 'entry-level',
    questionGuidance: 'Use easy-to-medium algorithms, core CS, basic object-oriented design, and scoped single-service design. Avoid hard dynamic programming, large-scale distributed architecture, and senior-level ownership expectations.',
    evaluationGuidance: 'Expect sound fundamentals, a correct and reasonably efficient solution, basic edge cases, and ownership of a small feature. Do not grade against a senior or staff engineering bar.'
  },
  'sde-2': {
    label: 'SDE II',
    experience: 'approximately two to five years of experience',
    difficulty: 'intermediate',
    questionGuidance: 'Use medium-to-hard algorithms, independent problem decomposition, production service design, practical scalability, and feature ownership. Avoid organization-wide strategy expectations.',
    evaluationGuidance: 'Expect independent problem-solving, complexity analysis, practical design trade-offs, testing, and ownership of production features.'
  },
  'sde-3': {
    label: 'SDE III / Senior',
    experience: 'approximately five to eight years of experience',
    difficulty: 'advanced',
    questionGuidance: 'Use hard algorithms where relevant, multi-service architecture, reliability and operational trade-offs, ambiguity, and technical leadership or mentoring.',
    evaluationGuidance: 'Expect deep technical reasoning, robust architecture and operational trade-offs, cross-team collaboration, and technical leadership.'
  },
  'staff-sde': {
    label: 'Staff SDE',
    experience: 'staff-level engineering experience',
    difficulty: 'staff-level',
    questionGuidance: 'Focus on ambiguous, cross-team and organization-scale technical problems, architecture strategy, migration, reliability, and long-term trade-offs. Do not make every question a coding puzzle.',
    evaluationGuidance: 'Expect organization-wide technical influence, strategic trade-offs, durable architecture, risk management, and alignment across teams.'
  }
};

function getExperienceLevelDetails(levelId = 'sde-1') {
  return EXPERIENCE_LEVELS[levelId] || EXPERIENCE_LEVELS['sde-1'];
}

/**
 * Company-specific interview style context
 */
const COMPANY_STYLES = {
  Google: `Google interviews focus on LeetCode-hard algorithmic problems, data structures, 
    system design at massive scale, and assessing "Googleyness" (intellectual humility, 
    comfort with ambiguity, passion for technology). Questions are precise and deeply technical.`,

  Amazon: `Amazon interviews revolve around the 16 Leadership Principles (Customer Obsession, 
    Ownership, Invent and Simplify, Dive Deep, etc.). Candidates are expected to use the STAR 
    method (Situation, Task, Action, Result). Technical questions emphasize scalable OOP design 
    and distributed systems.`,

  Microsoft: `Microsoft focuses on problem-solving ability, teamwork, and growth mindset. 
    Coding questions are moderate to hard, emphasizing clean solutions. Design questions test 
    real-world product thinking. Culture fit around collaboration and learning is key.`,

  Meta: `Meta (Facebook) prizes coding speed and accuracy, product sense, scalability to 
    billions of users, and ML/AI awareness. Expect graph problems, dynamic programming, and 
    system design for social-network-scale products. Move fast and iterate.`,

  Apple: `Apple interviews test attention to detail, user-centric thinking, clean and elegant 
    code, and deep domain expertise. Candidates should demonstrate obsessive quality, 
    understanding of hardware-software interplay, and pride in craftsmanship.`,

  Netflix: `Netflix interviews focus on culture fit ("Freedom & Responsibility"), innovation, 
    senior-level independent judgment, and streaming/media technology. Expect questions on 
    distributed systems, CDN design, and evidence of autonomous high-impact work.`,

  Uber: `Uber interviews emphasize real-world engineering challenges: maps, routing, 
    geospatial systems, and distributed systems at scale. Problems are grounded in practical 
    transportation/logistics scenarios. Strong focus on scalability and reliability.`,
};

function getCompanyStyle(company) {
  const key = Object.keys(COMPANY_STYLES).find(
    (k) => k.toLowerCase() === String(company || '').trim().toLowerCase()
  );
  return (key && COMPANY_STYLES[key]) || `${company} is a leading tech company. Ask professional, 
    relevant technical and behavioral questions appropriate for a software engineering role.`;
}

/**
 * Generate text via Gemini, trying candidate models in order, and return the response string.
 */
async function generateText(prompt) {
  if (!genAI) {
    throw new Error('GEMINI_API_KEY is not configured in server/.env');
  }
  let lastErr;
  for (const modelName of MODEL_CANDIDATES) {
    try {
      const m = genAI.getGenerativeModel({ model: modelName });
      const result = await m.generateContent(prompt);
      return result.response.text();
    } catch (err) {
      lastErr = err;
      console.error(`[Gemini Error] model=${modelName} status=${err.status || 'unknown'}:`, err.message);
    }
  }
  throw lastErr;
}

/**
 * Fallback question bank when GEMINI_API_KEY is not configured or invalid.
 */
function fallbackResumeQuestions(resumeText, company, experienceLevel) {
  const level = getExperienceLevelDetails(experienceLevel);
  const snippet = resumeText.split(/\s+/).slice(0, 12).join(' ');
  if (experienceLevel === 'intern-6-months') {
    return [
      `At ${company}, explain the project on your resume ("${snippet}...") in your own words. What part did you build?`,
      'What was one bug or challenge in this project, and how did you investigate it?',
      'Which data structure or programming concept did you use in the project, and why was it suitable?',
      'How did you test that your project worked for a normal case and an edge case?',
      'If you had another week to improve this project, what small change would you make first?'
    ];
  }
  return [
    `For a ${level.label} interview at ${company}, walk me through a project on your resume ("${snippet}...") and explain your contribution.`,
    `What technical trade-off did you make in that project, and what alternative did you consider?`,
    `Describe a difficult bug or performance issue from your resume and how you diagnosed it.`,
    `How did you test the project and handle its most important edge cases?`,
    `What would you improve next, given the expectations for a ${level.label} engineer?`
  ];
}

function requireDsaDeliverables(questions) {
  return questions.map((question) => `${question} Write the solution in your selected language. Then explain your approach, why it is correct, its time and space complexity, and relevant edge cases.`);
}

function addQuestionTypeMarkers(questions, roundType, experienceLevel) {
  if (roundType !== 'DSA' && roundType !== 'Full SDE Loop') return questions;

  const seniorDsa = experienceLevel === 'sde-3' || experienceLevel === 'staff-sde';
  const codingIndexes = roundType === 'Full SDE Loop'
    ? new Set([0])
    : seniorDsa
      ? new Set([0, 1, 3])
      : experienceLevel === 'sde-2'
        ? new Set([0, 1, 4])
        : new Set([0, 1, 2, 3, 4]);

  return questions.map((question, index) => {
    const marker = codingIndexes.has(index) ? '[CODING]' : '[THEORY]';
    const taggedQuestion = `${marker} ${question}`;
    return codingIndexes.has(index)
      ? requireDsaDeliverables([taggedQuestion])[0]
      : taggedQuestion;
  });
}

function fallbackInterviewQuestions(company, roundType, experienceLevel) {
  const bank = {
    DSA: [
      `[${company} DSA] Given an array of integers and a target sum, how would you find all unique triplets that sum to zero? Discuss time and space complexity.`,
      `[${company} DSA] Design an LRU Cache with O(1) get and put operations. What data structures do you combine and why?`,
      `[${company} DSA] Given a directed graph, how do you detect whether a cycle exists? Compare DFS recursion stack vs. Kahn's topological sort.`,
      `[${company} DSA] How would you find the Kth largest element in an unsorted stream of integers? Compare heap vs. Quickselect.`,
      `[${company} DSA] Given a binary tree, serialize and deserialize it efficiently. How do you handle edge cases like skewed trees?`
    ],
    'System Design': [
      `[${company} System Design] Design a globally distributed URL shortener handling 100M daily active users. Discuss hashing, DB partitioning, and caching.`,
      `[${company} System Design] How would you design a real-time rate limiter for ${company}'s API gateway? Compare token bucket vs. sliding window log.`,
      `[${company} System Design] Design a scalable notification service supporting push, email, and SMS with at-least-once delivery guarantees.`,
      `[${company} System Design] How do you design a news feed or timeline service that balances fan-out-on-write vs. fan-out-on-read?`,
      `[${company} System Design] Explain how consistent hashing works and why it is critical for distributed caches and storage nodes.`
    ],
    Behavioral: [
      `[${company} Behavioral] Tell me about a time you disagreed with a senior engineer or manager on a technical decision. How did you handle it?`,
      `[${company} Behavioral] Describe a situation where you had to deliver a complex feature under a tight deadline with ambiguous requirements.`,
      `[${company} Behavioral] Tell me about a mistake or outage you caused. What did you learn and how did you prevent it from happening again?`,
      `[${company} Behavioral] Give an example of when you went above and beyond your immediate role to improve team productivity or customer experience.`,
      `[${company} Behavioral] Describe a time you mentored someone or received tough feedback. How did you respond?`
    ],
    HR: [
      `[${company} HR] Why are you interested in joining ${company} specifically as a Software Development Engineer?`,
      `[${company} HR] What kind of engineering culture and team environment helps you do your best work?`,
      `[${company} HR] Where do you see your technical career evolving over the next 3 to 5 years?`,
      `[${company} HR] Tell me about a project you are most proud of and why it mattered to you.`,
      `[${company} HR] What are your expectations around role scope, growth, and compensation?`
    ],
    'Full SDE Loop': [
      `[${company} DSA] How would you detect and remove a cycle in a linked list in O(1) space, and how do you prove Floyd's algorithm works?`,
      `[${company} System Design] Design a high-throughput distributed job scheduler. How do you ensure fault tolerance and avoid duplicate execution?`,
      `[${company} CS Core] Explain the difference between processes and threads, how virtual memory works, and what happens during a context switch.`,
      `[${company} CS Core] What are ACID properties in databases, and how do isolation levels prevent dirty reads and phantom reads?`,
      `[${company} Behavioral] Tell me about a time you owned an ambiguous problem end-to-end and drove it to completion.`
    ]
  };

  const internQuestions = {
    DSA: [
      `[${company} Internship] Given a string, count how many vowels it contains. Explain your loop and its time complexity.`,
      `[${company} Internship] Find the largest number in an array by scanning it once. What should happen for an empty array?`,
      `[${company} Internship] Given a list of names, explain how you would check whether a name appears more than once.`,
      `[${company} Internship] Reverse a string and describe one simple test case for your solution.`,
      `[${company} Internship] Given numbers from 1 to 10 with one missing, describe a straightforward way to find the missing number.`
    ],
    'System Design': [
      `[${company} Internship] Design a small in-memory to-do list with operations to add, complete, and list tasks.`,
      `[${company} Internship] Sketch the basic screens and data for a class schedule app. How would a student add a course?`,
      `[${company} Internship] Design a simple API for saving and viewing personal notes. Name two endpoints and the data each uses.`,
      `[${company} Internship] How would you organize the code for a small library book tracker?`,
      `[${company} Internship] A small project loses a task when it restarts. What simple change would let it save tasks between runs?`
    ],
    Behavioral: [
      `[${company} Internship] Tell me about a class or personal project you worked on and the part you contributed.`,
      `[${company} Internship] Describe a time you got stuck on a technical problem. What did you try first?`,
      `[${company} Internship] Tell me about feedback you received on an assignment or project and what you changed.`,
      `[${company} Internship] Describe how you coordinated work with a teammate on a school or personal project.`,
      `[${company} Internship] What is a new technical concept you learned recently, and how did you practice it?`
    ],
    HR: [
      `[${company} Internship] What do you hope to learn during a six-month software engineering internship?`,
      `[${company} Internship] Which class or personal project made you interested in software engineering?`,
      `[${company} Internship] How do you approach learning a tool or language you have not used before?`,
      `[${company} Internship] What kind of feedback helps you improve your work?`,
      `[${company} Internship] What would make this internship a successful learning experience for you?`
    ],
    'Full SDE Loop': [
      `[${company} Internship DSA] Find the largest value in a small array and explain your approach.`,
      `[${company} Internship CS Core] What is the difference between a variable and a function? Give a simple example.`,
      `[${company} Internship Design] Sketch a simple to-do list app that saves tasks while it is running.`,
      `[${company} Internship Project] Explain one project on your resume and the part you personally built.`,
      `[${company} Internship Behavioral] Tell me about a time you learned from a mistake in a class or personal project.`
    ]
  };

  const sde1Questions = {
    DSA: [
      `[${company} SDE I] Given an array and a target, return the indices of two values that sum to the target.`,
      `[${company} SDE I] Merge two sorted arrays and explain the time and space complexity.`,
      `[${company} SDE I] Check whether a string has balanced parentheses using a stack.`,
      `[${company} SDE I] Use a hash map to find the first non-repeating character in a string.`,
      `[${company} SDE I] Traverse a binary tree level by level and explain your queue-based approach.`
    ],
    'System Design': [
      `[${company} SDE I] Design a basic library service with APIs to add a book and search by title. Keep it to one application and database.`,
      `[${company} SDE I] Design a simple task tracker for one team. Describe its API and data model without distributed systems.`,
      `[${company} SDE I] Design a single-service URL shortener. Explain how you store and retrieve short links.`,
      `[${company} SDE I] How would you structure a small service that lets users save and view notes?`,
      `[${company} SDE I] Describe how you would add basic input validation and error handling to a user registration endpoint.`
    ],
    Behavioral: [
      `[${company} SDE I] Tell me about a feature you completed in a school, personal, or work project.`,
      `[${company} SDE I] Describe a bug you found and the steps you used to fix it.`,
      `[${company} SDE I] Tell me about a time you had to learn a technology quickly to finish a task.`,
      `[${company} SDE I] Describe how you handled a disagreement with a teammate on a project.`,
      `[${company} SDE I] Tell me about feedback that changed how you approach coding or testing.`
    ],
    HR: [
      `[${company} SDE I] Why are you interested in starting your software engineering career at ${company}?`,
      `[${company} SDE I] What kind of engineering work would you like to learn more about?`,
      `[${company} SDE I] How do you keep your technical skills growing?`,
      `[${company} SDE I] What do you value in a collaborative engineering team?`,
      `[${company} SDE I] What is one goal you have for your first year as an engineer?`
    ],
    'Full SDE Loop': [
      `[${company} SDE I DSA] Solve a two-sum problem and explain the hash map approach.`,
      `[${company} SDE I CS Core] Explain how a hash map works and one case where collisions can happen.`,
      `[${company} SDE I Design] Design a small single-service task tracker with a simple data model.`,
      `[${company} SDE I Testing] How would you test a feature that accepts and validates user input?`,
      `[${company} SDE I Behavioral] Tell me about a feature or bug fix you owned in a project.`
    ]
  };

  const seniorQuestions = {
    DSA: [
      `[${company} Senior SDE] Design an algorithm to merge K sorted streams efficiently and analyze its complexity.`,
      `[${company} Senior SDE] How would you find strongly connected components in a large directed graph?`,
      `[${company} Senior SDE] Design a concurrent LRU cache and explain its consistency and contention trade-offs.`,
      `[${company} Senior SDE] Given a large event stream, find approximate top-K items under memory constraints.`,
      `[${company} Senior SDE] How would you adapt a shortest-path algorithm for frequently changing edge weights?`
    ],
    'System Design': [
      `[${company} Senior SDE] Design a multi-region event platform and explain consistency, failover, and recovery trade-offs.`,
      `[${company} Senior SDE] Design a globally available storage service. How do you handle replication, hot keys, and regional failures?`,
      `[${company} Senior SDE] Evolve a monolith into services while controlling migration risk and maintaining delivery speed.`,
      `[${company} Senior SDE] Design a high-throughput messaging platform with backpressure, retries, and tenant isolation.`,
      `[${company} Senior SDE] How would you define reliability objectives and capacity strategy for a critical platform?`
    ],
    Behavioral: [
      `[${company} Senior SDE] Describe a cross-team technical decision you led and how you aligned teams around it.`,
      `[${company} Senior SDE] Tell me about a production incident where your response changed the system or operating process.`,
      `[${company} Senior SDE] How have you mentored engineers while maintaining delivery on a complex project?`,
      `[${company} Senior SDE] Describe a technical strategy you changed after new evidence emerged.`,
      `[${company} Senior SDE] Tell me about a time you reduced risk across a project with ambiguous ownership.`
    ],
    HR: [
      `[${company} Senior SDE] What technical area would you aim to improve across teams at ${company}?`,
      `[${company} Senior SDE] How do you balance long-term platform investment with immediate product needs?`,
      `[${company} Senior SDE] What kind of organizational environment helps you have broad technical impact?`,
      `[${company} Senior SDE] How do you handle disagreement when teams have competing technical priorities?`,
      `[${company} Senior SDE] What scope of responsibility are you looking for in your next role?`
    ],
    'Full SDE Loop': [
      `[${company} Senior SDE DSA] Merge K sorted streams efficiently and explain the complexity trade-offs.`,
      `[${company} Senior SDE Design] Design a multi-region service with explicit failure and recovery behavior.`,
      `[${company} Senior SDE Reliability] How would you set and defend an availability objective for a critical service?`,
      `[${company} Senior SDE Architecture] Describe a risky migration plan and how you would stage and roll it out.`,
      `[${company} Senior SDE Leadership] Tell me about a cross-team decision you influenced without direct authority.`
    ]
  };

  const levelQuestions = experienceLevel === 'intern-6-months'
    ? internQuestions
    : experienceLevel === 'sde-1'
      ? sde1Questions
      : experienceLevel === 'sde-3' || experienceLevel === 'staff-sde'
        ? seniorQuestions
        : bank;
  const questions = levelQuestions[roundType] || levelQuestions['Full SDE Loop'] || bank['Full SDE Loop'];
  return addQuestionTypeMarkers(questions, roundType, experienceLevel);
}

const DSA_TOPIC_PATTERN = /\b(array|arrays|string|strings|hash ?map|dictionary|set|linked list|tree|graph|stack|queue|heap|sort|search|substring|subarray|sliding window|two pointers?|recursion|dynamic programming|complexity|matrix|integer|trie|backtracking|topological|cycle|parentheses|non-repeating|kth|shortest path|traversal|algorithm)\b/i;
const NON_DSA_QUESTION_PATTERN = /\b(project|resume|experience|team|leadership|behavioral|career|strengths|weaknesses|system design|tell me about yourself)\b/i;

function isDsaRoundQuestion(question) {
  return DSA_TOPIC_PATTERN.test(question) && !NON_DSA_QUESTION_PATTERN.test(question);
}

const NON_ANSWER_PHRASES = new Set([
  'i dont know', "i don't know", 'idk', 'no idea', 'dont know', "don't know",
  'skip', 'pass', 'nothing', 'none', 'na', 'n/a', 'not sure', 'no', 'yes',
  '(no answer provided)', 'no answer provided', 'not aware'
]);

function classifyAnswer(answer) {
  const raw = String(answer || '').trim();
  const normalized = raw.toLowerCase().replace(/[.,!?'"`]/g, '').replace(/\s+/g, ' ').trim();
  if (!raw || NON_ANSWER_PHRASES.has(normalized)) {
    return { isNonAnswer: true, words: 0 };
  }
  const words = raw.split(/\s+/).filter(Boolean).length;
  if (words < 5) {
    return { isNonAnswer: true, words };
  }
  return { isNonAnswer: false, words };
}

function fallbackEvaluate(qaPairs, company, experienceLevel = 'sde-1', roundType = 'Full SDE Loop') {
  const level = getExperienceLevelDetails(experienceLevel);
  const perQuestionFeedback = qaPairs.map((qa) => {
    const { isNonAnswer, words } = classifyAnswer(qa.answer);
    const hasCode = Boolean(String(qa.code || '').trim());
    if (qa.questionType === 'coding') {
      if (!hasCode || isNonAnswer) {
        const missing = [
          !hasCode ? 'code' : '',
          isNonAnswer ? 'an explanation' : ''
        ].filter(Boolean);
        return {
          question: qa.question,
          score: !hasCode && isNonAnswer ? 0 : 2,
          feedback: `Missing ${missing.join(' and ')}. Offline evaluation cannot execute or verify code; provide both a complete solution and an explanation covering correctness, time and space complexity, and edge cases.`
        };
      }
      return {
        question: qa.question,
        score: 3,
        feedback: 'Code and explanation were submitted. Offline evaluation cannot execute the code or verify its correctness and complexity; enable the AI evaluator for a full code review.'
      };
    }
    if (isNonAnswer && !hasCode) {
      return {
        question: qa.question,
        score: 0,
        feedback: `No substantive answer provided. At the ${level.label} level at ${company}, make an attempt by explaining what you know, asking clarifying questions, or outlining a first step.`
      };
    }
    if (hasCode && isNonAnswer) {
      return {
        question: qa.question,
        score: 3,
        feedback: `Your ${qa.language || 'submitted'} code was saved, but offline evaluation cannot execute it. Explain your approach and verify correctness with examples and edge cases.`
      };
    }
    if (words < 12) {
      return {
        question: qa.question,
        score: 1,
        feedback: `Response is too brief (${words} words). Add enough detail to show your reasoning and understanding for a ${level.label} candidate.`
      };
    }
    if (words < 28) {
      return {
        question: qa.question,
        score: 3,
        feedback: `Partial answer (${words} words). Explain your approach, a relevant example, and the trade-offs expected at the ${level.label} level.`
      };
    }
    const qScore = Math.min(8, Math.round(4 + Math.min((words - 25) / 20, 4)));
    return {
      question: qa.question,
      score: qScore,
      feedback: `Reasonable length (${words} words). To improve for a ${level.label} interview at ${company}, make your reasoning and relevant trade-offs explicit.`
    };
  });

  const totalScore = perQuestionFeedback.reduce((sum, item) => sum + item.score, 0);
  const overallScore = qaPairs.length > 0 ? Math.round((totalScore / qaPairs.length) * 10) / 10 : 0;
  const finalVerdict = overallScore >= 8 ? 'Strong Hire' : overallScore >= 6 ? 'Hire' : 'No Hire';
  const anySubstantive = perQuestionFeedback.some((item) => item.score >= 3);

  return {
    overallScore,
    perQuestionFeedback,
    strengths: anySubstantive
      ? [
          'Attempted to explain technical concepts in multiple responses.',
          `Engaged with ${company}-style SDE interview prompts.`
        ]
      : [
          'No technical strengths demonstrated in this session — most responses were skipped or non-answers.'
        ],
    areasForImprovement: [
      'When unsure, explain what you know, state assumptions, and describe a reasonable first step.',
      level.evaluationGuidance,
      'Use a clear example to support behavioral answers and explain your own contribution.'
    ],
    finalVerdict,
    verdictReason: `Offline evaluation (Gemini API unavailable): scored ${overallScore}/10 against the ${level.label} bar at ${company}.`
  };
}

/**
 * Generate resume-based interview questions tailored to a company.
 * @param {string} resumeText - Extracted resume text
 * @param {string} company - Target company name
 * @returns {Promise<string[]>} Array of 5 questions
 */
async function generateResumeQuestions(resumeText, company, experienceLevel = 'sde-1') {
  try {
    const companyStyle = getCompanyStyle(company);
    const level = getExperienceLevelDetails(experienceLevel);

    const prompt = `You are a ${level.label} interviewer at ${company} preparing for a candidate interview.

Company Interview Style:
${companyStyle}

Candidate Role Level:
${level.label} (${level.experience}).
Difficulty rules: ${level.questionGuidance}
Use the candidate's resume to personalize questions, but never exceed this difficulty level. This level cap overrides any more advanced company-style expectations.

Candidate Resume:
${resumeText}

Based on the resume above, generate exactly 5 targeted interview questions that:
1. Directly reference specific projects, technologies, or experiences from the resume
2. Are tailored to how ${company} would probe those experiences
3. Assess depth appropriate for a ${level.label}, not just surface-level recall
4. Vary in type while staying within the role-level difficulty

Return ONLY a JSON array of 5 question strings. No explanations, no markdown, just valid JSON.
Example: ["Question 1?", "Question 2?", "Question 3?", "Question 4?", "Question 5?"]`;

    const text = await generateText(prompt);
    const cleaned = text.replace(/```json\n?/gi, '').replace(/```\n?/g, '').trim();
    return JSON.parse(cleaned);
  } catch (err) {
    console.warn('Gemini unavailable for resume questions, using fallback:', err.message);
    return fallbackResumeQuestions(resumeText, company, experienceLevel);
  }
}

/**
 * Generate company-style interview questions for a given round type.
 * @param {string} company - Target company name
 * @param {string} roundType - Full SDE Loop | DSA | System Design | Behavioral | HR
 * @returns {Promise<string[]>} Array of 5 questions
 */
async function generateInterviewQuestions(company, roundType, experienceLevel = 'sde-1') {
  try {
    const companyStyle = getCompanyStyle(company);
    const level = getExperienceLevelDetails(experienceLevel);

    const roundContext = {
      'Full SDE Loop': 'Comprehensive SDE interview covering Data Structures & Algorithms, System Design, CS fundamentals (OS, DBMS, Networking, OOP), and Behavioral/Leadership questions.',
      DSA: 'Data Structures & Algorithms coding round. Focus on problem-solving, time/space complexity, and optimal solutions.',
      'System Design': 'System Design round. Focus on scalable architecture, trade-offs, databases, APIs, and distributed systems.',
      Behavioral: 'Behavioral round. Focus on past experiences, teamwork, conflict resolution, leadership, and cultural fit.',
      HR: 'HR round. Focus on career goals, salary expectations, company fit, work style, and motivation.',
    };

    const context = roundContext[roundType] || `${roundType} round interview.`;
    const roundRules = roundType === 'DSA'
      ? `Ask only standalone Data Structures and Algorithms questions; do not ask about projects, resumes, past experience, system design, behavioral topics, or company fit. Include both coding problems and theoretical DSA questions. Prefix every question with [CODING] when the candidate must implement a solution, or [THEORY] when it only asks for conceptual reasoning.`
      : roundType === 'Full SDE Loop'
        ? `Prefix every question with [CODING] only when it asks the candidate to implement an algorithm in code; prefix all system design, CS fundamentals, and behavioral questions with [THEORY].`
        : '';

    const prompt = `You are a ${level.label} interviewer at ${company} conducting a ${roundType} interview.

Company Interview Style:
${companyStyle}

Round Context:
${context}

Candidate Role Level:
${level.label} (${level.experience}); difficulty: ${level.difficulty}.
Strict difficulty ceiling: ${level.questionGuidance}
This role-level ceiling overrides any more advanced company style or round description. Never ask questions intended for a more senior level. For interns and SDE I candidates, do not introduce hard algorithm puzzles, distributed systems, or expectations of production ownership.
${roundRules}

Generate exactly 5 ${roundType} interview questions that:
1. Authentically reflect how ${company} actually interviews for this round
2. Are challenging only within the stated ${level.label} difficulty ceiling
3. Test what ${company} specifically values in candidates
4. Are distinct and cover different aspects of the round

Return ONLY a JSON array of 5 question strings. No explanations, no markdown, just valid JSON.
Example: ["Question 1?", "Question 2?", "Question 3?", "Question 4?", "Question 5?"]`;

    const text = await generateText(prompt);
    const cleaned = text.replace(/```json\n?/gi, '').replace(/```\n?/g, '').trim();
    const questions = JSON.parse(cleaned);
    if (roundType === 'DSA' || roundType === 'Full SDE Loop') {
      const validQuestions = Array.isArray(questions) &&
        questions.length === 5 &&
        questions.every((question) => {
          if (typeof question !== 'string' || !/^\[(CODING|THEORY)\]\s/i.test(question)) return false;
          return roundType !== 'DSA' || isDsaRoundQuestion(question.replace(/^\[(CODING|THEORY)\]\s*/i, ''));
        });
      if (!validQuestions) {
        console.warn(`Generated ${roundType} questions lacked valid type markers; using the typed fallback set.`);
        return fallbackInterviewQuestions(company, roundType, experienceLevel);
      }
      return questions.map((question) => {
        const isCoding = /^\[CODING\]\s/i.test(question);
        const cleanQuestion = question.replace(/^\[(CODING|THEORY)\]\s*/i, '');
        const taggedQuestion = `${isCoding ? '[CODING]' : '[THEORY]'} ${cleanQuestion}`;
        return isCoding ? requireDsaDeliverables([taggedQuestion])[0] : taggedQuestion;
      });
    }
    return questions;
  } catch (err) {
    console.warn('Gemini unavailable for interview questions, using fallback:', err.message);
    return fallbackInterviewQuestions(company, roundType, experienceLevel);
  }
}

async function generateQuestionTestCases(question, experienceLevel = 'sde-1') {
  const level = getExperienceLevelDetails(experienceLevel);
  const prompt = `Create exactly 3 useful sample test cases for this ${level.label} coding interview problem.

Problem:
${question}

Include one normal case, one edge case, and one boundary or tricky case. Use concise, language-independent input and expected output strings. Ensure every expected output follows from the problem statement; state a necessary assumption in "purpose" if the prompt is ambiguous. Do not write solution code.

Return ONLY a JSON array with this exact shape:
[{"input":"...","expectedOutput":"...","purpose":"..."},{"input":"...","expectedOutput":"...","purpose":"..."},{"input":"...","expectedOutput":"...","purpose":"..."}]`;

  const text = await generateText(prompt);
  const cleaned = text.replace(/```json\n?/gi, '').replace(/```\n?/g, '').trim();
  const testCases = JSON.parse(cleaned);
  if (
    !Array.isArray(testCases) ||
    testCases.length !== 3 ||
    !testCases.every((testCase) =>
      testCase &&
      typeof testCase.input === 'string' &&
      typeof testCase.expectedOutput === 'string' &&
      typeof testCase.purpose === 'string'
    )
  ) {
    throw new Error('The test-case generator returned an invalid response.');
  }
  return testCases;
}

/**
 * Evaluate interview answers and return structured feedback.
 * @param {Array<{question: string, answer: string}>} qaPairs
 * @param {string} company
 * @returns {Promise<Object>} Evaluation result
 */
async function evaluateAnswers(qaPairs, company, experienceLevel = 'sde-1', roundType = 'Full SDE Loop') {
  try {
    const companyStyle = getCompanyStyle(company);
    const level = getExperienceLevelDetails(experienceLevel);

    const qaBlock = qaPairs
      .map((qa, i) => [
        `Q${i + 1} (${qa.questionType || 'theory'}): ${qa.question}`,
        `A${i + 1}: ${qa.answer || '(No answer provided)'}`,
        qa.code ? `Code (${qa.language || 'unknown language'}):\n${qa.code}` : '',
        qa.testCases?.length
          ? `Provided sample test cases:\n${qa.testCases.map((testCase, index) => `Case ${index + 1} (${testCase.purpose}): input=${testCase.input}; expected=${testCase.expectedOutput}`).join('\n')}`
          : ''
      ].filter(Boolean).join('\n'))
      .join('\n\n');
    const roundRules = roundType === 'DSA' || qaPairs.some((qa) => qa.questionType === 'coding')
      ? `Evaluate every question according to its coding/theory type. For coding questions, evaluate BOTH submitted code and explanation. Review code statically; do not claim it was executed. Check algorithmic correctness, implementation/syntax issues, whether the stated approach matches the code, accuracy of time and space complexity, each provided sample test case, additional edge cases, and test coverage. Score code correctness and implementation (50%), explanation and complexity analysis (35%), and edge cases/testing/readability (15%). If either code or explanation is missing for a coding question, score it no higher than 2/10; if both are missing, score 0/10. In coding-question feedback, explicitly include "Code correctness", "Explanation", "Time complexity", "Space complexity", and "Edge cases/tests" findings. For theoretical questions, evaluate conceptual understanding and do not penalize missing code.`
      : '';

    const prompt = `You are a ${level.label} hiring manager at ${company} evaluating a candidate's SDE interview performance.

Company Interview Style:
${companyStyle}

Candidate Role Level:
${level.label} (${level.experience}).
Evaluation calibration: ${level.evaluationGuidance}
Do not compare the candidate to a more senior level.
${roundRules}

Interview Q&A:
${qaBlock}

STRICT GRADING RULES:
1. If both spoken answer and submitted code are empty, skipped, or non-answers like "I don't know", "idk", or "no idea", award 0 or 1 out of 10. Evaluate submitted code for correctness, clarity, complexity, and edge cases at the selected role level.
2. Do NOT give credit or praise ("Good attempt") for empty, vague, or non-technical answers.
3. Calibrate to the ${level.label} bar at ${company}: reward the appropriate fundamentals, reasoning, testing, and trade-offs for this level; do not require senior-only skills.
4. "overallScore" must reflect the actual average performance (0-10). If most answers are 0-1, overallScore MUST be 0-1 and finalVerdict MUST be "No Hire".

Evaluate the candidate's performance from ${company}'s perspective. Return a JSON object with EXACTLY this structure:
{
  "overallScore": <number 0-10>,
  "perQuestionFeedback": [
    {
      "question": "<question text>",
      "score": <number 0-10>,
      "feedback": "<strict, specific, actionable feedback for this answer>"
    }
  ],
  "strengths": ["<strength 1>", "<strength 2>"],
  "areasForImprovement": ["<area 1>", "<area 2>", "<area 3>"],
  "finalVerdict": "<Strong Hire | Hire | No Hire>",
  "verdictReason": "<1-2 sentence explanation of the verdict from ${company}'s perspective>"
}

Return ONLY valid JSON. No markdown, no extra text.`;

    const text = await generateText(prompt);
    const cleaned = text.replace(/```json\n?/gi, '').replace(/```\n?/g, '').trim();
    const parsed = JSON.parse(cleaned);

    // Enforce strict floor/ceiling on non-answers even if LLM was overly generous
    if (Array.isArray(parsed.perQuestionFeedback)) {
      parsed.perQuestionFeedback = parsed.perQuestionFeedback.map((item, idx) => {
        const { isNonAnswer } = classifyAnswer(qaPairs[idx]?.answer);
        const hasCode = Boolean(String(qaPairs[idx]?.code || '').trim());
        if (qaPairs[idx]?.questionType === 'coding' && (!hasCode || isNonAnswer)) {
          const missing = [
            !hasCode ? 'code' : '',
            isNonAnswer ? 'an explanation' : ''
          ].filter(Boolean);
          const maxScore = !hasCode && isNonAnswer ? 0 : 2;
          return {
            ...item,
            score: Math.min(Number(item.score) || 0, maxScore),
            feedback: `Missing ${missing.join(' and ')}. A DSA response must include both code and an explanation of correctness, complexity, and edge cases. ${item.feedback || ''}`.trim()
          };
        }
        if (isNonAnswer && !hasCode && item.score > 1) {
          return {
            ...item,
            score: 0,
            feedback: `No substantive technical answer provided. ${item.feedback || ''}`.trim()
          };
        }
        return item;
      });
      const avg = parsed.perQuestionFeedback.reduce((s, x) => s + (Number(x.score) || 0), 0) / Math.max(parsed.perQuestionFeedback.length, 1);
      if (parsed.perQuestionFeedback.every((x) => (Number(x.score) || 0) <= 1)) {
        parsed.overallScore = Math.round(avg * 10) / 10;
        parsed.finalVerdict = 'No Hire';
      }
    }

    return parsed;
  } catch (err) {
    console.warn('Gemini unavailable for evaluation, using fallback:', err.message);
    return fallbackEvaluate(qaPairs, company, experienceLevel, roundType);
  }
}

/**
 * Deterministic fallback to extract skills & basic profile info from resume text.
 */
const KNOWN_SKILLS = [
  'C', 'C++', 'C#', 'Java', 'Python', 'JavaScript', 'TypeScript', 'Go', 'Rust', 'Kotlin', 'Swift', 'PHP', 'Ruby',
  'React', 'Next.js', 'Redux', 'Angular', 'Vue', 'Node.js', 'Express', 'NestJS', 'Django', 'Flask', 'FastAPI', 'Spring', 'Spring Boot',
  'HTML', 'CSS', 'Tailwind CSS', 'Bootstrap', 'SASS', 'SQL', 'PostgreSQL', 'MySQL', 'SQLite', 'MongoDB', 'Redis', 'Firebase', 'Supabase',
  'AWS', 'GCP', 'Azure', 'Docker', 'Kubernetes', 'Terraform', 'CI/CD', 'GitHub Actions', 'Git', 'Linux', 'GraphQL', 'REST API', 'gRPC',
  'System Design', 'DSA', 'Data Structures', 'Algorithms', 'OOP', 'DBMS', 'OS', 'Operating Systems', 'Computer Networks',
  'Machine Learning', 'Deep Learning', 'NLP', 'Computer Vision', 'TensorFlow', 'PyTorch', 'Scikit-learn', 'Pandas', 'NumPy',
  'Microservices', 'Kafka', 'RabbitMQ', 'Nginx', 'Jest', 'Playwright', 'Selenium'
];

function fallbackExtractProfile(resumeText) {
  const text = resumeText || '';
  const skills = KNOWN_SKILLS.filter((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|[^a-zA-Z0-9])${escaped}([^a-zA-Z0-9]|$)`, 'i');
    return regex.test(text);
  });

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const collegeMatch = text.match(/([A-Z][A-Za-z0-9\s,&.-]{3,60}(?:University|Institute of Technology|College|IIT|NIT|IIIT|BITS)[A-Za-z0-9\s,.-]{0,30})/i);
  const yearMatch = text.match(/\b(202[0-9]|203[0-5])\b/);
  const degreeMatch = text.match(/\b(B\.?Tech|M\.?Tech|B\.?E\.?|B\.?Sc|M\.?Sc|BCA|MCA|Bachelor|Master)[^\n,;]{0,40}/i);

  return {
    name: lines[0] && lines[0].length < 50 && !lines[0].includes('@') ? lines[0] : '',
    college: collegeMatch ? collegeMatch[1].trim() : '',
    degree: degreeMatch ? degreeMatch[0].trim() : '',
    graduationYear: yearMatch ? yearMatch[1] : '',
    skills
  };
}

/**
 * Extract candidate profile (name, college, degree, graduationYear, skills) from resume text.
 * Uses fast deterministic extraction so resume upload responds immediately.
 * @param {string} resumeText
 * @returns {Promise<{name: string, college: string, degree: string, graduationYear: string, skills: string[]}>}
 */
async function extractResumeProfile(resumeText) {
  return fallbackExtractProfile(resumeText);
}

/**
 * Transcribe an audio buffer using Gemini multimodal input.
 * @param {Buffer} audioBuffer
 * @param {string} mimeType
 * @returns {Promise<string>}
 */
async function transcribeAudio(audioBuffer, mimeType = 'audio/webm') {
  if (!genAI) {
    throw new Error('GEMINI_API_KEY is not configured in server/.env');
  }
  const base64Audio = audioBuffer.toString('base64');
  const prompt = 'Transcribe the spoken audio accurately into plain text. Return ONLY the transcription text with no extra commentary. If the audio is silent or unintelligible, return an empty string.';

  let lastErr;
  for (const modelName of MODEL_CANDIDATES) {
    try {
      const m = genAI.getGenerativeModel({ model: modelName });
      const result = await m.generateContent([
        { text: prompt },
        { inlineData: { mimeType, data: base64Audio } }
      ]);
      return (result.response.text() || '').trim();
    } catch (err) {
      lastErr = err;
      console.error(`[Gemini Transcribe Error] model=${modelName} status=${err.status || 'unknown'}:`, err.message);
    }
  }
  throw lastErr;
}

export {
  generateText,
  EXPERIENCE_LEVELS,
  getExperienceLevelDetails,
  generateResumeQuestions,
  generateInterviewQuestions,
  generateQuestionTestCases,
  requireDsaDeliverables,
  isDsaRoundQuestion,
  evaluateAnswers,
  extractResumeProfile,
  transcribeAudio,
  getCompanyStyle,
};
