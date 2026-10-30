Model: gemini-3-flash-preview
Partner AI: Perplexity Best model, for consulting about my project
Token Limit: 1048576
System Instructions (Ideal student prompt) provided + Structured outputs + Grounding with Google Search active
1. Till now each pdf page (1Q per page) took 561 tokens
23Oct26
2. MCQ normal -> MCQ math exp based -> MCQ circuit diagram based
3. In structured o/p, marked several descriptive properties as optional, still AI included them in the answer.
4. Adjustable/controllable output response as per option-buttons in the frontend, which will drive gemini to provide user-custom output
24Oct2026
5. Minimised schema applied after 13 MCQ questions (covering normal, math exp based and circuit diagram based) + Grounding with Google Search active
84912 -> uploaded pdf: 561 -> 85473 -> now answer this question: 85478 -> answer a/c to minimised schema: 7080 -> 92558 (MCQ53)
6. Minimised schema: MSQ normal -> Level 2 -> Level 3 (25,26,27,28,29,54,55,56,57,58)
7. Minimised schema: NAT normal -> Level 2 -> Level 3
8. Concise schema: MSQ normal -> Level 2 -> Level 3 (25,26,27,28,29,54,55,56,57,58)
9. Concise schema: NAT normal -> Level 2 -> Level 3
10.Detailed schema: MSQ normal -> Level 2 -> Level 3 (25,26,27,28,29,54,55,56,57,58)
11.Detailed schema: NAT normal -> Level 2 -> Level 3
92558 -> uploaded pdf: 561 -> 93119 -> now answer this question: 93124 -> answer a/c to minimised schema: 2277 => 95401 (MSQ25 treated GATE-labelled-MSQ as MCQ, although correct)
95401-> now answer this question: 95406 -> uploaded pdf: 561 -> 95967 -> answer a/c to minimised schema: 1189 => 97156 (MSQ26  WOW!!)
97156 -> now answer this question: 97161 -> uploaded pdf: 561 -> 97722  -> answer a/c to minimised schema: 1278 => 99000 (MSQ27 treated GATE-labelled-MSQ as MCQ, although correct)
99000 -> now answer this question: 99005 -> uploaded pdf: 561 -> 99566  -> answer a/c to minimised schema: 8819 => 108385 (MSQ28, correct but couldn’t output the answer text correctly in this run, haven’t attempted another run with different prompt)
108385 -> now answer this question: 108390 -> uploaded pdf: 561 -> 108951 -> answer a/c to minimised schema: 3723 => 112674 (MSQ29, correct, graph interpreted correctly, answer text outputted perfectly)
25Oct2026
112674 -> 113665 (Don’t know how it happened when I opened the PC today morning after waking it from sleep with all tabs open)
113665 -> now answer this question: 113670 -> uploaded pdf: 561 -> 114231 -> answer a/c to minimised schema: 5339 => 119570 (MSQ54, 33.33% partially correct, selected D against the correct set of A,B,D in 2026 EC_Keys.pdf) -> Solved the question in another Google AI Studio chat, to find out that A,B,D are correct as in 2026 EC_Keys.pdf -> switched to detailed schema -> now reanswer Q.54 (token count loading) -> got desired answer (token count loading) -> switched to minimised schema: (token count loading) -> now got desired answer in minimised schema as well. Direction: re-asking chatbot to answer can result in the correct answer. Hence, correct answer in desired minimised schema came in 3rd run.
token count still loading -> unable to calculate usage per response. (MSQ55 treated GATE-labelled-MSQ as MCQ, although correct)
Observation till now: good text, diagram, labelling recognition from PDF
(MSQ56 correct)
1st run in desired minimised schema: 66.67% partially correct (A,B given against A,B,C)
2nd run in desired minimised schema: Again 66.67% partially correct (A,B given against A,B,C)
3rd run in detailed schema: 100% correct (A,B,C given)
4th run in desired minimised schema: 100% correct (A,B,C given)
Observation till now: answer in minimised schema is obtained correctly after obtaining output in detailed schema, if answer in minimised schema was previously undesirable in some way
Prompt: For a GATE MSQ question, I saw in the other thread with you, that for the minimised schema, answer is partially correct (1/3 or 2/3 and not 100%) for significant amount of question solving attempts. then when I ask you to solve and response with the detailed schema, it is 100% correct for each question solving attempt (which was previously partially correct in minimised schema). after the run in detailed schema (which is 100% correct), i see that the run in minimised schema also produces 100% correct result (which was earlier not producing 100% correct result)

30Oct2026
Prompt+Response -> 15067
Reason: Chain-of-Thought (CoT) reasoning maximises chance of desired response because it has to work through it all. **Minimised schema** was lacking the CoT reasoning immanent in **detailed schema** but it was able to provide desired, satisfactory response obtained just after consulting with the **detailed schema** because of Context Priming concept (the previous answers, logic were stored in the conversation history and hence were available to the **minimised schema**, giving the illusion that it was warmed up for the correct answer provision). **We must use a reasoning-first approach in order to get desired responses not a conclusion-first approach**. Hence the proposed middle ground (neither token heavy nor casual) schema by gemini-3-flash-preview is that of a **reasoning-first schema**.
