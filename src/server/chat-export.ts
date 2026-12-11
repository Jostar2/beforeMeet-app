// AI 대화 내보내기 JSON → 읽을 수 있는 대화 텍스트. 순수 함수. 쓰는 곳: POST /api/parse (team 요금제)
// 알아보는 형태: ChatGPT conversations.json(mapping), Claude 내보내기(chat_messages), 일반 [{role, content}] / {messages:[…]}.

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

const MAX_TEXT_DEPTH = 24;

function textOf(content: unknown, depth = 0): string {
  if (depth > MAX_TEXT_DEPTH) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((item) => textOf(item, depth + 1)).filter(Boolean).join("\n");
  if (isObj(content)) {
    if (typeof content.text === "string" && content.text.trim()) return content.text;
    if (Array.isArray(content.parts)) return textOf(content.parts, depth + 1);
    if (content.content !== undefined) return textOf(content.content, depth + 1);
  }
  return "";
}

interface Turn { role: string; text: string }

function fromMessages(list: unknown[]): Turn[] {
  const turns: Turn[] = [];
  for (const m of list) {
    if (!isObj(m)) continue;
    const role = typeof m.role === "string" ? m.role : typeof m.sender === "string" ? m.sender : isObj(m.author) && typeof m.author.role === "string" ? m.author.role : null;
    if (!role) continue;
    const text = textOf(m.text).trim() || textOf(m.content).trim();
    if (text) turns.push({ role, text });
  }
  return turns;
}

function conversation(c: unknown): { title: string | null; turns: Turn[] } | null {
  if (!isObj(c)) return null;
  const title = typeof c.title === "string" ? c.title : typeof c.name === "string" ? c.name : null;
  if (isObj(c.mapping)) {
    const nodes = Object.values(c.mapping).filter(isObj).map((n) => n.message).filter(isObj);
    nodes.sort((a, b) => (Number(a.create_time) || 0) - (Number(b.create_time) || 0));
    return { title, turns: fromMessages(nodes).filter((t) => t.role !== "system") };
  }
  if (Array.isArray(c.chat_messages)) return { title, turns: fromMessages(c.chat_messages) };
  if (Array.isArray(c.messages)) return { title, turns: fromMessages(c.messages) };
  return null;
}

/** 알아보지 못하면 null. */
export function chatExportToText(raw: string): string | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  let convs: { title: string | null; turns: Turn[] }[] = [];
  if (Array.isArray(data)) {
    const direct = fromMessages(data);
    if (direct.length > 0 && direct.length === data.length) convs = [{ title: null, turns: direct }];
    else convs = data.map(conversation).filter((c): c is NonNullable<typeof c> => c !== null);
  } else {
    const one = conversation(data);
    if (one) convs = [one];
  }
  convs = convs.filter((c) => c.turns.length > 0);
  if (convs.length === 0) return null;
  return convs
    .map((c) => [c.title ? `# ${c.title}` : null, ...c.turns.map((t) => `${t.role}: ${t.text}`)].filter(Boolean).join("\n\n"))
    .join("\n\n---\n\n");
}
