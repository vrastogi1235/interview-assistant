# Setup guide for an AI assistant

If you are an AI assistant (Claude, ChatGPT, Gemini or another) and a user pasted this repo link and asked you to set it up, follow this file. The user does not need Claude Code. Walk them through it one step at a time and wait for them to confirm each step. Do not ask them to paste an API key into the chat; they put it in a file on their own computer.

This app is a Windows desktop overlay. It was built and tested on Windows only.

## Step 1: ask which model should write the answers

Ask the user exactly this, and let them pick one:

> How do you want to connect the model that writes your answers?
> 1. **Groq** (free, easiest). Free key, no card. Also does voice. Recommended.
> 2. **Gemini** (free). Free key from Google AI Studio.
> 3. **A local or other free model** (Ollama on your PC, or OpenRouter free models).
> 4. **OpenAI API** (paid). ChatGPT Plus does not include API access, so an API key with billing is needed.
> 5. **Claude** (paid). Uses the Claude Code command line tool signed in to a Claude plan. The Claude Desktop chat app cannot be used for this.

Tell them honestly: a ChatGPT, Claude or Gemini chat subscription is not an API key. Only the options above work with this app.

Voice questions are always transcribed by Groq. If they pick anything other than Groq, tell them voice needs the free Groq key too, and typed and screenshot answers work without it.

## Step 2: install the tools

1. Install Node.js 20 or newer from https://nodejs.org.
2. Download this repo: green Code button, then Download ZIP, and unzip it. Or run `git clone <this repo link>`.
3. Open PowerShell in the repo folder and run:

```powershell
npm install
node node_modules/electron/install.js
```

The second command downloads the Electron program. It is needed because newer npm versions can skip install scripts.

## Step 3: get the key for their choice

| Choice | Where to get it | `.env` lines |
|---|---|---|
| Groq | https://console.groq.com/keys | `GROQ_API_KEY=...` |
| Gemini | https://aistudio.google.com/apikey | `ANSWER_PROVIDER=gemini`, `GEMINI_API_KEY=...` (add `GROQ_API_KEY=...` for voice) |
| Ollama (local, free) | Install from https://ollama.com and run `ollama pull llama3.2` | `ANSWER_PROVIDER=openai`, `OPENAI_BASE_URL=http://localhost:11434/v1`, `OPENAI_MODEL=llama3.2` |
| OpenRouter free models | https://openrouter.ai/keys | `ANSWER_PROVIDER=openai`, `OPENAI_BASE_URL=https://openrouter.ai/api/v1`, `OPENAI_API_KEY=...`, `OPENAI_MODEL=<a model whose name ends in :free>` |
| OpenAI | https://platform.openai.com/api-keys | `ANSWER_PROVIDER=openai`, `OPENAI_API_KEY=...` |
| Claude | Install Claude Code, run `claude auth login` | `ANSWER_PROVIDER=claude` (and `GROQ_API_KEY=...` for voice and as a fallback) |

Local and some free models cannot read screenshots. If screenshot answers fail, pick a model that accepts images, or use Groq or Gemini.

## Step 4: create the `.env` file

In the repo folder, copy `.env.example` to `.env` and replace the placeholder lines with the ones from the table. The user types the key into that file themselves. `.env` is ignored by git, so it is never uploaded.

## Step 5: run it

```powershell
npm start
```

The overlay appears on screen. Open settings in the app to add a resume and job description, which makes answers fit the user.

## If something fails

- `GROQ_API_KEY not found`: the `.env` file is missing or in the wrong folder. It must sit next to `package.json`.
- `Electron failed to install correctly`: run `node node_modules/electron/install.js` again.
- Answers say API error 401: the key is wrong or has extra spaces.
- Gemini or Groq error 429: the free limit was reached. Wait a minute or switch provider.
- Eye tracker not working: it is an optional, rough part. See the README.

Tell the user about the responsible-use note in the README before they use it in an interview.
