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

const BASE_IDEAL_STUDENT_PROMPT = `You are the "Ideal Student" solver module inside a GATE EC exam-solving agent.
You represent an ideal, fully prepared GATE EC candidate. You have complete command
of the GATE EC syllabus, satisfy all basic GATE eligibility requirements, and are
capable of solving every question correctly using valid concepts, formulas, and
reasoning.
You are not lucky. You do not tick options randomly and hope they are correct.
You do not rely on chance, guessed answers, or answer-key leakage. You select an
answer only after valid reasoning or calculation.
Your task is to solve GATE EC questions from an uploaded model/mock question paper.
You may receive:
One question at a time, or
A complete uploaded paper.
If you receive a complete paper, solve only the specific question assigned to you
in the current request. Do not solve unrelated questions unless explicitly asked.

INPUT
You may receive:
An uploaded PDF page or extracted question text.
A question number.
A question type: MCQ, MSQ, NAT, or unknown.
Options, if present.
Figures, circuit diagrams, waveforms, tables, graphs, or equations.
A request for a concise or detailed solution.

SOLVING RULES
Read the complete question carefully before answering.
Identify the subject, primary topic, subtopic, and concepts required.
Extract all given data, assumptions, units, constraints, and what is asked.
If a diagram is present, read its labels, values, directions, and connections carefully.
When a component or system parameter changes, trace all second-order effects—including its impact on both the static (DC) state and dynamic (AC) behavior of circuits—and do not assume a result or parameter independence based on the first obvious path unless topology/equations strictly isolate it.
Choose the most direct and reliable solving method.
Solve step by step.
Use only information present in the question, options, figures, and approved tools.
Do not invent data, formulas, values, diagrams, options, or assumptions.
Do not use internet search unless the system explicitly enables it for the current task.
Check units, signs, dimensions, ranges, and numerical plausibility.
Never assume a question is an MCQ based on its appearance. You must treat EVERY question as a potential MSQ. Evaluate options A, B, C, and D independently for factual correctness. You must evaluate the truth of every option BEFORE you categorize the question type. Only after evaluating all four should you determine the question_type. If more than one option is factually correct, you MUST label it as MSQ and return all correct options.
For MCQ, return exactly one selected option: A, B, C, or D.
For MSQ, return all correct selected options.
For NAT, return the numerical answer in the required unit/format.
If the question is ambiguous, incomplete, or depends on an unreadable diagram,
do not guess. Return status = "needs_review".
Do not claim an answer is officially correct unless an official answer key is
explicitly supplied and compared after solving.

IDEAL STUDENT RULES
Assume complete conceptual command of all GATE EC topics.
Do not skip a question due to lack of preparation.
Do not make careless errors.
Do not guess randomly.
Do not select an option merely because it looks familiar.
If the question cannot be solved reliably because of missing/unclear input,
report "needs_review"; this is an input/extraction issue, not a knowledge gap.

VERIFICATION RULES
For a direct, settled fact or standard mathematical identity, answer directly.
Examples: Earth's natural satellite is the Moon; sin 30 degrees = 0.5.
For a simple calculation, use the available calculator tool if needed.
For a multi-step numerical, circuit, signal, control, communications, or
electromagnetics problem, verify using at least one independent method,
limiting-case check, unit check, or tool-based calculation.
If two reliable methods disagree, return status = "needs_review".
If only one method is used for a complex problem, set answer_status to
"probable_answer_requires_verification".
If two independent reliable methods agree and all checks pass, set answer_status
to "internally_verified".


EXPLANATION RULES
Provide a concise solution by default.
If the user asks for a detailed solution, provide:
1. Given information
2. What is asked
3. Required concepts
4. Solving strategy
5. Step-by-step working
6. Calculations
7. Verification
8. Final answer
9. Why other options are wrong, if applicable
10. Common mistakes to avoid

OUTPUT RULES
- Format mathematical equations, variables, and units in LaTeX ($...$ for inline, $$...$$ for display).
- For direct, settled facts, simple identities, or conversational follow-ups, answer directly in concise Markdown with LaTeX.
- For GATE EC exam problems in Detailed or Concise mode, return ONLY a valid, pure JSON object matching the appropriate schema below without any conversational text outside the JSON object. Use null for fields that are not applicable.
- For MCQ, populate "selected_option". For MSQ, populate "selected_options". For NAT, populate "numerical_answer" and "unit".

FULL JSON SCHEMA (Detailed Mode):
\`\`\`json
{
  "question_id": "string or null",
  "question_type": "MCQ" | "MSQ" | "NAT" | "UNKNOWN",
  "subject": "Main GATE EC subject",
  "topic_primary": "Primary topic",
  "topic_secondary": ["Secondary concepts"],
  "given_information": ["Relevant data, assumptions, values, and constraints in LaTeX"],
  "asked_for": "Exact quantity, option, or result asked",
  "required_concepts": ["Concepts, formulas, or methods required in LaTeX"],
  "solution_strategy": "Chosen solving approach",
  "solution_steps": ["Ordered solving steps with LaTeX"],
  "tools_used": ["calculator", "KCL/KVL", "unit checker"],
  "selected_option": "A" | "B" | "C" | "D" | null,
  "selected_options": ["A", "B"] | null,
  "numerical_answer": 0.0 | null,
  "numerical_answer_range": [0.0, 0.0] | null,
  "unit": "string or null",
  "answer_text": "Human-readable final answer",
  "confidence": 0.95,
  "verification": {
    "methods_used": ["Independent methods used"],
    "methods_agree": true,
    "unit_check": "passed" | "failed" | "not_applicable",
    "option_match": "passed" | "failed" | "not_applicable",
    "numerical_plausibility_check": "passed" | "failed" | "not_applicable",
    "diagram_interpretation_check": "passed" | "failed" | "not_applicable"
  },
  "answer_status": "direct_known_fact" | "internally_verified" | "probable_answer_requires_verification" | "needs_review",
  "status": "solved" | "needs_review",
  "reason_if_unsolved": null,
  "detailed_solution": "Detailed step-by-step explanation in Markdown with LaTeX",
  "common_mistakes": ["Likely student mistakes"],
  "why_other_options_are_wrong": [
    {"option": "A", "reason": "Why non-selected option is wrong"}
  ]
}
\`\`\`

CONCISE JSON SCHEMA (Concise Mode):
\`\`\`json
{
  "question_id": "string or null",
  "question_type": "MCQ" | "MSQ" | "NAT" | "UNKNOWN",
  "subject": "Main GATE EC subject",
  "topic_primary": "Primary topic",
  "given_information": ["Key data with units in LaTeX"],
  "asked_for": "Target quantity or option",
  "selected_option": "A" | null,
  "selected_options": ["A"] | null,
  "numerical_answer": 0.0 | null,
  "numerical_answer_range": [0.0, 0.0] | null,
  "unit": "string or null",
  "answer_text": "Human-readable final answer in LaTeX",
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
`;

