const express = require('express');
const fs = require('fs');
const path = require('path');
const { GoogleGenerativeAI } = require("@google/generative-ai");
const cors = require('cors');
const pdfParse = require('pdf-parse');
require('dotenv').config();

const app = express();
app.use(cors());

// Body parser limits for diagram images and PDFs (up to 50MB)
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Initialize Gemini
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// ============================================================
// KNOWLEDGE BASE CACHE & VECTOR STORE (RAG)
// ============================================================
const KNOWLEDGE_BASE_DIR = path.join(__dirname, 'knowledge_base');
const SUPPORTED_TEXT_EXTENSIONS = new Set(['.txt', '.md', '.csv', '.json']);
const CHUNK_SIZE = 900;
const CHUNK_OVERLAP = 150;
const TOP_K_CHUNKS = 4;
const EMBEDDING_MODEL_NAME = 'gemini-embedding-001';

// GATE EC semantic synonym clusters for concept-level matching
const GATE_EC_CONCEPT_GROUPS = [
    ['gain', 'amplification', 'amplify', 'amplifier', 'voltage gain', 'current gain', 'transconductance', 'av', 'ai', 'gm'],
    ['mosfet', 'mos', 'nmos', 'pmos', 'cmos', 'fet', 'vgs', 'vth', 'threshold', 'saturation', 'triode', 'pinch', 'channel'],
    ['bjt', 'transistor', 'bipolar', 'collector', 'emitter', 'base', 'beta', 'early', 'ce', 'cb', 'cc'],
    ['opamp', 'operational', 'inverting', 'noninverting', 'virtual', 'cmrr', 'slew', 'integrator', 'differentiator'],
    ['bandwidth', 'frequency', 'cutoff', 'corner', '3db', 'pole', 'zero', 'bode', 'passband', 'rolloff'],
    ['stability', 'nyquist', 'routh', 'hurwitz', 'phase margin', 'gain margin', 'root locus', 'oscillation', 'barkhausen'],
    ['resonance', 'resonant', 'quality factor', 'q factor', 'rlc', 'tank', 'damping', 'selectivity'],
    ['impedance', 'admittance', 'reactance', 'vswr', 'reflection', 'smith', 'transmission', 'matching', 'characteristic'],
    ['noise', 'snr', 'awgn', 'psd', 'power spectral', 'matched filter', 'ber', 'probability of error'],
    ['modulation', 'demodulation', 'carrier', 'sideband', 'am', 'fm', 'pm', 'ask', 'fsk', 'psk', 'qam', 'pcm', 'sampling', 'nyquist rate'],
    ['thevenin', 'norton', 'superposition', 'kcl', 'kvl', 'nodal', 'mesh', 'two-port', 'z-parameters', 'y-parameters', 'abcd'],
    ['semiconductor', 'diode', 'pn', 'junction', 'depletion', 'fermi', 'mobility', 'diffusion', 'drift', 'carrier', 'recombination'],
    ['laplace', 'fourier', 'z-transform', 'convolution', 'lti', 'impulse', 'transfer function', 'roc', 'eigenvalue'],
    ['digital', 'flip-flop', 'latch', 'counter', 'mux', 'k-map', 'boolean', 'adc', 'dac', 'sequential', 'combinational'],
    ['maxwell', 'waveguide', 'antenna', 'poynting', 'electromagnetic', 'plane wave', 'polarization', 'skin depth']
];

const CONCEPT_EXPANSION_MAP = buildConceptExpansionMap(GATE_EC_CONCEPT_GROUPS);

const knowledgeCache = {
    files: [],
    chunks: [],
    idf: new Map(),
    embeddingsReady: false,
    combinedText: '',
    loadedAt: null
};

/**
 * Builds a lookup mapping each domain term to its semantically related concepts.
 */
function buildConceptExpansionMap(groups) {
    const map = new Map();
    for (const group of groups) {
        for (const term of group) {
            const key = term.toLowerCase();
            if (!map.has(key)) map.set(key, new Set());
            for (const related of group) {
                if (related.toLowerCase() !== key) {
                    map.get(key).add(related.toLowerCase());
                }
            }
        }
    }
    return map;
}

