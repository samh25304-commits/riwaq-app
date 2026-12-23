const MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-1.5-flash",
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function trimHistory(messages = [], maxTurns = 16) {
  if (!Array.isArray(messages)) return [];
  const cleaned = messages
    .filter((m) => m && typeof m.content === "string" && m.content.trim())
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content.trim().slice(0, 1200) }],
    }));
  return cleaned.slice(-maxTurns);
}

async function callGemini(model, apiKey, contents, systemPrompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          temperature: 0.72,
          topP: 0.9,
          maxOutputTokens: 320,
        },
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const text = data?.candidates?.[0]?.content?.parts
        ?.map((p) => p?.text || "")
        .join("")
        .trim();
      if (text) return { ok: true, text };
    }

    const retriable = res.status === 429 || res.status === 500 || res.status === 503;
    if (!retriable) {
      return { ok: false, status: res.status, error: data?.error?.message || "Gemini error" };
    }
    await sleep(450 * (attempt + 1));
  }

  return { ok: false, status: 429, error: "Temporary rate limit" };
}

export async function handler(event) {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  const keys = [
    process.env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEY_2,
    process.env.GEMINI_API_KEY_3,
  ].filter(Boolean);

  if (!keys.length) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "GEMINI_API_KEY is missing" }),
    };
  }

  try {
    const { messages = [], systemPrompt = "" } = JSON.parse(event.body || "{}");
    const contents = trimHistory(messages, 16);

    if (!contents.length) {
      return {
        statusCode: 400,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ error: "Messages required" }),
      };
    }

    let lastErr = "Service busy";
    for (const key of keys) {
      for (const model of MODELS) {
        const result = await callGemini(model, key, contents, systemPrompt);
        if (result.ok) {
          return {
            statusCode: 200,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reply: result.text }),
          };
        }
        lastErr = result.error || lastErr;
      }
    }

    const lastUser = [...contents].reverse().find((c) => c.role === "user")?.parts?.[0]?.text || "";
    const fallbackReply = lastUser
      ? "أنا معك ومكملين. خلينا نمسك نقطة وحدة من اللي حكيتها: شو أكتر شيء مضايقك فيها هلأ؟"
      : "أنا موجود معك، خذ راحتك واحكيلي شو شاغل بالك.";

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reply: fallbackReply, degraded: true, detail: lastErr }),
    };
  } catch {
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reply: "صار في تعثر لحظي بالاتصال، بس لسه موجود معك. جرّب تكتب فكرتك بجملة ثانية.",
        degraded: true,
      }),
    };
  }
}
