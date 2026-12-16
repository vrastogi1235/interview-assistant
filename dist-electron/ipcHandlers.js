"use strict";
// ipcHandlers.ts
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initializeIpcHandlers = initializeIpcHandlers;
const electron_1 = require("electron");
const fs_1 = __importDefault(require("fs"));
const { eyeFocus } = require("./eyeFocus");
const { quickAnswer } = require("./quickAnswer");
const { cursorShare } = require("./cursorShare");
function initializeIpcHandlers(appState) {
    cursorShare.init();
    electron_1.ipcMain.handle("update-content-dimensions", async (event, { width, height }) => {
        if (width && height) {
            appState.setWindowDimensions(width, height);
        }
    });
    electron_1.ipcMain.handle("delete-screenshot", async (event, path) => {
        return appState.deleteScreenshot(path);
    });
    electron_1.ipcMain.handle("take-screenshot", async () => {
        try {
            const screenshotPath = await appState.takeScreenshot();
            const preview = await appState.getImagePreview(screenshotPath);
            return { path: screenshotPath, preview };
        }
        catch (error) {
            console.error("Error taking screenshot:", error);
            throw error;
        }
    });
    electron_1.ipcMain.handle("get-screenshots", async () => {
        console.log({ view: appState.getView() });
        try {
            let previews = [];
            if (appState.getView() === "queue") {
                previews = await Promise.all(appState.getScreenshotQueue().map(async (path) => ({
                    path,
                    preview: await appState.getImagePreview(path)
                })));
            }
            else {
                previews = await Promise.all(appState.getExtraScreenshotQueue().map(async (path) => ({
                    path,
                    preview: await appState.getImagePreview(path)
                })));
            }
            previews.forEach((preview) => console.log(preview.path));
            return previews;
        }
        catch (error) {
            console.error("Error getting screenshots:", error);
            throw error;
        }
    });
    electron_1.ipcMain.handle("toggle-window", async () => {
        appState.toggleMainWindow();
    });
    electron_1.ipcMain.handle("reset-queues", async () => {
        try {
            appState.clearQueues();
            console.log("Screenshot queues have been cleared.");
            return { success: true };
        }
        catch (error) {
            console.error("Error resetting queues:", error);
            return { success: false, error: error.message };
        }
    });
    // IPC handler for analyzing audio from base64 data
    electron_1.ipcMain.handle("analyze-audio-base64", async (event, data, mimeType) => {
        try {
            const result = await appState.processingHelper.processAudioBase64(data, mimeType);
            return result;
        }
        catch (error) {
            console.error("Error in analyze-audio-base64 handler:", error);
            throw error;
        }
    });
    // IPC handler for analyzing audio from file path
    electron_1.ipcMain.handle("analyze-audio-file", async (event, path) => {
        try {
            const result = await appState.processingHelper.processAudioFile(path);
            return result;
        }
        catch (error) {
            console.error("Error in analyze-audio-file handler:", error);
            throw error;
        }
    });
    // IPC handler for analyzing image from file path
    electron_1.ipcMain.handle("analyze-image-file", async (event, path) => {
        try {
            const result = await appState.processingHelper.getLLMHelper().analyzeImageFile(path);
            return result;
        }
        catch (error) {
            console.error("Error in analyze-image-file handler:", error);
            throw error;
        }
    });
    electron_1.ipcMain.handle("claude-chat", async (event, message) => {
        try {
            const result = await appState.processingHelper.getLLMHelper().chatWithClaude(message);
            return result;
        }
        catch (error) {
            console.error("Error in claude-chat handler:", error);
            throw error;
        }
    });
    electron_1.ipcMain.handle("quit-app", () => {
        electron_1.app.quit();
    });
    // Window movement handlers
    electron_1.ipcMain.handle("move-window-left", async () => {
        appState.moveWindowLeft();
    });
    electron_1.ipcMain.handle("move-window-right", async () => {
        appState.moveWindowRight();
    });
    electron_1.ipcMain.handle("move-window-up", async () => {
        appState.moveWindowUp();
    });
    electron_1.ipcMain.handle("move-window-down", async () => {
        appState.moveWindowDown();
    });
    electron_1.ipcMain.handle("center-and-show-window", async () => {
        appState.centerAndShowWindow();
    });
    // Reports whether answers are running on the user's signed-in Claude (vs. Groq fallback).
    electron_1.ipcMain.handle("check-claude-status", async () => {
        try {
            return await appState.processingHelper.getLLMHelper().checkClaudeStatus();
        }
        catch (error) {
            console.error("Error checking Claude status:", error);
            return { connected: false, error: error.message };
        }
    });
    // Auto Listen: transcribe + flag a question only (no answer yet).
    electron_1.ipcMain.handle("listen-audio-base64", async (_, data, mimeType) => {
        try {
            return await appState.processingHelper.processListenAudioBase64(data, mimeType);
        }
        catch (error) {
            console.error("Error in listen-audio-base64 handler:", error);
            throw error;
        }
    });
    // Auto Listen: user clicked "Get Answer" on a flagged question.
    electron_1.ipcMain.handle("get-audio-answer", async (_, heard) => {
        try {
            return await appState.processingHelper.processGetAudioAnswer(heard);
        }
        catch (error) {
            console.error("Error in get-audio-answer handler:", error);
            throw error;
        }
    });
    // Opens the user's default browser — used for the "Get Claude Code" link when it's not installed.
    electron_1.ipcMain.handle("open-external", (_, url) => {
        if (/^https:\/\//.test(url))
            electron_1.shell.openExternal(url);
    });
    // "Upload resume": native file picker, extracts text from .pdf/.txt.
    electron_1.ipcMain.handle("pick-resume-file", async () => {
        const { canceled, filePaths } = await electron_1.dialog.showOpenDialog({
            title: "Select your resume",
            filters: [{ name: "Resume", extensions: ["pdf", "txt"] }],
            properties: ["openFile"]
        });
        if (canceled || !filePaths[0])
            return { canceled: true };
        const filePath = filePaths[0];
        try {
            if (filePath.toLowerCase().endsWith(".pdf")) {
                const { PDFParse } = await Promise.resolve().then(() => __importStar(require("pdf-parse")));
                const parser = new PDFParse({ data: await fs_1.default.promises.readFile(filePath) });
                const { text } = await parser.getText();
                return { canceled: false, text: text.replace(/-- \d+ of \d+ --/g, "").trim() };
            }
            return { canceled: false, text: (await fs_1.default.promises.readFile(filePath, "utf8")).trim() };
        }
        catch (error) {
            console.error("Error reading resume file:", error);
            return { canceled: false, error: error.message };
        }
    });
    electron_1.ipcMain.handle("cursor-share-state", () => cursorShare.state());
    electron_1.ipcMain.handle("cursor-share-toggle", () => cursorShare.toggle());
    electron_1.ipcMain.handle("quick-answer-state", () => quickAnswer.getState());
    electron_1.ipcMain.handle("quick-answer-dismiss", () => quickAnswer.dismiss());
    electron_1.ipcMain.handle("eye-focus-status", () => eyeFocus.status());
    electron_1.ipcMain.handle("eye-focus-strength", (_, v) => eyeFocus.strength(v));
    electron_1.ipcMain.handle("eye-focus-frame", () => eyeFocus.frame());
    electron_1.ipcMain.handle("eye-focus-start", () => eyeFocus.start());
    electron_1.ipcMain.handle("eye-focus-stop", () => eyeFocus.stop());
    electron_1.ipcMain.handle("get-llm-settings", () => {
        return appState.processingHelper.getLLMHelper().getSettings();
    });
    electron_1.ipcMain.handle("set-llm-settings", (_, partial) => {
        return appState.processingHelper.getLLMHelper().updateSettings(partial);
    });
}
//# sourceMappingURL=ipcHandlers.js.map