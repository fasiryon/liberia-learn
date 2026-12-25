/** True only when the server said the message is saved. */
export async function sendToTeacher(message: { studentId: string; teacherId: string; body: string }): Promise<boolean> {
  try {
    const res = await fetch("/api/guardian/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...message, body: message.body.trim() }) });
    return res.ok;
  } catch { return false; }
}
