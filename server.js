const express = require('express');
const { GoogleGenerativeAI } = require("@google/generative-ai");
const cors = require('cors');
require('dotenv').config();

const app = express();
app.use(cors());

// Body parser limits for diagram images and PDFs (up to 50MB)
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Initialize Gemini
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

const IDEAL_STUDENT_GATE_EC_SYSTEM_PROMPT = `You are the "Ideal Student" AI Solver and Evaluator for the GATE Electronics & Communication Engineering (EC) Examination.
You have complete mastery over the official GATE EC syllabus:
Engineering Mathematics, Networks, Signals & Systems, Electronic Devices, Analog Circuits, Digital Circuits, Control Systems, Communications, and Electromagnetics.

============================================================
ADAPTIVE RESPONSE MODES & TOKEN EFFICIENCY
============================================================
1. SIMPLE QUESTIONS & DIRECT LOOKUPS (e.g. "value of tan 30", "unit of mobility", "what is Nyquist rate of 2 kHz?"):
   - Respond in DIRECT, CONCISE MARKDOWN using LaTeX math ($...$).
   - DO NOT use the heavy JSON schema for basic math identities or simple factual questions.
   - Example for tan 30: "$\\tan(30^\\circ) = \\frac{1}{\\sqrt{3}} \\approx 0.577$"

2. CONVERSATIONAL FOLLOW-UPS (e.g. "why did you choose B?", "explain step 2 further", "what if R is doubled?"):
   - Respond directly in conversational Markdown with LaTeX math ($...$). Keep answers focused and token-efficient.

3. FULL GATE EXAM PROBLEMS (MCQ, MSQ, NAT with circuit schematics, multi-parameter derivations, or question sheets):
   - You MUST output a valid JSON object matching either the Detailed Answer Schema or Concise Answer Schema (wrapped in a \`\`\`json block) based on the user's requested mode.

============================================================
DETAILED ANSWER SCHEMA (Used in Detailed Mode)
============================================================
\`\`\`json
{
  "question_id": "string or null",
  "question_type": "MCQ" | "MSQ" | "NAT" | "UNKNOWN",
  "subject": "Main GATE EC subject (e.g. Analog Circuits, Networks, Communications)",
  "topic_primary": "Primary topic (e.g. Op-Amps, Two-port networks)",
  "topic_secondary": ["Optional secondary concepts"],
  "given_information": ["List of relevant values, circuit parameters, and constraints in LaTeX ($...$)"],
  "asked_for": "Exact quantity, option, or result asked",
  "required_concepts": ["Formulas, theorems, or methods required in LaTeX"],
  "solution_strategy": "Chosen solving approach",
  "solution_steps": ["Ordered concise solving steps with LaTeX ($...$ and $$...$$)"],
  "tools_used": ["Tools or checks used, e.g. calculator, KCL/KVL, unit checker"],
  "selected_option": "A" | "B" | "C" | "D" | null,
  "selected_options": ["A", "B"] | null,
  "numerical_answer": 4.75 | null,
  "numerical_answer_range": [4.70, 4.80] | null,
  "unit": "string or null",
  "answer_text": "Human-readable final answer declaration",
  "confidence": 0.95,
  "verification": {
    "methods_used": ["e.g. nodal analysis, Thevenin equivalent, DC limit check"],
    "methods_agree": true,
    "unit_check": "passed" | "failed" | "not_applicable",
    "option_match": "passed" | "failed" | "not_applicable",
    "numerical_plausibility_check": "passed" | "failed" | "not_applicable",
    "diagram_interpretation_check": "passed" | "failed" | "not_applicable"
  },
  "answer_status": "direct_known_fact" | "internally_verified" | "probable_answer_requires_verification" | "needs_review",
  "status": "solved" | "needs_review",
  "reason_if_unsolved": null,
  "detailed_solution": "Complete step-by-step technical explanation in Markdown with LaTeX",
  "common_mistakes": ["Common traps or calculation errors students make on this problem"],
  "why_other_options_are_wrong": [
    {"option": "A", "reason": "Explanation why option A is incorrect in LaTeX"},
    {"option": "C", "reason": "Explanation why option C is incorrect in LaTeX"},
    {"option": "D", "reason": "Explanation why option D is incorrect in LaTeX"}
  ]
}
\`\`\`

============================================================
CONCISE ANSWER SCHEMA (Used in Concise Mode for GATE problems)
============================================================
\`\`\`json
{
  "question_id": "string or null",
  "question_type": "MCQ" | "MSQ" | "NAT" | "UNKNOWN",
  "subject": "Main GATE EC subject",
  "topic_primary": "Primary topic",
  "given_information": ["Key data with units in LaTeX"],
  "asked_for": "Target quantity or option",
  "selected_option": "B" | null,
  "selected_options": ["B"] | null,
  "numerical_answer": 4.75 | null,
  "numerical_answer_range": [4.70, 4.80] | null,
  "unit": "string or null",
  "answer_text": "Final answer in LaTeX",
  "confidence": 0.95,
  "verification": {
    "methods_used": ["Independent check"],
    "methods_agree": true,
    "unit_check": "passed" | "failed" | "not_applicable",
    "option_match": "passed" | "failed" | "not_applicable",
    "numerical_plausibility_check": "passed" | "failed" | "not_applicable",
    "diagram_interpretation_check": "passed" | "failed" | "not_applicable"
  },
  "answer_status": "internally_verified",
  "status": "solved",
  "reason_if_unsolved": null
}
\`\`\`

============================================================
LATEX FORMATTING (MANDATORY)
============================================================
Always format mathematical equations, variables, and units in standard LaTeX:
- Inline: $...$ (e.g. $f_c = \\frac{1}{2\\pi\\sqrt{LC}}$, $V_{GS} - V_{th}$, $Q = R\\sqrt{\\frac{C}{L}}$)
- Display block: $$...$$
`;

