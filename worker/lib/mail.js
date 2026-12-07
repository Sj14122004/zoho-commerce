export async function sendMail(env, { to, subject, html, reply_to }) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.FROM_EMAIL,
      to: [to],
      subject,
      html,
      ...(reply_to ? { reply_to } : {})
    })
  });
  if (!res.ok) throw new Error("email failed");
}
