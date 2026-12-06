# Moonlet

## Always work in a worktree

Several Claude sessions work on this repo at once, all landing on `main`. Never edit files or commit in the main checkout (`~/Documents/coding/moonlet`). It stays on a clean `main`, and is only used to land finished work.

1. Start every change in its own worktree: `git worktree add -b <branch> .worktrees/<branch> main`, then `ln -s ../../node_modules .worktrees/<branch>/node_modules`. Subagents get `isolation: "worktree"`.
2. Commit on the branch. When it is done and verified, `git rebase main` in the worktree and verify again.
3. Land from the main checkout with `git merge --ff-only <branch>`, then `git push origin main`. If the fast-forward fails because `main` moved, rebase and retry. Never force push.
4. Remove the worktree and branch after landing (`git worktree remove .worktrees/<branch>`, `git branch -d <branch>`).

A subagent in an isolated worktree cannot run git in the main checkout, so the session that spawned it does step 3.

Before moving code between files (splitting `server.js`, `public/main.js` or `public/models.js` into modules), check with other busy moonlet sessions (`ListAgents`), because git cannot carry their in-flight hunks across a move.

## Local server

`.localhost/serve.sh` serves `main` on http://localhost:8790 and restarts when `main` moves, so Addison only sees work once it lands on `main`. Use your own port for test servers.
