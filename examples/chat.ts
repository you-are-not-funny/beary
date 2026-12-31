import { App, Button, Col, Row, ScrollView, Text, TextInput, type Node, type Size } from "../src/index.ts";

export function createChat() {
  const servers = ["B", "G", "R", "JS"];
  const channels = ["general", "announcements", "gpu-dev", "showcase", "random"];
  const messages: Record<string, { who: string; text: string }[]> = {
    general: [
      { who: "Beary", text: "Welcome to Beary UI!" },
      { who: "Beary", text: "Real TrueType text, anti-aliased boxes, scrolling and text editing, all on Bun + SDL3." },
    ],
    announcements: [{ who: "Beary", text: "Beary 0.2 is live." }],
    "gpu-dev": [{ who: "Beary", text: "Custom shaders run through mgpu. Try: bun run shaders" }],
    showcase: [{ who: "Beary", text: "Zero Electron. Zero Rust." }],
    random: [{ who: "Beary", text: "Type below and press Enter to send a message." }],
  };
  let server = 0, channel = "general", draft = "", menu = false;

  const send = () => {
    if (!draft.trim()) return;
    messages[channel]!.push({ who: "You", text: draft.trim() });
    draft = "";
  };

  return function view({ width }: Size = { width: 1024, height: 640 }): Node {
    // Narrow windows show one pane at a time: the channel list or the chat.
    const narrow = width < 600, sidebars = !narrow || menu;
    return Row({},
      sidebars && Col({ width: 72, padding: 12, gap: 10, bg: "#1e1f22" },
        ...servers.map((s, i) => Button(s, {
          height: 48, size: 16, radius: server === i ? 16 : 24,
          bg: server === i ? "#5865f2" : "#313338", hoverBg: "#5865f2",
          onClick: () => { server = i; },
        }))),
      sidebars && Col({ width: narrow ? undefined : width < 800 ? 180 : 240, grow: narrow ? 1 : 0, padding: [12, 8], gap: 4, bg: "#2b2d31" },
        ...channels.map((c) => Row({
          id: c, height: 34, radius: 6, padding: [0, 10], align: "center",
          bg: channel === c ? "#404249" : undefined, hoverBg: channel === c ? "#404249" : "#35373c",
          onClick: () => { channel = c; draft = ""; menu = false; },
        }, Text(`#  ${c}`, { size: 15, color: channel === c ? "#f2f3f5" : "#949ba4" })))),
      !(narrow && menu) && Col({ grow: 1, bg: "#313338" },
        Row({ height: 48, padding: [0, 16], gap: 12, align: "center", shadow: { color: "#00000060", blur: 4, y: 2 }, bg: "#313338" },
          narrow && Button("Menu", { onClick: () => { menu = true; } }),
          Text(`#  ${channel}`, { size: 16, color: "#f2f3f5" })),
        ScrollView({ id: `feed-${channel}`, grow: 1, padding: 16, gap: 14, stickToBottom: true },
          ...messages[channel]!.map((m) => Col({ gap: 2 },
            Text(m.who, { size: 14, color: m.who === "You" ? "#23a55a" : "#8ea1ff" }),
            Text(m.text, { size: 15, wrap: true })))),
        Row({ padding: [12, 16], gap: 8 },
          TextInput({
            id: "draft", grow: 1, minWidth: 80, value: draft, size: 15, autoFocus: true, radius: 8, bg: "#383a40",
            multiline: true, placeholder: `Message #${channel}`, onChange: (v) => { draft = v; }, onSubmit: send,
          }),
          Button("Send", { onClick: send }))));
  };
}

if (import.meta.main) await new App({ title: "Beary UI", minWidth: 360, minHeight: 320 }).run(createChat());
