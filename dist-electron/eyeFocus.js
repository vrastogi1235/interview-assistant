"use strict";
// Eye Focus: runs the gaze-correction-cam engine as a child process (Start/Stop from the settings panel).
Object.defineProperty(exports, "__esModule", { value: true });
const { spawn, execFile } = require("child_process");
const fs = require("fs");
const path = require("path");

const DIR = path.join(require("os").homedir(), "InterviewAssistant-EyeFocus");
const PY = path.join(DIR, "env", "Scripts", "python.exe");
const SCRIPT = path.join(DIR, "eye_focus.py");

let child = null;
let lastError = "";
let latestFrame = "";

const isInstalled = () => fs.existsSync(PY) && fs.existsSync(SCRIPT);
const frame = () => latestFrame;
const status = () => ({ installed: isInstalled(), running: !!child, error: lastError });

function start() {
    if (child) return status();
    if (!isInstalled()) {
        lastError = "Eye Focus engine not installed";
        return status();
    }
    lastError = "";
    let stderrTail = "";
    const proc = spawn(PY, [SCRIPT], { cwd: DIR, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    child = proc;
    // stdout = [4-byte big-endian length][JPEG] frames; keep only the newest one.
    let buf = Buffer.alloc(0);
    proc.stdout.on("data", (d) => {
        buf = Buffer.concat([buf, d]);
        while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE(0)) {
            const n = buf.readUInt32BE(0);
            latestFrame = "data:image/jpeg;base64," + buf.subarray(4, 4 + n).toString("base64");
            buf = buf.subarray(4 + n);
        }
    });
    proc.stderr.on("data", (d) => { stderrTail = (stderrTail + d).slice(-400); });
    proc.on("error", (e) => { lastError = e.message; child = null; });
    proc.on("exit", (code) => {
        if (child === proc) latestFrame = "";
        // Non-zero exit that wasn't us calling stop() = camera busy, missing model, etc.
        if (child === proc && code) lastError = stderrTail.trim().split("\n").pop() || `exited with code ${code}`;
        if (child === proc) child = null;
    });
    return status();
}

function stop() {
    const proc = child;
    child = null;
    latestFrame = "";
    if (proc && proc.pid) execFile("taskkill", ["/pid", String(proc.pid), "/T", "/F"], () => { });
    return status();
}

process.on("exit", () => { if (child) stop(); });
const STRENGTH_FILE = path.join(DIR, "strength.txt");
// 0-100: how strongly the eyes are redirected. Passing a value saves it (the engine re-reads it every second).
function strength(v) {
    if (v !== undefined) fs.writeFileSync(STRENGTH_FILE, String(Math.min(Math.max(Number(v) || 0, 0), 100)));
    try { return Number(fs.readFileSync(STRENGTH_FILE, "utf8")) || 0; } catch { return 70; }
}
exports.eyeFocus = { start, stop, status, frame, strength };
