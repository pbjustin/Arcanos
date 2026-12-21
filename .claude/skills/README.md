# Claude Code skills

These are copies of the Codex skills in [`.agents/skills/`](../../.agents/skills/), so Claude Code sessions in this repository load the same workflows. The originals in `.agents/skills/` stay the source of truth. Copies do not update on their own: when an original changes, copy its `SKILL.md` here again.

| Copy | Original |
| --- | --- |
| [arcanos-pr-blocker-review](arcanos-pr-blocker-review/SKILL.md) | [.agents/skills/arcanos-pr-blocker-review/SKILL.md](../../.agents/skills/arcanos-pr-blocker-review/SKILL.md) |
| [arcanos-preview-verification](arcanos-preview-verification/SKILL.md) | [.agents/skills/arcanos-preview-verification/SKILL.md](../../.agents/skills/arcanos-preview-verification/SKILL.md) |
| [arcanos-protocol-change](arcanos-protocol-change/SKILL.md) | [.agents/skills/arcanos-protocol-change/SKILL.md](../../.agents/skills/arcanos-protocol-change/SKILL.md) |
| [arcanos-safe-worktree-sync](arcanos-safe-worktree-sync/SKILL.md) | [.agents/skills/arcanos-safe-worktree-sync/SKILL.md](../../.agents/skills/arcanos-safe-worktree-sync/SKILL.md) |
| [arcanos-validation](arcanos-validation/SKILL.md) | [.agents/skills/arcanos-validation/SKILL.md](../../.agents/skills/arcanos-validation/SKILL.md) |

Each `SKILL.md` is byte-identical to its original. The Codex-only `agents/openai.yaml` display metadata is not copied, because Claude Code does not read it. To check the copies are in step:

```sh
for d in .agents/skills/*/; do n=$(basename "$d"); cmp "$d/SKILL.md" ".claude/skills/$n/SKILL.md"; done
```