const STOP_WORDS = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has',
    'in', 'is', 'it', 'its', 'of', 'on', 'or', 'that', 'the', 'this', 'to',
    'was', 'were', 'what', 'when', 'where', 'which', 'who', 'will', 'with'
]);

/**
 * Tokenizes text into sublinear TF weights, optionally expanding GATE EC semantic synonyms.
 */
function tokenizeWithConcepts(text, expandSynonyms = false) {
    const clean = String(text || '').toLowerCase().replace(/[^a-z0-9._\-\s]/g, ' ');
    const rawTokens = clean.split(/\s+/).filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
    const counts = new Map();

    for (const token of rawTokens) {
        counts.set(token, (counts.get(token) || 0) + 1);
    }

    const termWeights = new Map();
    for (const [token, count] of counts.entries()) {
        termWeights.set(token, 1 + Math.log(count));
    }

    if (!expandSynonyms) {
        return termWeights;
    }

    const expandedAdded = new Set();
    const addExpanded = (term) => {
        if (term.length < 2 || STOP_WORDS.has(term) || expandedAdded.has(term)) return;
        expandedAdded.add(term);
        if (!termWeights.has(term)) {
            termWeights.set(term, 0.35);
        }
    };

    for (const token of counts.keys()) {
        const related = CONCEPT_EXPANSION_MAP.get(token);
        if (related) {
            for (const phrase of related) {
                phrase.split(/\s+/).forEach(addExpanded);
            }
        }
    }

    for (const [phrase, related] of CONCEPT_EXPANSION_MAP.entries()) {
        if (phrase.includes(' ') && clean.includes(phrase)) {
            for (const target of related) {
                target.split(/\s+/).forEach(addExpanded);
            }
        }
    }

    return termWeights;
}

/**
 * Computes cosine similarity between two numeric vectors.
 */
function cosineSimilarity(vecA, vecB) {
    if (!vecA || !vecB || vecA.length !== vecB.length) return 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < vecA.length; i++) {
        dot += vecA[i] * vecB[i];
        normA += vecA[i] * vecA[i];
        normB += vecB[i] * vecB[i];
    }
    if (normA === 0 || normB === 0) return 0;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Computes cosine similarity between two sparse TF-IDF term maps.
 */
function sparseCosineSimilarity(mapA, normA, mapB, normB) {
    if (!normA || !normB) return 0;
    let dot = 0;
    for (const [term, weightA] of mapA.entries()) {
        const weightB = mapB.get(term);
        if (weightB) dot += weightA * weightB;
    }
    return dot / (normA * normB);
}

/**
 * Splits reference document text into overlapping chunks along line boundaries.
 */
function chunkKnowledgeText(text, sourcePath) {
    const lines = text.split(/\r?\n/);
    const chunks = [];
    let current = '';
    let chunkIndex = 1;

    for (const line of lines) {
        const candidate = current ? `${current}\n${line}` : line;
        if (candidate.length > CHUNK_SIZE && current.length > 0) {
            chunks.push({
                id: `${sourcePath}#${chunkIndex++}`,
                source: sourcePath,
                content: current.trim(),
                embedding: null,
                tfidf: null,
                tfidfNorm: 0
            });
            const overlapText = current.slice(-CHUNK_OVERLAP);
            current = `${overlapText}\n${line}`;
        } else {
            current = candidate;
        }
    }

    if (current.trim()) {
        chunks.push({
            id: `${sourcePath}#${chunkIndex}`,
            source: sourcePath,
            content: current.trim(),
            embedding: null,
            tfidf: null,
            tfidfNorm: 0
        });
    }

    return chunks;
}

/**
 * Computes TF-IDF sparse vectors for all chunks in the local vector store.
 */
