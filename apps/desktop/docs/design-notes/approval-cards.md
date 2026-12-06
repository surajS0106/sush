# Cowork Approval Cards — Design Notes

Last updated: 2026-12-06

## What changed

### 2026-12-06
- Every Cowork approval card now shows a label saying what the call does: Only looks, Changes files, Deletes, or Risky. Hovering the label explains it (`ActionKindBadge` and `KINDS`, `src/components/tool-approval-card.tsx:234`). The label sits beside the question; a long title wraps beside it.
- `WorkspaceApprovalCard` takes an optional `kind` prop. `WorkspacePart` passes `actionKind(part.toolName, input)` (`src/components/tool-parts.tsx`).
- New classifier `src/lib/action-kind.ts`. File tools map directly: reads look, `fs_delete` deletes, and other writes and git tools change. `shell_run` commands go through `commandKind`, which splits the command outside quotes on `;`, `&`, `|` and newlines. It looks past `VAR=` prefixes and wrappers (`xargs`, `env`, `nohup`, ...) and takes the most serious kind among the parts. It reads git, gh, find, sed, npm/bun/cargo and docker subcommands, plus PowerShell cmdlets.
- Changelog entry under `UNRELEASED` (`src/lib/changelog.ts`).

## Why

An approval card used to show the command and where it runs, but not what it does. With commands like `git checkout -- .` or `find . -delete`, people had to read shell to know what they were allowing, and a routine `git status` card looked the same as a deleting one. The label speeds up approving the common, harmless case and slows it down for the destructive one.

The label only helps people read the card. It is not a permission rule. Whether a call asks is still decided in Rust (`sush_core::workspace::tools::approval` and `destructive`), and nothing in the UI changes that. Because of this, the classifier sits in the UI. Carrying a field from Rust would mean changing the run `Op`s, `applyOp` and shared-session redaction for a label. The cost is a second, looser copy of the destructive patterns in TypeScript. When it's unsure, it labels a command as more serious, which keeps the cost low: a part counts as only looking only when its program is a known reader. Command substitution (`$(...)`, backticks) or output written to a file (other than `/dev/null`) makes the whole command count as changing files.

"Risky" is separate from "Deletes" because `sudo`, `dd` and a download piped into a shell are dangerous in a different way: they can reach beyond the folder, while Deletes stays inside it.

## What makes it stand out

- The obvious version labels by tool name alone: every `shell_run` would be "Runs a command". This one labels the command itself, so `git log` and `git reset --hard` get different labels on the same card type.
- It errs toward the more serious label on purpose: unknown programs, substitutions and redirects never get "Only looks", so the label never understates a call.
- It understands compound commands: `cd src && rm -rf build` is labeled Deletes, and `ls | xargs rm` looks through `xargs` to `rm`.
- Quote-aware: `grep "a|b" file` stays one command and counts as only looking.
- It covers Windows: `Remove-Item`, `del`, `rd`, `Get-ChildItem` and `.exe` suffixes are recognised, matching PowerShell as the Windows shell.
- Every label explains itself on hover, and its color comes with an icon (eye, pencil, trash, shield), so the meaning doesn't rely on color alone.
