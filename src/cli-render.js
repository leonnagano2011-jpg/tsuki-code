// Turns agent events into terminal output.
import { c, MarkdownStream, Spinner, toolLine, resultLine, diffPreview } from "./ui.js";

export function previewText(p) {
  if (!p) return "";
  if (p.kind === "note") return "    " + c.steel(p.text);
  if (p.kind === "command") return "    " + c.steel(p.command.split("\n").join("\n    "));
  if (p.kind === "new") return c.coal(`    new file · ${p.contents.split("\n").length} lines`);
  return diffPreview(p.old, p.new, p.old.length > 2000 ? 8 : 14);
}

export function createCliRenderer(session) {
  const spinner = new Spinner();
  let md = null;
  let thinkingOpen = false;
  let preparing = false;

  const closeThinking = () => {
    if (thinkingOpen) process.stdout.write("\n\n");
    thinkingOpen = false;
  };

  return {
    spinner,
    emit(e) {
      // The worker's own prose stays out of the transcript; the master summarizes it.
      if (e.agent === "worker" && /^(text_|thinking_|block_stop)/.test(e.type)) return;
      const pad = e.agent === "worker" ? "    " : "";
      switch (e.type) {
        case "waiting":
          spinner.start(e.label);
          break;
        case "route":
          spinner.stop();
          console.log(c.coal(`  ⇢ ${e.label} · ${e.tier} · ${e.reason}`));
          break;
        case "delegate_start":
          spinner.stop();
          console.log(c.coal(`    ↳ worker ${e.label} on it`));
          break;
        case "nudge":
          spinner.stop();
          console.log(c.coal(`  ↻ ${e.label} stopped without doing anything, so Tsuki Code asked it to finish`));
          break;
        case "preview":
          spinner.stop();
          console.log(c.coal("  ▣ preview: ") + c.under(c.steel(e.url)));
          break;
        case "review_start":
          spinner.stop();
          console.log(c.coal(`  ◇ ${e.label} is reviewing ${e.files.length} changed file${e.files.length === 1 ? "" : "s"}`));
          spinner.start("Reviewing");
          break;
        case "review_step":
          spinner.setExtra(e.detail);
          break;
        case "review_result":
          spinner.stop();
          if (e.verdict === "pass") console.log(c.moss(`  ✔ review passed`) + c.coal(` — ${e.summary}`));
          else if (e.verdict === "skipped") console.log(c.coal(`  ◇ ${e.summary}`));
          else {
            const real = e.issues.filter((i) => i.severity !== "low").length;
            console.log(c.flame(`  ! review found ${real} issue${real === 1 ? "" : "s"}${e.last ? "" : " — fixing"}`));
            for (const i of e.issues) console.log(c.coal(`    · ${i.file ? i.file + ": " : ""}${i.problem}`));
          }
          break;
        case "text_start":
          spinner.stop();
          md = new MarkdownStream();
          break;
        case "text_delta":
          md?.push(e.text);
          break;
        case "thinking_start":
          if (session.showThinking) spinner.stop();
          break;
        case "thinking_delta":
          if (!session.showThinking) break;
          spinner.stop();
          if (!thinkingOpen) process.stdout.write(c.coal("  ┊ ") + c.dim(c.italic("thinking ")));
          thinkingOpen = true;
          process.stdout.write(c.dim(c.italic(e.text.replace(/\n/g, "\n  " + c.coal("┊ ")))));
          break;
        case "tool_preparing":
          if (!preparing) spinner.start(`Preparing ${e.label}`);
          preparing = true;
          if (e.chars) spinner.setExtra(`${(e.chars / 1000).toFixed(1)}k chars`);
          break;
        case "block_stop":
          if (md) {
            md.flush();
            md = null;
            process.stdout.write("\n");
          }
          closeThinking();
          break;
        case "fallback":
          spinner.stop();
          console.log(c.coal(`  ↺ ${e.from} ${e.reason ? "couldn't finish" : "declined"}; continuing on ${e.to}`));
          break;
        case "tool_call":
          spinner.stop();
          preparing = false;
          console.log(pad + toolLine(e.label, e.detail));
          break;
        case "tool_result":
          console.log(pad + resultLine(e.summary, e.ok));
          break;
        case "retry":
          spinner.stop();
          console.log(c.coal("  ↻ stream hiccup, retrying…"));
          break;
        case "refusal":
          spinner.stop();
          console.log(c.rust(`  ✖ The model declined this request${e.category ? ` (${e.category})` : ""}.`) + c.coal(" Try rephrasing, or /clear to start fresh."));
          break;
        case "stopped":
          spinner.stop();
          console.log(c.coal("\n  ■ stopped. Tell me what to do differently."));
          break;
        case "idle":
          spinner.stop();
          preparing = false;
          closeThinking();
          break;
      }
    },
  };
}
