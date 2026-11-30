---
name: tag-release
description: Tag and publish the latest push to main as a Sush release, then move main on to the next version. Use when the user says "tag and release", "create a release and tag", "release this push", or that they pushed and want it out. The user has authorized Claude to tag releases without asking each time.
argument-hint: "[commit, default origin/main] [next version, default next minor]"
---

# Tag and release a push

Background (why releasing is just tagging, what the workflows do) is in `.claude/skills/release/SKILL.md`. This skill is the fast path, with scripts for every mechanical step. Run them from the repo root; `S=.claude/skills/tag-release/scripts`.

Arguments: `$ARGUMENTS` (commit to release, next version). Both optional.

## 1. Look at the commit

```sh
bash $S/status.sh [sha]
```

It fetches, then prints the commit, its app version, whether that tag exists, its notes (`UNRELEASED_SUMMARY`, the `UNRELEASED` lines), the commits since the last tag, and its CI/Build runs. Stop and tell the user if:

- the tag already exists (main wasn't moved on after the last release), or
- the working tree is dirty or main has unpushed commits.

## 2. Make the notes ready (only if needed)

The notes ship inside the installers, so they must be right in the commit that gets tagged.

- `UNRELEASED` empty, or missing a user-facing change from the commit list: write the lines (what users can now do, not how it's built), following the existing entries.
- `UNRELEASED_SUMMARY` empty (the usual case): write one line naming the release's two to four headline changes, e.g. "A Figma connector, numbered citations in docs, and a clearer Providers page."

Commit as `v<version> notes`, push, and release that new commit instead. No build or typecheck: a string change.

## 3. Wait for CI and Build

```sh
bash $S/wait-builds.sh <sha>       # run_in_background: true; about 6–10 minutes
```

It polls `gh run list` (so a dropped connection doesn't count as a failure) and exits 0 only when both `CI` and `Build` succeeded. On failure, show the user the failing run (`gh run view <id> --log-failed | tail -50`) and stop: never tag a commit whose CI or Build failed.

## 4. Tag and publish

```sh
bash $S/publish.sh <sha>
```

It checks the commit's version, tags `v<version>`, pushes the tag, waits for `release.yml`, and confirms `latest.json` serves the new version. Tagging is authorized; tell the user the version and summary in the reply.

## 5. Move main to the next version

```sh
git pull --ff-only
python3 -I $S/start_next.py [next]   # default: next minor
git diff --stat                       # 7 files: 5 manifests, Cargo.lock, changelog.ts
git commit -am "Start v<next>" && git push origin main
```

`start_next.py` bumps every version file (and only the `sush` / `sush-core` entries in `Cargo.lock`) and moves `UNRELEASED` and its summary into `RELEASED` under the released version, dated today.

Commits are GPG-signed. If signing fails ("gpg failed to sign the data", pinentry has no tty), the passphrase cache has expired: don't commit unsigned. Leave the changes in the working tree and give the user the one command to run in their terminal (`git commit -am "Start v<next>" && git push origin main`); once they've entered the passphrase, signing works again for a while. Before retrying later, `git fetch` and check whether they already pushed it.

## Gotchas

- zsh reads `$SHA:a…` as a history modifier: write `"${SHA}:path"`.
- `gh run watch` dies on a network timeout and reports failure; check `gh run list` before believing it (the scripts do).
- If the user pushes again while you wait, release what they asked for. "This push" means their latest commit, plus your notes commit on top if one was needed.
