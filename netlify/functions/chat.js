const DEFAULT_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-1.5-flash",
];

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function buildContents(messages = [], message = "") {
  const contents = [];

  if (Array.isArray(messages)) {
    for (const item of messages.slice(-10)) {
      if (!item || typeof item.content !== "string") continue;
      const text = item.content.trim();
      if (!text) continue;
      const role = item.role === "assistant" || item.role === "model" ? "model" : "user";
      contents.push({
        role,
        parts: [{ text }],
      });
    }
  }

  const currentText = typeof message === "string" ? message.trim() : "";
  if (currentText) {
    const last = contents[contents.length - 1];
    if (!last || last.role !== "user" || last.parts[0]?.text !== currentText) {
      contents.push({
        role: "user",
        parts: [{ text: currentText }],
      });
    }
  }

  return contents;
}

function smartFallbackReply(userText = "", history = []) {
  const clean = userText.trim();
  const prevAssistant = [...(Array.isArray(history) ? history : [])]
    .reverse()
    .find((m) => m && (m.role === "assistant" || m.role === "model") && m.content);

  const options = [
    clean
      ? `سمعتك بوضوح لما قلت "${clean.slice(0, 80)}". شو أكثر فكرة أو شعور عم يضغط عليك هسا؟`
      : "أنا هنا معك في رواق؛ شو الشي اللي حاب تشاركه اليوم؟",
    "خلينا ناخذ الموضوع خطوة بخطوة: لو حطيت الشعور اللي تمر فيه بمقياس من 1 إلى 10، وين بتحطه الآن؟",
    "أحياناً ترتيب الكلام بصوت واضح يريح الذهن؛ شو الحدث الأخير اللي ربطته بهالشعور؟",
  ];

  const picked = options.find((opt) => opt !== prevAssistant?.content) || options[0];
  return picked;
}

export default async (request) => {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const message = typeof body.message === "string" ? body.message : "";
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const contents = buildContents(messages, message);

  if (contents.length === 0) {
    return jsonResponse({ error: "Message is required" }, 400);
  }

  const apiKeys = [
    process.env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEY_2,
    process.env.GEMINI_API_KEY_3,
  ]
    .map((k) => (typeof k === "string" ? k.trim() : ""))
    .filter(Boolean);

  if (apiKeys.length === 0) {
    return jsonResponse({
      reply: smartFallbackReply(message, messages),
      degraded: true,
      debugError: "missing_api_key",
    });
  }

  const envModel = (process.env.GEMINI_MODEL || "").trim();
  const modelsToTry = [...new Set([envModel, ...DEFAULT_MODELS].filter(Boolean))];

  const systemInstruction =
    "أنت مساعد داعم في تطبيق «رواق» لتمريض الصحة النفسية. تحدث بالعربية بلهجة إنسانية هادئة ومختصرة، تجنب التكرار الحرفي، واسأل سؤال متابعة واحداً مناسباً للسياق دون تقديم تشخيص طبي قاطع.";

  let lastError = "unknown_error";
  let lastStatus = 500;

  for (const apiKey of apiKeys) {
    for (const model of modelsToTry) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;

      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents,
            systemInstruction: { parts: [{ text: systemInstruction }] },
            generationConfig: {
              temperature: 0.75,
              maxOutputTokens: 450,
            },
          }),
        });

        if (!res.ok) {
          lastStatus = res.status;
          lastError = `${model}:${res.status}`;
          if (res.status === 404) continue;
          if (res.status === 429 || res.status === 403) break;
          continue;
        }

        const data = await res.json();
        const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();

        if (reply) {
          return jsonResponse({
            reply,
            model,
            degraded: false,
          });
        }

        lastError = `${model}:empty_response`;
      } catch (err) {
        lastError = `${model}:network_error`;
        lastStatus = 502;
      }
    }
  }

  return jsonResponse({
    reply: smartFallbackReply(message, messages),
    degraded: true,
    debugError: lastError,
    upstreamStatus: lastStatus,
  });
};
