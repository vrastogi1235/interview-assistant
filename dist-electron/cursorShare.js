"use strict";
// Ctrl+M: "cursor sharing" off = your real mouse pointer is invisible to screen capture / screen share.
// How: the system pointer shapes are swapped for a transparent one (so capture draws nothing), and a small
// capture-excluded overlay window draws a pointer that follows your mouse, so only YOU still see it.
// Everything is restored on toggle-on, on app quit, and at next start if the app was killed while hidden.
Object.defineProperty(exports, "__esModule", { value: true });
const { app, BrowserWindow, screen } = require("electron");
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

// OCR_* system cursor ids: normal, ibeam, wait, cross, up, size nwse/nesw/we/ns/all, no, hand, appstarting.
const CURSOR_IDS = [32512, 32513, 32514, 32515, 32516, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650];
const NATIVE = `
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public class WzC {
  [DllImport("user32.dll")] public static extern IntPtr CreateCursor(IntPtr h, int x, int y, int w, int ht, byte[] a, byte[] x2);
  [DllImport("user32.dll")] public static extern bool SetSystemCursor(IntPtr h, uint id);
  [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint a, uint b, IntPtr c, uint d);
}
"@
`;
const HIDE_PS = `${NATIVE}
$and = [byte[]](@(0xFF) * 128); $xor = [byte[]](@(0) * 128)
foreach ($id in @(${CURSOR_IDS.join(",")})) { $h = [WzC]::CreateCursor([IntPtr]::Zero, 0, 0, 32, 32, $and, $xor); [void][WzC]::SetSystemCursor($h, $id) }`;
const RESTORE_PS = `${NATIVE}
[void][WzC]::SystemParametersInfo(0x57, 0, [IntPtr]::Zero, 0)`; // SPI_SETCURSORS: reload the user's cursors

const ARROW = `<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'><path d='M3 2 L3 21 L8 16.5 L11.5 24 L14.5 22.6 L11 15.4 L17.5 15.4 Z' fill='white' stroke='black' stroke-width='1.4' stroke-linejoin='round'/></svg>`;

let shared = true;
let overlays = [];
let timer = null;
let protectTimer = null;

const encode = (ps) => ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")];
const flagFile = () => path.join(app.getPath("userData"), "cursor-hidden.flag");

function restoreSync() {
    spawnSync("powershell.exe", encode(RESTORE_PS), { windowsHide: true, timeout: 8000 });
    try { fs.unlinkSync(flagFile()); } catch { /* no flag */ }
}

// One fixed, click-through, capture-excluded overlay per display. The windows NEVER move (moving a window makes
// Windows drop its capture exclusion, which is what leaked the arrow into screen share); the arrow is drawn inside.
const OVERLAY_HTML = `<body style="margin:0;background:transparent;overflow:hidden">
<div id="a" style="position:fixed;left:-100px;top:-100px;width:32px;height:32px">${ARROW}</div>
<script>function m(x,y){var a=document.getElementById('a');a.style.left=x+'px';a.style.top=y+'px'}</script></body>`;

function startOverlay() {
    overlays = screen.getAllDisplays().map((d) => {
        const win = new BrowserWindow({
            x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
            frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, hasShadow: false,
            resizable: false, movable: false, fullscreenable: false, show: false, webPreferences: { devTools: false },
        });
        const protect = () => { if (!win.isDestroyed()) win.setContentProtection(true); };
        win.setIgnoreMouseEvents(true);
        win.setAlwaysOnTop(true, "screen-saver");
        win.setOpacity(0); // invisible until the capture exclusion is confirmed applied
        protect();
        win.on("show", protect);
        win.on("move", protect);
        win.on("resize", protect);
        win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(OVERLAY_HTML));
        win.once("ready-to-show", () => {
            win.showInactive();
            protect();
            setTimeout(() => { protect(); if (!win.isDestroyed()) win.setOpacity(1); }, 100);
        });
        return { win, bounds: d.bounds, last: "" };
    });
    protectTimer = setInterval(() => overlays.forEach((o) => !o.win.isDestroyed() && o.win.setContentProtection(true)), 1000);
    timer = setInterval(() => {
        const p = screen.getCursorScreenPoint();
        for (const o of overlays) {
            if (o.win.isDestroyed()) continue;
            const x = p.x - o.bounds.x, y = p.y - o.bounds.y;
            const inside = x >= 0 && y >= 0 && x < o.bounds.width && y < o.bounds.height;
            const call = inside ? `m(${x},${y})` : "m(-100,-100)";
            if (call !== o.last) { o.last = call; o.win.webContents.executeJavaScript(call).catch(() => { /* page still loading */ }); }
        }
    }, 8);
}

function stopOverlay() {
    if (timer) clearInterval(timer);
    if (protectTimer) clearInterval(protectTimer);
    timer = protectTimer = null;
    overlays.forEach((o) => { if (!o.win.isDestroyed()) o.win.destroy(); });
    overlays = [];
}

function setShared(next) {
    if (next === shared) return shared;
    if (!next) {
        fs.writeFileSync(flagFile(), "hidden"); // so a crash can be undone at next start
        spawn("powershell.exe", encode(HIDE_PS), { windowsHide: true, stdio: "ignore" }).unref();
        startOverlay();
    } else {
        stopOverlay();
        spawn("powershell.exe", encode(RESTORE_PS), { windowsHide: true, stdio: "ignore" }).on("exit", () => { try { fs.unlinkSync(flagFile()); } catch { /* none */ } });
    }
    shared = next;
    return shared;
}

function init() {
    if (fs.existsSync(flagFile())) restoreSync(); // previous run died while the cursor was hidden
    app.on("will-quit", () => { if (!shared) { stopOverlay(); restoreSync(); } });
    process.on("exit", () => { if (!shared) restoreSync(); });
}

exports.cursorShare = { init, toggle: () => ({ shared: setShared(!shared) }), state: () => ({ shared }) };