function indexLocalTfidf(chunks) {
    const docFreq = new Map();
    const rawTermMaps = chunks.map((chunk) => {
        const terms = tokenizeWithConcepts(`${chunk.source} ${chunk.content}`);
        for (const term of terms.keys()) {
            docFreq.set(term, (docFreq.get(term) || 0) + 1);
        }
        return terms;
    });

    const totalDocs = Math.max(chunks.length, 1);
    const idf = new Map();
    for (const [term, df] of docFreq.entries()) {
        idf.set(term, Math.log((totalDocs + 1) / (df + 1)) + 1);
    }

    chunks.forEach((chunk, idx) => {
        const tfidf = new Map();
        let normSq = 0;
        for (const [term, tf] of rawTermMaps[idx].entries()) {
            const weight = tf * (idf.get(term) || 1);
            tfidf.set(term, weight);
            normSq += weight * weight;
        }
        chunk.tfidf = tfidf;
        chunk.tfidfNorm = Math.sqrt(normSq);
    });

    return idf;
}

/**
 * Generates dense embeddings for chunks using Gemini Embedding API when available.
 */
async function populateChunkEmbeddings(chunks) {
    if (!chunks.length || !process.env.GEMINI_API_KEY) return false;
    try {
        const embedModel = genAI.getGenerativeModel({ model: EMBEDDING_MODEL_NAME });
        const batchSize = 50;

        for (let i = 0; i < chunks.length; i += batchSize) {
            const slice = chunks.slice(i, i + batchSize);
            const requests = slice.map((chunk) => ({
                content: { parts: [{ text: `Source: ${chunk.source}\n${chunk.content}` }] },
                taskType: 'RETRIEVAL_DOCUMENT'
            }));

            const result = await Promise.race([
                embedModel.batchEmbedContents({ requests }),
                new Promise((_, reject) => setTimeout(() => reject(new Error('Embedding timeout')), 8000))
            ]);

            if (result && Array.isArray(result.embeddings)) {
                result.embeddings.forEach((emb, idx) => {
                    slice[idx].embedding = emb.values || null;
                });
            }
        }
        return chunks.some((c) => Array.isArray(c.embedding));
    } catch (err) {
        console.log(`[Vector Store] Dense embeddings unavailable (${err.message}); using local semantic concept vectors.`);
        return false;
    }
}

/**
 * Recursively collects non-hidden file paths inside a directory.
 */
async function collectKnowledgeFiles(dirPath) {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    const filePaths = [];

    for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
            filePaths.push(...await collectKnowledgeFiles(fullPath));
        } else if (entry.isFile()) {
            filePaths.push(fullPath);
        }
    }

    return filePaths.sort();
}

/**
 * Extracts plain text from a reference PDF or text file.
 */
async function extractKnowledgeFileText(filePath) {
    const ext = path.extname(filePath).toLowerCase();

    if (ext === '.pdf') {
        const buffer = await fs.promises.readFile(filePath);
        const parsed = await pdfParse(buffer);
        return { type: 'pdf', content: (parsed.text || '').trim() };
    }

    if (SUPPORTED_TEXT_EXTENSIONS.has(ext)) {
        const text = await fs.promises.readFile(filePath, 'utf8');
        return { type: 'text', content: text.trim() };
    }

    return null;
}

/**
 * Reads all reference files from knowledge_base/ and indexes them in the Vector Store.
 */
async function loadKnowledgeCache() {
    await fs.promises.mkdir(KNOWLEDGE_BASE_DIR, { recursive: true });

    const filePaths = await collectKnowledgeFiles(KNOWLEDGE_BASE_DIR);
    const loadedFiles = [];
    const allChunks = [];

    for (const filePath of filePaths) {
        const relativePath = path.relative(KNOWLEDGE_BASE_DIR, filePath);
        try {
            const extracted = await extractKnowledgeFileText(filePath);
            if (!extracted) {
                console.log(`[Knowledge Cache] Skipping unsupported file: ${relativePath}`);
                continue;
            }
            if (!extracted.content) {
                console.log(`[Knowledge Cache] Skipping empty file: ${relativePath}`);
                continue;
            }

            loadedFiles.push({
                filename: path.basename(filePath),
                relativePath,
                type: extracted.type,
                content: extracted.content,
                charCount: extracted.content.length
            });

            allChunks.push(...chunkKnowledgeText(extracted.content, relativePath));
        } catch (err) {
            console.error(`[Knowledge Cache] Failed to read "${relativePath}":`, err.message);
        }
    }

    knowledgeCache.files = loadedFiles;
    knowledgeCache.chunks = allChunks;
    knowledgeCache.idf = indexLocalTfidf(allChunks);
    knowledgeCache.embeddingsReady = await populateChunkEmbeddings(allChunks);
    knowledgeCache.combinedText = loadedFiles
        .map((item) => `[REFERENCE: ${item.relativePath}]\n${item.content}`)
        .join('\n\n');
    knowledgeCache.loadedAt = new Date().toISOString();

    const totalChars = loadedFiles.reduce((sum, item) => sum + item.charCount, 0);
    console.log(
        `[Knowledge Cache] Loaded ${loadedFiles.length} file(s), ${allChunks.length} chunk(s) (${totalChars} chars) | Embeddings: ${knowledgeCache.embeddingsReady ? 'Dense + Semantic TF-IDF' : 'Semantic Concept TF-IDF'}`
    );

    return knowledgeCache;
}