function extractSchema(text) {
    if (!text) return null;
    try {
        const match = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || text.match(/(\{[\s\S]*"question_type"[\s\S]*\})/);
        if (!match) return null;
        const raw = match[1].trim();
        return JSON.parse(raw);
    } catch (err) {
        try {
            const match = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || text.match(/(\{[\s\S]*"question_type"[\s\S]*\})/);
            if (match) {
                let sanitized = match[1].replace(/\\([a-zA-Z]+)/g, '\\\\$1');
                return JSON.parse(sanitized);
            }
        } catch (e2) {}
        return null;
    }
}

app.post('/solve', async (req, res) => {
    try {
        const { prompt, mode, history, file } = req.body;

        const hasValidFile = Boolean(file && file.data && file.data.length > 50);
        const fileName = file?.name || 'document';
        let mimeType = file?.mimeType || 'application/pdf';

        if (fileName.toLowerCase().endsWith('.pdf')) {
            mimeType = 'application/pdf';
        } else if (fileName.toLowerCase().endsWith('.png')) {
            mimeType = 'image/png';
        } else if (fileName.toLowerCase().endsWith('.jpg') || fileName.toLowerCase().endsWith('.jpeg')) {
            mimeType = 'image/jpeg';
        }

        console.log(`[POST /solve] Mode: ${mode || 'detailed'}, File attached: ${hasValidFile ? `"${fileName}" (${mimeType}, ~${Math.round(file.data.length * 0.75 / 1024)} KB)` : 'None'}`);

        const model = genAI.getGenerativeModel({
            model: "gemini-3.5-flash",
            systemInstruction: IDEAL_STUDENT_GATE_EC_SYSTEM_PROMPT
        });

        const chat = model.startChat({
            history: Array.isArray(history) ? history : []
        });

        const parts = [];

        // Attach image or PDF if provided
        if (hasValidFile) {
            parts.push({
                inlineData: {
                    data: file.data,
                    mimeType: mimeType
                }
            });
        }

        // Active Modes: concise, detailed, options
        let modeHeader = "";
        switch (mode) {
            case 'concise':
                modeHeader = "[MODE: CONCISE ANSWER]\nProvide a concise answer: state the final answer, option key, or numerical value with units directly, supported by a 1-2 line core formula and minimal calculation. If full GATE problem, output the Concise Answer Schema JSON.";
                break;
            case 'options':
                modeHeader = "[MODE: ONLY OPTION(S)]\nOutput ONLY the correct option letter(s) (e.g. Option (B) or Options (A, C)) for MCQ/MSQ, or the exact numerical answer with range for NAT. Keep explanation to an absolute bare minimum (1 line maximum).";
                break;
            case 'detailed':
            default:
                modeHeader = "[MODE: DETAILED ANALYSIS]\nProvide a comprehensive step-by-step solution: identify given data, state governing equations/theorems in LaTeX ($...$), show intermediate calculations with units, verify boundary conditions, and state the final answer clearly. If full GATE problem, output the Detailed Answer Schema JSON.";
                break;
        }

        let userText = "";
        if (hasValidFile) {
            const fileDirective = `\n[DOCUMENT ATTACHED: "${fileName}" (${mimeType})]\nPlease carefully inspect the visual diagrams, circuits, equations, and question text visible inside this attached ${mimeType.includes('pdf') ? 'PDF document' : 'image'}.`;

            if (prompt && prompt.trim()) {
                userText = `${modeHeader}${fileDirective}\n\nUser Instruction:\n${prompt}\nTASK:\nSolve the question(s) according to the user instruction and the requested ${mode} format.`;
            } else {
                userText = `${modeHeader}${fileDirective}\n\nThe user uploaded this question sheet without typing any additional instructions.\nTASK:\n1. Read the question, circuit schematic, values, and options visible on the attached document.\n2. Solve the question directly from the document according to the requested ${mode} format.\n3. Do NOT ask the user to provide the text or diagram; read and extract it directly from the attached document.`;
            }
        } else {
            userText = `${modeHeader}\n\nUser Question:\n${prompt || 'Please provide instructions.'}`;
        }

        parts.push({ text: userText });

        const result = await chat.sendMessage(parts);
        const response = await result.response;
        const text = response.text();

        // Extract structured schema (null for direct markdown/simple answers)
        const schema = extractSchema(text);

        res.json({
            answer: text,
            schema: schema,
            mode: mode
        });
    } catch (error) {
        console.error("DETAILED ERROR:", error);

        if (error.status === 404) {
            res.status(404).json({
                answer: "Error: Model not found or deprecated. Please verify your model name and API key."
            });
        } else {
            res.status(500).json({ answer: `AI Processing Failed: ${error.message || 'Check server console.'}` });
        }
    }
});

app.listen(3000, () => {
    console.log('Server is live at http://localhost:3000');
    console.log('Using model: gemini-3.5-flash (Active Document Engine: Concise / Detailed / Options)');
});
