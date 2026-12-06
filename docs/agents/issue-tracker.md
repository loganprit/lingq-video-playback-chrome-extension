# Issue tracker: GitHub

Issues and specs live as GitHub issues on `loganprit/lingq-video-playback-chrome-extension`. Use the `gh` CLI from inside the clone, which infers the repo.

- **Publish to the issue tracker** means create a GitHub issue. **Fetch the relevant ticket** means `gh issue view <number> --comments`.
- Labels: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`.
- Close with an explanation: `gh issue close <number> --comment "..."`.
- GitHub shares one number space across issues and PRs, so resolve a bare `#42` with `gh pr view 42`, falling back to `gh issue view 42`.

**PRs as a request surface: no.** External PRs aren't triaged as feature requests.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body; create it with `gh issue create --label wayfinder:map`, and find the open one with `gh issue list --label wayfinder:map --state open`. Its **child** issues are the tickets.

- **Child ticket**: linked to the map as a GitHub sub-issue (`gh api` on the sub-issues endpoint). Where sub-issues aren't enabled, add it to a task list in the map body and put `Part of #<map>` at the top of its body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). A claimed ticket is assigned to the driving dev.
- **Blocking**: GitHub's native issue dependencies. Add an edge with `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric database id (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`), not its `#number` or `node_id`. `issue_dependencies_summary.blocked_by` counts open blockers only. Without dependencies, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Frontier query**: the map's open children, minus any with an open blocker or an assignee; first in map order wins.
- **Claim**: `gh issue edit <n> --add-assignee @me`, the session's first write.
- **Resolve**: `gh issue comment <n> --body "<answer>"`, then `gh issue close <n>`, then append a context pointer (gist + link) to the map's Decisions-so-far.