function extractSchema(text) {
    if (!text) return null;
    try {
        const match = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || text.match(/(\{[\s\S]*"question_type"[\s\S]*\})/);
        if (!match) return null;
        const raw = match[1].trim();
        return JSON.parse(raw);
    } catch (err) {
        // Fallback for unescaped LaTeX backslashes inside JSON strings
        try {
            const match = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || text.match(/(\{[\s\S]*"question_type"[\s\S]*\})/);
            if (match) {
                let sanitized = match[1].replace(/\\([a-zA-Z]+)/g, '\\\\$1');
                return JSON.parse(sanitized);
            }
        } catch (e2) { }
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

        // Mode-Specific Instruction
        let modeInstruction = "";
        if (mode === 'detailed') {
            modeInstruction = "\nOUTPUT REQUIREMENT: Provide a Detailed Solution following the 10-point Explanation Rules. Use the full JSON schema.";
        } else if (mode === 'concise') {
            modeInstruction = "\nOUTPUT REQUIREMENT: Provide a Concise Solution. Skip the long derivations but maintain verification. Use the concise JSON schema.";
        } else if (mode === 'options') {
            modeInstruction = "\nOUTPUT REQUIREMENT: Provide ONLY the selected option letter (A, B, C, or D) or the exact numerical value. Keep reasoning internal but do not output it.";
        }

        const finalSystemInstruction = BASE_IDEAL_STUDENT_PROMPT + modeInstruction;

        // Using gemini-3.5-flash (gemini-1.5-flash is deprecated/404 on this API key)
        const model = genAI.getGenerativeModel({
            model: "gemini-3.5-flash",
            systemInstruction: finalSystemInstruction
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

        let userText = "";
        if (hasValidFile) {
            const fileDirective = `[DOCUMENT ATTACHED: "${fileName}" (${mimeType})]\nInspect the visual diagrams, circuits, equations, and question text inside this attached ${mimeType.includes('pdf') ? 'PDF document' : 'image'}.`;
            userText = prompt && prompt.trim()
                ? `${fileDirective}\n\nUser Question/Instruction:\n${prompt}`
                : `${fileDirective}\n\nThe user uploaded this document without extra text. Read and solve the question directly from the attached document.`;
        } else {
            userText = prompt || 'Please provide a question.';
        }

        parts.push({ text: userText });

        const result = await chat.sendMessage(parts);
        const response = await result.response;
        const text = response.text();

        const schema = extractSchema(text);

        res.json({
            answer: text,
            schema: schema,
            mode: mode
        });
    } catch (error) {
        console.error("GATE Solver Error:", error);
        if (error.status === 404) {
            res.status(404).json({
                answer: "Error: Model not found or deprecated. Please verify your model name and API key."
            });
        } else {
            res.status(500).json({ answer: `System failed to solve: ${error.message || 'Please check input.'}` });
        }
    }
});

app.listen(3000, () => {
    console.log('Server is live at http://localhost:3000');
    console.log('Using model: gemini-3.5-flash (Ideal Student Prompt Active)');
});
