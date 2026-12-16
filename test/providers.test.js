// Checks which URL, headers and body each provider sends. No network, no keys: fetch is stubbed.
const test = require("node:test");
const assert = require("node:assert");

function load(env) {
    for (const k of ["ANSWER_PROVIDER", "GROQ_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_MODEL", "GEMINI_MODEL"]) delete process.env[k];
    Object.assign(process.env, env);
    delete require.cache[require.resolve("../dist-electron/LLMHelper.js")];
    const { LLMHelper } = require("../dist-electron/LLMHelper.js");
    return new LLMHelper(env.GROQ_API_KEY || "");
}

function stub(reply) {
    const calls = [];
    global.fetch = async (url, init) => {
        calls.push({ url, init, body: JSON.parse(init.body) });
        return { ok: true, json: async () => reply, text: async () => "" };
    };
    return calls;
}

test("groq is the default and needs a key", () => {
    assert.throws(() => load({}), /GROQ_API_KEY/);
});

test("groq sends a bearer key to the groq url", async () => {
    const llm = load({ GROQ_API_KEY: "k1" });
    const calls = stub({ choices: [{ message: { content: "hi" } }] });
    assert.strictEqual(await llm.ask("q"), "hi");
    assert.match(calls[0].url, /api\.groq\.com/);
    assert.strictEqual(calls[0].init.headers.Authorization, "Bearer k1");
});

test("gemini keeps the key out of the url and sends images as inlineData", async () => {
    const llm = load({ ANSWER_PROVIDER: "gemini", GEMINI_API_KEY: "g1" });
    const calls = stub({ candidates: [{ content: { parts: [{ text: "a" }, { text: "b" }] } }] });
    assert.strictEqual(await llm.ask("q", ["AAAA"]), "ab");
    assert.ok(!calls[0].url.includes("g1"));
    assert.strictEqual(calls[0].init.headers["x-goog-api-key"], "g1");
    assert.strictEqual(calls[0].body.contents[0].parts[1].inlineData.data, "AAAA");
});

test("gemini without a key says where to get one", async () => {
    const llm = load({ ANSWER_PROVIDER: "gemini" });
    await assert.rejects(llm.ask("q"), /aistudio\.google\.com/);
});

test("openai provider honours a custom base url and needs no key for local servers", async () => {
    const llm = load({ ANSWER_PROVIDER: "openai", OPENAI_BASE_URL: "http://localhost:11434/v1/", OPENAI_MODEL: "llama3" });
    const calls = stub({ choices: [{ message: { content: "ok" } }] });
    assert.strictEqual(await llm.ask("q"), "ok");
    assert.strictEqual(calls[0].url, "http://localhost:11434/v1/chat/completions");
    assert.strictEqual(calls[0].body.model, "llama3");
    assert.strictEqual(calls[0].init.headers.Authorization, undefined);
});

test("voice without a groq key fails with a clear message", async () => {
    const llm = load({ ANSWER_PROVIDER: "gemini", GEMINI_API_KEY: "g1" });
    await assert.rejects(llm.transcribe(Buffer.from("x"), "webm"), /GROQ_API_KEY/);
});
