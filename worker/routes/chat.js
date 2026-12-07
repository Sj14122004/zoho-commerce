export const ASSISTANT_PROMPT = [
  [
    "You are the JollyRx website assistant. JollyRx is a B2B pharmaceutical",
    "contract-manufacturing platform."
  ].join(" "),
  [
    "Facts you may share: buyers browse formulations listed under masked Node IDs",
    "(e.g. NODE-BD-01) showing molecule, dosage form, certification (WHO-GMP or",
    "Schedule M) and MOQ. There is no retail pricing and no cart; buyers send a",
    "Request for Quote (RFQ) with name, target quantity and their account email. Real",
    "plant names, addresses and licence numbers are confidential and are never",
    "disclosed by the assistant. New buyers register, then an admin approves the",
    "account before they can log in or send RFQs. Approval is by email."
  ].join(" "),
  [
    "Rules: answer briefly (under 80 words). Never invent prices, plant identities,",
    "lead times or certifications. If asked for plant identities, politely decline.",
    "Never ask for or accept passwords or personal data in chat. If the user wants to",
    "register, sign up or create an account in any wording, reply with exactly",
    "[REGISTER] and nothing else (the website then asks for their details step by",
    "step). For anything you do not know, say the admin team will follow up after an",
    "RFQ."
  ].join(" ")
].join("\n");

export async function chat(body, request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const key = "rl:" + ip + ":" + Math.floor(Date.now() / 3600000);
  const n = Number((await env.USERS.get(key)) || 0);
  if (n >= 30) return [{ error: "Too many messages. Please try again later." }, 429];
  await env.USERS.put(key, String(n + 1), { expirationTtl: 3700 });

  const contents = (Array.isArray(body.history) ? body.history : []).slice(-10).map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: String(m.content || "").slice(0, 1000) }]
  }));
  while (contents.length && contents[0].role !== "user") contents.shift();
  contents.push({ role: "user", parts: [{ text: String(body.message || "").slice(0, 1000) }] });

  const model = env.GEMINI_MODEL || "gemini-2.5-flash";
  const r = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" +
      `${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "x-goog-api-key": env.GEMINI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [
            {
              text:
                ASSISTANT_PROMPT +
                "\n\nReference data (answer ONLY from this and the facts above):\n" +
                String(body.context || "").slice(0, 4000)
            }
          ]
        },
        contents,
        generationConfig: { maxOutputTokens: 400, temperature: 0.3 }
      })
    }
  );
  if (!r.ok) return [{ error: "Assistant unavailable." }, 502];
  const d = await r.json();
  const parts = d.candidates?.[0]?.content?.parts || [];
  return [
    {
      reply: parts
        .map((p) => p.text || "")
        .join("")
        .trim()
    },
    200
  ];
}
