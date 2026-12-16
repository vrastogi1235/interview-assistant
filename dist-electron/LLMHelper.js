"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.LLMHelper = exports.ANSWER_LENGTHS = exports.CLAUDE_MODELS = void 0;
const fs_1 = __importDefault(require("fs"));
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const child_process_1 = require("child_process");
exports.CLAUDE_MODELS = ["haiku", "sonnet", "opus"];
exports.ANSWER_LENGTHS = ["short", "medium", "long"];
const DEFAULT_SETTINGS = { model: "haiku", style: "", length: "short", resume: "", jobDescription: "" };
const LENGTH_TEXT = {
    short: "Keep it to 2-3 sentences.",
    medium: "Keep it to 4-6 sentences.",
    long: "Give a full, detailed answer — a paragraph or more if the question calls for it."
};
const CLAUDE_TIMEOUT_MS = 45000;
const HISTORY_LINES = 8;
const MIN_QUESTION_WORDS = 3;
// Whisper fabricates short junk text on silence/near-silence instead of returning empty
// (e.g. "Thank you.", "."). These are near-silent-clip classics; filter them out.
const HALLUCINATION_PHRASES = new Set([
    "thank you", "thanks for watching", "thank you for watching", "thank you so much",
    "please subscribe", "subscribe", "bye", "bye bye", "you", "see you next time",
    "i'll see you next time", "okay", "ok"
]);
function isHallucination(heard) {
    const stripped = heard.toLowerCase().replace(/[.,!?\-'"]/g, "").trim();
    return stripped.length < 3 || HALLUCINATION_PHRASES.has(stripped);
}
// Cheap heuristic so Auto Listen can flag a question instantly, no LLM round trip needed.
const QUESTION_STARTS = /^(what|why|how|when|where|who|which|can|could|would|should|do|does|did|is|are|was|were|will|tell me|explain|describe|walk me)\b/i;
function isLikelyQuestion(heard) {
    const words = heard.trim().split(/\s+/);
    if (words.length < MIN_QUESTION_WORDS)
        return false;
    return heard.trim().endsWith("?") || QUESTION_STARTS.test(heard.trim());
}
const SETTINGS_FILE = "interview-assistant-settings.json";
function candidateDirs() {
    return [process.cwd(), path_1.default.dirname(process.execPath)];
}
function loadSettings() {
    for (const dir of candidateDirs()) {
        try {
            const raw = JSON.parse(fs_1.default.readFileSync(path_1.default.join(dir, SETTINGS_FILE), "utf8"));
            return {
                model: exports.CLAUDE_MODELS.includes(raw.model) ? raw.model : DEFAULT_SETTINGS.model,
                style: typeof raw.style === "string" ? raw.style : DEFAULT_SETTINGS.style,
                length: exports.ANSWER_LENGTHS.includes(raw.length) ? raw.length : DEFAULT_SETTINGS.length,
                resume: typeof raw.resume === "string" ? raw.resume : DEFAULT_SETTINGS.resume,
                jobDescription: typeof raw.jobDescription === "string" ? raw.jobDescription : DEFAULT_SETTINGS.jobDescription
            };
        }
        catch { }
    }
    return { ...DEFAULT_SETTINGS };
}
function saveSettings(settings) {
    const dir = candidateDirs().find((d) => {
        try {
            fs_1.default.accessSync(d, fs_1.default.constants.W_OK);
            return true;
        }
        catch {
            return false;
        }
    });
    if (dir)
        fs_1.default.writeFileSync(path_1.default.join(dir, SETTINGS_FILE), JSON.stringify(settings, null, 2));
}
// Who writes the answers: groq (default, free key), gemini (free key), openai (any OpenAI-compatible endpoint), claude (Claude Code sign-in).
// Read lazily: .env is loaded after this module is required.
const getProvider = () => (process.env.ANSWER_PROVIDER || "groq").toLowerCase();
const GROQ_URL ="https://api.groq.com/openai/v1/chat/completions";
const TEXT_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const VISION_MODEL = process.env.GROQ_VISION_MODEL || "qwen/qwen3.8-27b";
const JSON_SHAPE = `{
  "problem_statement": "A clear statement of the problem or situation.",
  "context": "Relevant background or context.",
  "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],
  "reasoning": "Explanation of why these suggestions are appropriate."
}`;
const SOLUTION_SHAPE = `{
  "solution": {
    "code": "The code or main answer here.",
    "problem_statement": "Restate the problem or situation.",
    "context": "Relevant background/context.",
    "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],
    "reasoning": "Explanation of why these suggestions are appropriate."
  }
}`;
const JSON_ONLY = "Important: Return ONLY the JSON object, without any markdown formatting or code blocks.";
// Claude first (user's signed-in Claude Code, headless/windowless, no API key); Groq if it fails.
class LLMHelper {
    apiKey;
    basePrompt = `You are Wingman, a sharp, friendly assistant for any kind of problem (not just coding). Talk like a real person: short, plain, direct. Lead with the answer in the first sentence. No headings, no filler, no long lists, no "As an AI". When asked for JSON, return only the JSON and keep every field to a sentence or two.`;
    history = [];
    settings = loadSettings();
    constructor(apiKey) {
        this.apiKey = apiKey;
        this.provider = getProvider();
        const needsGroq = this.provider === "groq";
        if (!apiKey && needsGroq)
            throw new Error("GROQ_API_KEY not found. Put GROQ_API_KEY=... in the .env file (free key: https://console.groq.com/keys)");
        if (!apiKey)
            console.warn("[LLMHelper] No GROQ_API_KEY: voice transcription is off, typed and screenshot answers still work");
        console.log(`[LLMHelper] Answers: ${this.provider}.${this.provider === "claude" ? " (Claude Code sign-in, Groq fallback)" : ""} Speech-to-text: Groq.${this.settings.resume ? " Resume loaded." : ""}${this.settings.jobDescription ? " JD loaded." : ""}`);
        if (this.provider === "claude")
            this.ensureClaudeSignIn();
    }
    get systemPrompt() {
        const parts = [this.basePrompt, LENGTH_TEXT[this.settings.length]];
        if (this.settings.style.trim())
            parts.push(`Answer style: ${this.settings.style.trim()}`);
        if (this.settings.resume.trim())
            parts.push(`My resume:\n${this.settings.resume.trim()}`);
        if (this.settings.jobDescription.trim())
            parts.push(`The job I'm interviewing for:\n${this.settings.jobDescription.trim()}`);
        return parts.join("\n\n");
    }
    getSettings() {
        return { ...this.settings };
    }
    updateSettings(partial) {
        this.settings = {
            model: partial.model && exports.CLAUDE_MODELS.includes(partial.model) ? partial.model : this.settings.model,
            style: partial.style !== undefined ? partial.style : this.settings.style,
            length: partial.length && exports.ANSWER_LENGTHS.includes(partial.length) ? partial.length : this.settings.length,
            resume: partial.resume !== undefined ? partial.resume : this.settings.resume,
            jobDescription: partial.jobDescription !== undefined ? partial.jobDescription : this.settings.jobDescription
        };
        saveSettings(this.settings);
        return this.getSettings();
    }
    // Answers run on Claude Code's normal claude.ai sign-in (your subscription). Opens that sign-in if logged out.
    ensureClaudeSignIn() {
        (0, child_process_1.execFile)("claude", ["auth", "status"], { windowsHide: true, timeout: 20000 }, (err, stdout) => {
            if (err?.code === "ENOENT")
                return console.warn("[LLMHelper] Claude Code is not installed; answers will use Groq");
            let loggedIn = false;
            try {
                loggedIn = JSON.parse(stdout).loggedIn === true;
            }
            catch { }
            if (loggedIn)
                return;
            console.log("[LLMHelper] Not signed in to Claude, opening sign-in");
            (0, child_process_1.spawn)("cmd.exe", ["/c", "start", "Claude sign-in", "claude", "auth", "login"], { detached: true, stdio: "ignore" }).unref();
        });
    }
    async ask(prompt, imagesBase64 = []) {
        if (this.provider === "groq")
            return this.groqApi(prompt, imagesBase64);
        if (this.provider === "gemini")
            return this.geminiApi(prompt, imagesBase64);
        if (this.provider === "openai")
            return this.openaiApi(prompt, imagesBase64);
        try {
            return await this.claudeCli(prompt, imagesBase64);
        }
        catch (error) {
            console.warn("[LLMHelper] Claude CLI failed, falling back to Groq:", error.message);
            return this.groqApi(prompt, imagesBase64);
        }
    }
    async claudeCli(prompt, imagesBase64, modelOverride) {
        const dir = await fs_1.default.promises.mkdtemp(path_1.default.join(os_1.default.tmpdir(), "interview-assistant-"));
        try {
            const files = await Promise.all(imagesBase64.map(async (b64, i) => {
                const file = path_1.default.join(dir, `image${i}.png`);
                await fs_1.default.promises.writeFile(file, Buffer.from(b64, "base64"));
                return file;
            }));
            const fullPrompt = files.length ? `${prompt}\n\nLook at these image file(s) first: ${files.join(", ")}` : prompt;
            // Own cwd + project-only settings keeps the user's hooks/plugins/CLAUDE.md out of it (faster, no side effects).
            const args = [
                "-p", "--model", modelOverride || this.settings.model, "--system-prompt", this.systemPrompt,
                "--tools", files.length ? "Read" : "", "--setting-sources", "project",
                "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence", "--output-format", "text",
                ...(files.length ? ["--allowedTools", "Read", "--add-dir", dir] : [])
            ];
            return await new Promise((resolve, reject) => {
                const child = (0, child_process_1.execFile)("claude", args, { cwd: dir, windowsHide: true, timeout: CLAUDE_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
                    const text = stdout.trim();
                    if (err || !text)
                        reject(new Error(err ? err.message : stderr.trim() || "empty response"));
                    else
                        resolve(text);
                });
                child.stdin.end(fullPrompt); // prompt via stdin: no shell quoting or arg-length issues
            });
        }
        finally {
            fs_1.default.promises.rm(dir, { recursive: true, force: true }).catch(() => { });
        }
    }
    // Shared by every OpenAI-compatible endpoint (Groq, OpenAI, OpenRouter, Ollama, LM Studio ...).
    async chatCompletions(label, url, key, model, prompt, imagesBase64, extra = {}) {
        const content = imagesBase64.length
            ? [
                { type: "text", text: prompt },
                ...imagesBase64.map((b64) => ({ type: "image_url", image_url: { url: `data:image/png;base64,${b64}` } }))
            ]
            : prompt;
        const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
            body: JSON.stringify({ model, ...extra, messages: [{ role: "system", content: this.systemPrompt }, { role: "user", content }] })
        });
        if (!res.ok)
            throw new Error(`${label} API error: ${res.status} ${await res.text()}`);
        const data = await res.json();
        return data.choices?.[0]?.message?.content ?? "";
    }
    async groqApi(prompt, imagesBase64 = []) {
        const hasImages = imagesBase64.length > 0;
        return this.chatCompletions("Groq", GROQ_URL, this.apiKey, hasImages ? VISION_MODEL : TEXT_MODEL, prompt, imagesBase64, hasImages ? {} : { reasoning_effort: "low" });
    }
    // OPENAI_BASE_URL lets this point at OpenRouter (has free models), Ollama (local), LM Studio, etc.
    async openaiApi(prompt, imagesBase64 = []) {
        const base = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
        const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
        return this.chatCompletions("OpenAI-compatible", `${base}/chat/completions`, process.env.OPENAI_API_KEY || "", model, prompt, imagesBase64);
    }
    // Google AI Studio keys have a free tier. Key goes in a header, not the URL.
    async geminiApi(prompt, imagesBase64 = []) {
        const key = process.env.GEMINI_API_KEY;
        if (!key)
            throw new Error("GEMINI_API_KEY not found. Put GEMINI_API_KEY=... in the .env file (free key: https://aistudio.google.com/apikey)");
        const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
        const parts = [{ text: prompt }, ...imagesBase64.map((b64) => ({ inlineData: { mimeType: "image/png", data: b64 } }))];
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": key },
            body: JSON.stringify({ systemInstruction: { parts: [{ text: this.systemPrompt }] }, contents: [{ role: "user", parts }] })
        });
        if (!res.ok)
            throw new Error(`Gemini API error: ${res.status} ${await res.text()}`);
        const data = await res.json();
        return (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
    }
    async imageToBase64(path) {
        return (await fs_1.default.promises.readFile(path)).toString("base64");
    }
    parseJson(text) {
        return JSON.parse(text.replace(/^```(?:json)?\n/, "").replace(/\n```$/, "").trim());
    }
    async extractProblemFromImages(imagePaths) {
        const images = await Promise.all(imagePaths.map((p) => this.imageToBase64(p)));
        const prompt = `You are a wingman. Please analyze these images and extract the following information in JSON format:\n${JSON_SHAPE}\n${JSON_ONLY}`;
        return this.parseJson(await this.ask(prompt, images));
    }
    async generateSolution(problemInfo) {
        const prompt = `Given this problem or situation:\n${JSON.stringify(problemInfo, null, 2)}\n\nPlease provide your response in the following JSON format:\n${SOLUTION_SHAPE}\n${JSON_ONLY}`;
        return this.parseJson(await this.ask(prompt));
    }
    async debugSolutionWithImages(problemInfo, currentCode, debugImagePaths) {
        const images = await Promise.all(debugImagePaths.map((p) => this.imageToBase64(p)));
        const prompt = `You are a wingman. Given:\n1. The original problem or situation: ${JSON.stringify(problemInfo, null, 2)}\n2. The current response or approach: ${currentCode}\n3. The debug information in the provided images\n\nPlease analyze the debug information and provide feedback in this JSON format:\n${SOLUTION_SHAPE}\n${JSON_ONLY}`;
        return this.parseJson(await this.ask(prompt, images));
    }
    // Speech-to-text via Groq Whisper (free tier).
    async transcribe(audio, ext) {
        if (!this.apiKey)
            throw new Error("Voice needs GROQ_API_KEY in the .env file (free key: https://console.groq.com/keys)");
        const form = new FormData();
        form.append("file", new Blob([new Uint8Array(audio)]), `audio.${ext}`);
        form.append("model", "whisper-large-v3-turbo");
        form.append("response_format", "text");
        const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
            method: "POST",
            headers: { Authorization: `Bearer ${this.apiKey}` },
            body: form
        });
        if (!res.ok)
            throw new Error(`Groq transcription error: ${res.status} ${await res.text()}`);
        return (await res.text()).trim();
    }
    // Transcribe, filter out silence-hallucinations, and add to the running conversation history.
    async transcribeClean(audio, ext) {
        const heard = await this.transcribe(audio, ext);
        if (!heard || isHallucination(heard))
            return "";
        this.history.push(heard);
        return heard;
    }
    buildAnswerPrompt(heard) {
        const recent = this.history.slice(-HISTORY_LINES, -1).join("\n"); // exclude `heard` itself, already last
        return `${recent ? `Earlier in the conversation:\n${recent}\n\n` : ""}The other person just said: "${heard}"\n\nGive the answer I should say out loud: natural, first person.`;
    }
    // Manual Record button: transcribe the user's own mic clip and answer immediately if it's a question.
    async answerAudio(audio, ext) {
        const heard = await this.transcribeClean(audio, ext);
        if (!heard)
            return { text: "Didn't catch anything clearly.", heard: "", answer: "", timestamp: Date.now() };
        const answer = isLikelyQuestion(heard) ? await this.ask(this.buildAnswerPrompt(heard)) : "";
        return { text: answer ? `Heard: "${heard}"\n\n${answer}` : `Heard: "${heard}"`, heard, answer, timestamp: Date.now() };
    }
    // Auto Listen: transcribe + flag whether it looks like a question, but don't answer yet — the user decides.
    async transcribeOnly(audio, ext) {
        const heard = await this.transcribeClean(audio, ext);
        return { heard, isQuestion: heard ? isLikelyQuestion(heard) : false, timestamp: Date.now() };
    }
    // Called when the user clicks "Get Answer" on a detected question.
    async answerHeard(heard) {
        return this.ask(this.buildAnswerPrompt(heard));
    }
    async analyzeAudioFile(audioPath) {
        return this.answerAudio(await fs_1.default.promises.readFile(audioPath), path_1.default.extname(audioPath).slice(1) || "webm");
    }
    async analyzeAudioFromBase64(data, mimeType) {
        return this.answerAudio(Buffer.from(data, "base64"), mimeType.split("/")[1]?.split(";")[0] || "webm");
    }
    async listenAudioFromBase64(data, mimeType) {
        return this.transcribeOnly(Buffer.from(data, "base64"), mimeType.split("/")[1]?.split(";")[0] || "webm");
    }
    // Used by the Ctrl+H (screenshot) / Ctrl+Enter (solve) shortcut: reads whatever
    // question/code/problem is on screen and answers it directly.
    async analyzeImageFile(imagePath) {
        const prompt = `This is a screenshot of a coding problem, question, or exercise on my screen. Read it and give the answer or solution directly: the working code if it asks for code, or the direct answer if it's a question. Explain your reasoning briefly. If the screenshot isn't a question or problem, just describe what's on it in one sentence.`;
        const text = await this.ask(prompt, [await this.imageToBase64(imagePath)]);
        return { text, timestamp: Date.now() };
    }
    // Name kept because ipcHandlers.ts calls it.
    async chatWithClaude(message) {
        return this.ask(message);
    }
    async chat(message) {
        return this.ask(message);
    }
    // Settings panel: is Claude actually answering, or did the last call fall back to Groq?
    async checkClaudeStatus() {
        if (this.provider !== "claude")
            return { connected: true, model: this.provider };
        try {
            const reply = await this.claudeCli("Reply with exactly: ok", []);
            return { connected: reply.trim().toLowerCase().includes("ok"), model: this.settings.model };
        }
        catch (error) {
            // Give a plain-language reason instead of a raw "spawn claude ENOENT"-style message.
            const notInstalled = /ENOENT|not recognized|not found/i.test(error.message);
            return {
                connected: false,
                model: this.settings.model,
                notInstalled,
                error: notInstalled
                    ? "Claude Code isn't installed on this computer."
                    : "Signed out — run \"claude auth login\" in a terminal, then Recheck."
            };
        }
    }
}
exports.LLMHelper = LLMHelper;
//# sourceMappingURL=LLMHelper.js.map