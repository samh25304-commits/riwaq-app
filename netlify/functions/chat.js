const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function trimHistory(messages = [], maxTurns = 14) {
  if (!Array.isArray(messages)) return [];
  const cleaned = messages
    .filter((m) => m && typeof m.content === "string" && m.content.trim())
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content.trim().slice(0, 1000) }],
    }));
  return cleaned.slice(-maxTurns);
}

function smartFallbackReply(lastUserText = "", turnCount = 0) {
  const t = lastUserText.trim();
  const lower = t.toLowerCase();

  if (lower.includes("اهلي") || lower.includes("أهلي") || lower.includes("عيلتي")) {
    const opts = [
      "زعل الأهل بيكون تقيل لأنك بتحس بالمسافة مع أقرب ناس. شو الموقف المحدد اللي صار معهم اليوم؟",
      "مفهوم إنك تحس بحساسية تجاه أهلك. لو بدك تختار تفصيل واحد: هل المشكلة في طريقة الكلام ولا في قرار فرضوه عليك؟",
    ];
    return opts[turnCount % opts.length];
  }

  if (lower.includes("تعيد") || lower.includes("نفس الكلام") || lower.includes("ببغاء")) {
    return "معك حق، وهاد تقصير مني إنك حسّيت بتكرار. خلينا نرجع لموضوعك: شو أكتر شيء شاغل بالك هلأ مع أهلك أو بدراستك؟";
  }

  const pool = [
    "واضح إن الموضوع مضايقك ومحتاج مساحة تتفرغ فيها. شو أكتر فكرة عم ترجع ببالك هاللحظة؟",
    "خلينا نهدّي الصورة شوي: لو حكيتلي شو صار قبل ما يبلش هالشعور، بنقدر نفهمه أوضح.",
    "مقدّر صراحتك. في هاللحظة، شو اللي بيريحك أكتر: تفضفض أكتر، ولا نرتّب خطوة صغيرة لليوم؟",
    "شعورك منطقي وما في داعي تستعجل. شو الجزء اللي عم يحسسك إنك مش مسموع؟",
  ];
  return pool[turnCount % pool.length];
}

async function callGemini(model, apiKey, contents, systemPrompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          temperature: 0.78,
          topP: 0.92,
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

    const msg = data?.error?.message || `HTTP ${res.status}`;
    const retriable = res.status === 429 || res.status === 500 || res.status === 503;
    if (!retriable) {
      return { ok: false, status: res.status, error: msg };
    }
    await sleep(400 * (attempt + 1));
  }

  return { ok: false, status: 429, error: "Rate limited" };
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

  const models = [
    process.env.GEMINI_MODEL,
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
  ].filter(Boolean);

  try {
    const { messages = [], systemPrompt = "" } = JSON.parse(event.body || "{}");
    const contents = trimHistory(messages, 14);
    const lastUser = [...contents].reverse().find((c) => c.role === "user")?.parts?.[0]?.text || "";

    if (!keys.length) {
      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reply: smartFallbackReply(lastUser, contents.length),
          degraded: true,
          debugError: "GEMINI_API_KEY missing in Netlify env",
        }),
      };
    }

    let lastErr = "Unknown error";
    for (const key of keys) {
      for (const model of models) {
        const result = await callGemini(model, key, contents, systemPrompt);
        if (result.ok) {
          return {
            statusCode: 200,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reply: result.text, model }),
          };
        }
        lastErr = `${model}: ${result.error}`;
      }
    }

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reply: smartFallbackReply(lastUser, contents.length),
        degraded: true,
        debugError: lastErr,
      }),
    };
  } catch (err) {
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reply: smartFallbackReply("", 1),
        degraded: true,
        debugError: err?.message || "Invalid request",
      }),
    };
  }
}