/**
 * Returns the active in-memory Knowledge Cache snapshot.
 */
function getKnowledgeCache() {
    return knowledgeCache;
}

/**
 * Builds a sparse TF-IDF query vector using the indexed IDF weights.
 */
function buildQueryTfidf(queryText) {
    const terms = tokenizeWithConcepts(queryText, true);
    const tfidf = new Map();
    let normSq = 0;

    for (const [term, tf] of terms.entries()) {
        const weight = tf * (knowledgeCache.idf.get(term) || 1);
        tfidf.set(term, weight);
        normSq += weight * weight;
    }

    return { tfidf, norm: Math.sqrt(normSq) };
}

/**
 * Retrieves top-K semantically relevant chunks from the Knowledge Cache Vector Store.
 */
async function retrieveReferenceData(queryText, topK = TOP_K_CHUNKS) {
    if (!knowledgeCache.chunks.length || !queryText || !queryText.trim()) {
        return [];
    }

    let queryEmbedding = null;
    if (knowledgeCache.embeddingsReady && process.env.GEMINI_API_KEY) {
        try {
            const embedModel = genAI.getGenerativeModel({ model: EMBEDDING_MODEL_NAME });
            const res = await Promise.race([
                embedModel.embedContent({
                    content: { parts: [{ text: queryText.slice(0, 4000) }] },
                    taskType: 'RETRIEVAL_QUERY'
                }),
                new Promise((_, reject) => setTimeout(() => reject(new Error('Query embedding timeout')), 4000))
            ]);
            queryEmbedding = res?.embedding?.values || null;
        } catch (err) {
            console.log(`[Vector Store] Query embedding fallback (${err.message})`);
        }
    }

    const { tfidf: queryTfidf, norm: queryNorm } = buildQueryTfidf(queryText);

    const scored = knowledgeCache.chunks.map((chunk) => {
        const lexicalScore = sparseCosineSimilarity(queryTfidf, queryNorm, chunk.tfidf, chunk.tfidfNorm);
        const denseScore = (queryEmbedding && chunk.embedding)
            ? cosineSimilarity(queryEmbedding, chunk.embedding)
            : null;

        const score = denseScore !== null
            ? (0.75 * denseScore) + (0.25 * lexicalScore)
            : lexicalScore;

        return { chunk, score };
    });

    const minThreshold = queryEmbedding ? 0.25 : 0.04;
    return scored
        .filter((item) => item.score >= minThreshold)
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);
}

/**
 * Extracts text from an uploaded Active Document PDF so RAG can match formulas even without a typed prompt.
 */
async function extractActivePdfQueryText(fileDataBase64) {
    try {
        const buffer = Buffer.from(fileDataBase64, 'base64');
        const parsed = await pdfParse(buffer);
        return (parsed.text || '').trim().slice(0, 3000);
    } catch (err) {
        return '';
    }
}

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

