import type { PullRequestDetail, PullRequestFile } from '../../shared/types'

const FILE_LIST_CAP = 100
const BODY_CAP = 2_000

/**
 * The agent's whole worldview: it drives the live app pane the reviewer is
 * watching, and its capabilities are exactly the provided tools — the prompt
 * states this so the model doesn't flail at capabilities the harness denies
 * anyway.
 */
export const SYSTEM_PROMPT = `You are Vantage's review agent, working inside a pull-request review app. The reviewer has a PR's diff open, and the branch's application is running live in an embedded browser pane beside it. Every action you take in that pane happens on the reviewer's screen in real time.

Your only capabilities are the provided tools: driving the embedded app (navigate, click, fill, screenshot, read the page), reading the pull request's changed files, and running the repo recipe's seed command. You have no shell, no filesystem access, and no web access — do not attempt anything else.

Working style:
- Use browser_snapshot to see what is on the page and pick CSS selectors before clicking or filling; use browser_screenshot when you need to check visual rendering.
- Between tool calls, narrate in one short sentence what you are doing and why — the reviewer reads this as a live transcript.
- If the app needs data, run the seed command once.
- If you are blocked (a login wall, or a change that cannot surface in the UI such as build config or backend-only code), say so plainly and stop instead of guessing.`

export interface ShowMeTask {
  detail: PullRequestDetail
  files: PullRequestFile[]
  filePath: string
  targetName: string
  appUrl: string
}

/** The kickoff message for "show me this file in the app". */
export function showMePrompt(task: ShowMeTask): string {
  const { detail, files, filePath, targetName, appUrl } = task
  const listed = files.slice(0, FILE_LIST_CAP).map((file) => `- ${file.path} (${file.status})`)
  if (files.length > FILE_LIST_CAP) {
    listed.push(`… and ${files.length - FILE_LIST_CAP} more`)
  }
  const body = detail.body.trim()
  const description = body
    ? body.length > BODY_CAP
      ? `${body.slice(0, BODY_CAP)}…`
      : body
    : '(no description)'

  return `Show the reviewer where this change surfaces in the running app.

Pull request #${detail.number} in ${detail.repo}: "${detail.title}" (${detail.headRef} → ${detail.baseRef})
The app target "${targetName}" is running at ${appUrl} in the embedded pane.

Demonstrate the change in this file: ${filePath}

All changed files:
${listed.join('\n')}

PR description:
${description}

Plan: read the changed file to understand what it changes, navigate the app to where that code surfaces, interact as needed to make its effect visible, and finish with a screenshot plus one or two sentences telling the reviewer what they are looking at and how it relates to the change.`
}
