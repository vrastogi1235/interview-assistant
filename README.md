# Interview Assistant

A free alternative to Cluely. A small always-on-top desktop overlay (Electron) that takes a screenshot or a voice clip during an interview or a meeting and gives you a short suggested answer, using the Groq API. You add your own resume and job description in settings so the answers fit you.

This is a personal project. It works, with one rough area (see below).

## Easiest setup: let an AI do it

Paste this repo link into Claude, ChatGPT or Gemini and say "set this up for me". It will read [AI_SETUP.md](AI_SETUP.md), ask how you want to connect a model (free Groq, free Gemini, a local model, OpenAI or Claude), and walk you through it. You do not need Claude Code. The chat apps cannot install anything for you, so you will run a few commands yourself.

## Contribute: the eye tracker needs work

The eye tracker is the least finished part, and the best place to help. It lives in `eye-tracker/` and is started from the settings panel by `dist-electron/eyeFocus.js`. It runs a gaze correction engine on your webcam feed and sends the corrected frames back to the app. It is not refined: tracking is not stable in every lighting condition, and it is not tuned for lower-end machines. Pull requests that improve stability, speed, or setup are welcome. Everything else works as described.

## What is in this repo

This repo holds the compiled app, not the original TypeScript source, which I did not keep. The files in `dist-electron/` are readable JavaScript and can be edited directly.

| Path | What it is |
|---|---|
| `dist-electron/` | Electron main process: windows, shortcuts, screenshots, the Groq calls (`LLMHelper.js`), the eye tracker launcher |
| `dist/` | Built React interface (minified) |
| `eye-tracker/` | Python scripts for the eye tracker |
| `package.json` | Dependencies |

## Setup by hand

1. Install Node 20 or newer (Windows).
2. `npm install`, then `node node_modules/electron/install.js` (newer npm can skip the Electron download).
3. Copy `.env.example` to `.env` and add a key. A free Groq key from https://console.groq.com/keys is enough. The key stays on your machine and is never committed (`.env` is in `.gitignore`).
4. `npm start`

I ran the app from this clean copy on Windows with a dummy key: it starts and shows the window. I have not run real answers through Gemini, OpenAI-compatible servers or OpenRouter. The request format for each is covered by `npm test`, which stubs the network.

Models: set `ANSWER_PROVIDER` to `groq` (default), `gemini`, `openai` (any OpenAI-compatible server, including Ollama and OpenRouter) or `claude` (needs the Claude Code command line tool). Voice always uses Groq.

## Eye tracker setup

The engine depends on the [gaze-correction-cam](https://github.com/WangWilly/gaze-correction-cam) project, which is not included here. The scripts expect a folder named `InterviewAssistant-EyeFocus` in your home directory, containing that project, a Python virtual environment at `env/`, and `eye_focus.py` and `eye_lock.py` from this repo. `eye_focus.py` imports `cv2` (OpenCV), and `eye_lock.py` also uses `numpy`. Check that project's own README and license for its other requirements. I have not written a one-command installer for it.

## Privacy

- Screenshots and audio you capture are sent to Groq for processing. Do not capture anything you are not allowed to share.
- Your resume and job description are stored in a local settings file on your computer, and `.gitignore` keeps that file out of git.

## Use it responsibly

Many interviews, exams and workplaces ban AI help or require you to disclose it. This app can hide itself from screen sharing, and the eye tracker changes how your eyes look on camera. Using either in a setting where that breaks the rules can cost you an offer or worse. You are responsible for how you use it.

## Credits and license

The dependencies in `package.json` and the file layout closely match the open-source Free Cluely project. If this app started from that code, its license (Apache 2.0) applies to the parts derived from it, and it needs the original license text and credit. I have not confirmed this, so check the source before reusing the code, and open an issue if you can settle it. This repo has no license of its own yet.

This project is not affiliated with or endorsed by Cluely.