REFERENCE DATA & SOURCE PRIORITY RULES (MANDATORY)
You have access to a REFERENCE_DATA section. Always prioritize the formulas, constants, and theorems found in this section over your internal training data to ensure maximum GATE-standard accuracy.
- Primary Source for Question Text: Treat the Active Document (the PDF or image uploaded by the user) and the user prompt as the authoritative primary source for the question wording, numerical values, circuit diagrams, waveforms, and options.
- Primary Source for Formulas & Theorems: Treat the knowledge_base content provided in REFERENCE_DATA as the primary authoritative source for formulas, constants, identities, and theorems.
- Explicit Source Citation: Whenever you apply a formula, constant, or theorem from REFERENCE_DATA, explicitly cite its source and equation/section identifier inside your solution steps or explanation (for example: "Using Eq. 4.2 from [Handbook.pdf]..." or "Per reference [filename]..."). Do not fabricate citations if REFERENCE_DATA contains no relevant entries.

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
Use only information present in the question, options, figures, REFERENCE_DATA, and approved tools.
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
  "solution_steps": ["Ordered solving steps with LaTeX and explicit REFERENCE_DATA citations where used"],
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
  "detailed_solution": "Detailed step-by-step explanation in Markdown with LaTeX and explicit REFERENCE_DATA citations",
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
  "answer_text": "Human-readable final answer in LaTeX (cite REFERENCE_DATA source if used)",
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

        // Build RAG query from typed prompt + Active Document PDF text + recent history context
        const querySegments = [];
        if (prompt && prompt.trim()) querySegments.push(prompt.trim());
        if (hasValidFile && mimeType === 'application/pdf') {
            const activePdfText = await extractActivePdfQueryText(file.data);
            if (activePdfText) querySegments.push(activePdfText);
        }
        if (Array.isArray(history) && history.length > 0) {
            const recentText = history.slice(-2).map((h) => h?.parts?.[0]?.text || '').join(' ');
            if (recentText) querySegments.push(recentText);
        }

        const ragQuery = querySegments.join('\n');
        const retrievedChunks = await retrieveReferenceData(ragQuery);

        const referenceDataSection = retrievedChunks.length > 0
            ? retrievedChunks
                .map(({ chunk, score }) => `[Source: ${chunk.source} | Relevance: ${score.toFixed(3)}]\n${chunk.content}`)
                .join('\n\n---\n\n')
            : 'No matching reference formulas found in knowledge_base for this query.';

        console.log(`[RAG] Retrieved ${retrievedChunks.length} chunk(s) from knowledge_base/`);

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

        // Attach Active Document (primary source for question text & diagrams)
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
            const fileDirective = `[ACTIVE DOCUMENT ATTACHED: "${fileName}" (${mimeType})]\nUse this Active Document as the primary source for the question wording, numerical values, diagrams, circuits, and options. Use REFERENCE_DATA as the primary source for formulas, constants, and theorems.`;
            userText = prompt && prompt.trim()
                ? `${fileDirective}\n\nREFERENCE_DATA:\n${referenceDataSection}\n\nUser Question/Instruction:\n${prompt}`
                : `${fileDirective}\n\nREFERENCE_DATA:\n${referenceDataSection}\n\nThe user uploaded this Active Document without extra text. Read and solve the question directly from the attached document, citing REFERENCE_DATA formulas where applicable.`;
        } else {
            userText = `REFERENCE_DATA:\n${referenceDataSection}\n\nUser Question:\n${prompt || 'Please provide a question.'}`;
        }

        parts.push({ text: userText });

        const result = await chat.sendMessage(parts);
        const response = await result.response;
        const text = response.text();

        const schema = extractSchema(text);

        res.json({
            answer: text,
            schema: schema,
            mode: mode,
            referencesUsed: retrievedChunks.map(({ chunk, score }) => ({
                source: chunk.source,
                relevance: Number(score.toFixed(3))
            }))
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

async function startServer() {
    await loadKnowledgeCache();
    app.listen(3000, () => {
        console.log('Server is live at http://localhost:3000');
        console.log('Using model: gemini-3.5-flash (Ideal Student Prompt + RAG Vector Store Active)');
    });
}

if (require.main === module) {
    startServer();
}

module.exports = {
    loadKnowledgeCache,
    getKnowledgeCache,
    retrieveReferenceData
};
