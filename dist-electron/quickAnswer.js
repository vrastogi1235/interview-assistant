"use strict";
// Ctrl+L: re-read the question on screen and answer it right away, in the user's saved style/length/resume.
Object.defineProperty(exports, "__esModule", { value: true });

const PROMPT = `This is a screenshot of my screen. Find the question being asked (an interview or meeting question, or a problem on screen) and answer it now, in first person, exactly as I would say it out loud. Use my resume and the job description when they are relevant. If it is a coding or technical problem, give the working answer briefly. If you cannot find any question, reply only: No question found on screen.`;

let state = { id: 0, status: "idle", text: "", error: "" };

const getState = () => state;
const dismiss = () => { if (state.status !== "working") state = { ...state, status: "idle" }; return state; };

async function run(appState) {
    if (state.status === "working") return;
    const id = state.id + 1;
    state = { id, status: "working", text: "", error: "" };
    let path = null;
    try {
        path = await appState.takeScreenshot();
        const llm = appState.processingHelper.getLLMHelper();
        const text = await llm.ask(PROMPT, [await llm.imageToBase64(path)]);
        state = { id, status: "done", text: String(text || "").trim() || "No answer came back.", error: "" };
    } catch (e) {
        state = { id, status: "error", text: "", error: (e && e.message) || String(e) };
    } finally {
        // The screenshot was only for this question: keep it out of the Ctrl+H queue.
        if (path) { Promise.resolve().then(() => appState.deleteScreenshot(path)).catch(() => { /* already gone */ }); }
    }
}

exports.quickAnswer = { run, getState, dismiss };
