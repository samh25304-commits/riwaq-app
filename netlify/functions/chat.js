export async function handler(event) {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: JSON.stringify({ error: "Method Not Allowed" }) };
  }

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return { statusCode: 500, body: JSON.stringify({ error: "GEMINI_API_KEY غير مضبوط." }) };
    }

    const body = JSON.parse(event.body || "{}");
    const systemPrompt =
      (body.systemPrompt || "").trim() ||
      "أنت مساعد رواق لدعم تمريض الصحة النفسية. أجب بلغة هادئة، واضحة، ومختصرة بالعربية.";

    let contents = [];
    if (Array.isArray(body.messages) && body.messages.length > 0) {
      contents = body.messages
        .filter((m) => m && typeof m.content === "string" && m.content.trim())
        .map((m) => ({
          role: m.role === "assistant" || m.role === "model" ? "model" : "user",
          parts: [{ text: m.content.trim() }]
        }));
    } else if (typeof body.message === "string" && body.message.trim()) {
      contents = [{ role: "user", parts: [{ text: body.message.trim() }] }];
    }

    if (contents.length === 0) {
      return { statusCode: 400, body: JSON.stringify({ error: "الرسالة فارغة." }) };
    }

    const model = "gemini-3.5-flash-lite";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents
      })
    });

    const data = await response.json();
    if (!response.ok) {
      return {
        statusCode: response.status,
        body: JSON.stringify({ error: data?.error?.message || "فشل الاتصال بـ Gemini." })
      };
    }

    const reply =
      data?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || "")
        .join("")
        .trim() || "لم يصل رد واضح.";

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reply })
    };
  } catch (err) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: err?.message || "خطأ داخلي في الخادم." })
    };
  }
}
