# Workspace: projects, code and Claude

The workspace puts a project's code, terminals and notes on one screen, on a computer, an iPad or a phone. Claude working in a project gets your notes for it, remembers what it learned, and can work on its to-dos.

## Set it up

It works through the terminal on your server. On the plain Linux install (not Docker), run this on the server:

```bash
sudo nodaro-server terminal-setup yourname
```

It makes the user if needed, installs the SSH server, tmux, git, `gh` and Claude Code, sets the terminal's password and restarts Nodaro. It asks before each step. [[Terminal in the app]] explains every step.

Then open **Workspace** in the sidebar. Until everything is ready, it shows a checklist of what's done and what's left, with the command for each missing piece and a **Check again** button. After that, the checklist is in each project's menu (**⋯ › Setup checklist**). If you don't want the workspace, choose **Hide Workspace from the sidebar** on the checklist. *Settings › Advanced › Workspace* brings it back.

## Open it

- **Workspace** in the sidebar,
- *Settings › Advanced › Workspace › Open the workspace*, or
- **Workspace** in the command list (⌘K).

It asks for the terminal's password. With **Remember this device** ticked, that device opens it without the password for 30 days from its last use:

- In the iPhone and iPad app, the unlock sits in the Keychain behind Face ID, so opening takes a glance.
- In a browser, it's kept for that browser. Leave the box unticked on a shared computer.
- On the server, only that device's own key can use the unlock.
- **Lock**, a new terminal password, or *Settings › Advanced › Workspace › Forget* ends it.

Without the box ticked, it stays open while you use it (up to 12 hours, or 2 hours idle).

Closing the workspace only hides it. Your tabs stay as they were, even after the app restarts. Terminal tabs are tmux sessions on the server: when the connection drops (the phone sleeps, you switch networks, you close the app), the tab reconnects to the same session as soon as the app is back. A tab ends only when you `exit` its shell.

## After setup

- Sign in to Claude once: run `claude` in a terminal tab. Or tap *Sign in* on the warning
  at the top of the Workspace (also under ⋯ › *Claude’s sign-in…*): open claude.ai, approve, paste the code.
- To clone private GitHub repositories, sign in to GitHub: `gh auth login`.
- To push and pull, use **Connect GitHub** in a project's Git tab. It signs in the computer that project is on, so a project on your Mac needs it once there too. On another computer the sign-in is kept in the GitHub CLI's own file, readable only by your user, because SSH usually can't open a Mac's Keychain.

## Make a project

Choose **New project…** at the top. Then give it:

- **Clone from GitHub**: `owner/repository` or any git address. Leave it empty to use a folder that's already there.
- **Folder on the server**: by default `~/projects/<name>`. Folders already in `~/projects` are suggested.
- **Its notes**: a folder of notes, or a new one named after the project, inside a **Workspace** folder that holds every project's notes. Projects made before that are moved into it once.

Making the project also:

- adds a note called **"<project> – memory"**. Claude gets what's under **Always true** (rules, traps, where things are; at most 4,000 characters) at the start of every session. What was done and decided goes in the diary below it, which Claude looks things up in. A memory note without that heading works too: Claude then gets its newest entries. Once the diary is long, Claude suggests a first text for *Always true*, and a tidy-up now and then, under the to-do it's working on and in the project's *Notes*. You read it, then *Add* or *No thanks*. **Tidy up memory** in *Notes* asks for one at any time.
- gives Claude a key of its own. The key sees only this project's notes folder, and Claude can work on that folder's to-dos and write notes in it. You can find it in Settings › AI apps as "Claude – <project>". The key is saved in `~/.config/nodaro` on the server, never in the repository.
- adds Nodaro to Claude Code's tools, for this folder only.
- adds a start-up hook to `.claude/settings.local.json`, which git is told to ignore. It hands Claude its context as each session starts: your #ai-context notes, the project's memory, its Ready for AI to-dos and notes edited in the last day.

If Claude Code wasn't installed yet, install it, then choose **⋯ › Connect AI to its notes again**.

### A project in several repositories

When a project is split up, for example into a frontend and a backend, choose **⋯ › Edit project › Repositories** and add the others: clone one, or give the folder of one that's already there. They must be on the project's own computer.

- Terminals and Claude start in the main repository, and Claude may work in the others too. A terminal where Claude was already running needs a new Claude session first.
- **Files** and **Git** get a list at the top to choose the repository you see.
- When an Automation finishes a to-do, each repository it changed gets its own commit, linked under the to-do. One setting (**When an AI to-do is done**) covers them all.
- **Review changes**, under a finished to-do (also in its menu, in *Jobs* and in *Tasks › AI*), shows what its commits changed, at any time. Tap a line to write what should be different there; all your comments go back to the AI as one follow-up. It asks for the Workspace's password.
- To look before Nodaro pushes anything, turn on **Wait for my review before pushing** in *Edit project*. Commits are then made in the project's folder only, and *Review changes* has an **Approve and push** button. Git pushes a branch in order, so earlier commits that still wait go along; they're listed first. A to-do with a branch of its own gets its pull request when you approve. (An AI that may run commands is told not to push by itself, but nothing stops it from doing so.)
- Changes that were in the folder before a run aren't mixed into its commit. The half-done work of a to-do that was cut off, or that waits for your answer, goes in when that to-do is finished; Nodaro doesn't ask you about it. Other changes, such as your own, are named under a to-do once. To have Nodaro commit and push those too, in a commit of their own, turn on **Commit other changes too** in *Edit project*. It leaves out anything that may hold secrets or that an unfinished to-do touched, and commits nothing extra when the project's typecheck fails with them.
- Taking a repository out of the project leaves its folder where it is.

## Using it

- **Files**: open a folder, or search for a file by name. Files open in tabs where you can edit and save them (⌘S). If a file changed on the server since you opened it, for example because Claude edited it, saving is refused, so nothing gets overwritten.
- **Terminals**: **+** opens a terminal, or a terminal with Claude or Codex already running. Each tab is a tmux session on the server, so it keeps running when you close the app or your phone sleeps. **+** also lists the sessions still running, so you can go back to them.
- **To Claude** (or *To Codex*): the robot button types a reference into the terminal running it:
  - next to a file or folder: `@path`
  - in an open file: the file, or the lines you selected (`@path#L12-30`)
  - next to a note: the note
  Then finish the sentence, for example "…fix the bug in here".
- **Git**: the branch, what changed (tap a file to see its diff), and links to the repository and its pull request.
- **Notes**: the project's memory, its context notes and its other notes. You can make a new note, open one (**Back to the workspace** returns you), or:
  - **Work on its Ready for AI to-dos**: Claude claims, does and completes them.
  - **Save to memory**: Claude adds what it learned in this session to the memory note.

## Run and preview

See a website, a browser game or plain HTML files beside their code. Open a project and tap **▶ Preview** at the right end of the tab bar (on a phone: the project's **⋯ › Run and preview**, from any section). It's in the **+** menu too.

1. **How it's run.** Nodaro looks in the folder and suggests a command, from `package.json`, a Makefile and so on. Check it and its port, then **Save**. Leave the port empty to use the one the command's output names. A folder with an `index.html` needs no command: choose *Plain HTML files*.
2. **Run.** The page shows as soon as something answers on the port. Live reload works. The project goes on running when you close Nodaro, or when Nodaro updates, until you tap **Stop**, which ends everything the command started.
3. **Look around.** Type a page's address in the box, reload, choose a phone's or tablet's size, or open it in its own window. The terminal button shows everything the command says.

**Something's wrong? Send to AI.** The button in the preview's bar counts the errors in the page shown. Tap it to see the text that will be sent: those errors and the end of what the command said. Change it, add a few words, then tap **Send to AI**. It becomes a to-do in the project's *Preview errors* note, Ready for AI, and an automation that takes the project's to-dos starts on it. The text comes from the code you're trying out, so read it first and take out passwords. Errors aren't seen when the page is in its own window, or when the page's own security rules block Nodaro's script. What the command said can still be sent.

**Where it runs.** On the project's own computer, or on another one from ⋯ › *Computers*. Another computer runs the copy of the project that's already there, in the folder you give. Nodaro doesn't copy work across: commit and push it, then tap **Pull first**.

**It can't reach your notes.** What you're trying out opens at an address of its own, with its own sign-in: port **8791** of your server. That port has no notes, no API and no sync, and it opens only from your unlocked workspace. Locking the workspace closes it. A command still runs as your user on that computer, as in a terminal.

**Games and apps with a window of their own** (Godot, Unity, Electron, phone apps) can't be shown in the preview: it shows web pages. If the game engine can make a web version, export that and preview its folder as *Plain HTML files*. Export it from Godot with *Thread Support* off, and from Unity with compression off (or *Decompression Fallback* on), or it won't load. Nodaro doesn't build store versions with a button. Claude can run an engine's or toolchain's build commands in a terminal, on a computer that has it installed; an iPhone build needs a Mac.

- **Through a domain:** if you open Nodaro as `https://notes.example.com`, give previews a name of their own, such as `preview.example.com`, that leads to port 8791. Pass WebSockets on too, and set `X-Forwarded-Proto: https`. The Preview tab asks for the address when it can't reach the preview.
- **Plain HTML files need none of this.** Where the preview address can't be reached, they play through Nodaro's own address, sandboxed so they can't reach your notes. What such a page saves (`localStorage`) is forgotten when it reloads. A sandboxed page also can't use workers or IndexedDB, or read pictures back from a canvas or into WebGL (without `crossOrigin`): a game that does needs the preview address. And files it asks for from `/` (rather than beside itself) aren't found.
- **A firewall:** allow the port, on your own network only: `sudo ufw allow from 192.168.1.0/24 to any port 8791 proto tcp`.
- **Another port, or none:** `NODARO_PREVIEW_PORT` (`0` switches previews off). The address can also be set with `NODARO_PREVIEW_URL`.
- **In the iPhone and iPad app**, the preview may stay signed out inside the app. *Open in its own window* opens it in Safari.
- Hidden files (`.env`, `.git`) and links that lead outside the folder are never shown for plain HTML files.
- Projects share the preview address, so a browser shows one at a time. Opening another clears what the first one stored there. Service workers don't run in a preview.

## Automations: Claude by itself

In the **Auto** tab, Claude can work on a project on its own, on the server (`claude -p` in the project's folder):

- **When a to-do in the project's notes is marked Ready for AI.** The server checks every minute, which costs nothing. Claude runs only when a new to-do is waiting. With **Plan first** on, new to-dos wait about 3 minutes after you mark the last one, so they're planned together in one session. Its plan goes in *AI Plans*, in a binder for the day. **Start now** skips the wait.
- **And/or on a timer** (every 15 minutes up to every week), for a standing job. **Audit the project every week** fills one in: Claude reads through the project, writes an *Audit* note and files what it finds as to-dos for you to hand over. It changes no files.
- **And/or at a set time:** the days and the hour you choose, such as every day at 7:00 or Mondays at 18:30, in the time zone of the device you used last (a `TZ` set for the server itself wins). If the server was off or busy then, or AI was at its limit, it runs once, later that day (one set for late in the evening has until 3 hours after its time). Otherwise it waits for the next time. If the project's own computer can't be reached at that time, the run fails, you're told, and it waits for the next time. If its prompt is about Ready for AI to-dos, each time does one to-do, and a time with none ready is skipped.

**Try it once**, on a new automation or one that's off, shows what it would do before you switch it on: AI gets only the *Only your notes* permission, is told to change nothing, and answers with what it would do. The answer is in its list of runs. A try uses tokens like any run.

Each automation has a prompt (by default: work on the Ready for AI to-dos) and a limit on what it may do without asking:

- **Only your notes:** Nodaro' tools.
- **Notes, and edit the project's files:** no commands.
- **Anything:** commands too, such as tests and git. Only use this for a project you trust it with.

For automations on Claude you can also choose:

- **Model, and effort**: how hard Claude thinks. A level the model doesn't have becomes the nearest lower one.
- **Backup model**: steps in while the chosen model is overloaded or unavailable. Claude Code doesn't switch when your limit is reached.
- **Review before it commits**: a second Claude with fresh eyes checks each to-do's changes, and what the changes broke is fixed before the to-do is completed and committed. It also looks for new parts the app never uses and for tests that were weakened. Every problem it finds gets an answer: fixed, not a problem (the summary says why), or, if it was there before, filed as a to-do for you to decide on. Off by default, as it uses more of your limit.
- **Low priority on spare limit**: to-dos marked low priority wait for the last hour before the 5-hour limit resets. They start if less than 75% of it is used, and less than 80% of the week (95% on the week's last day). When what Nodaro last saw is too old, it asks Claude Code for one word to find out, which uses a sliver of the limit. **Start now** starts them anyway.

Every run happens in a terminal tab of its own, named `auto-…`. Use **Watch** (or **Its terminal** afterwards) to follow Claude's steps as they happen, or to read what it did. To go to the to-do in your note instead, tap the running job in the **Jobs** tab (its **Terminal** button opens the terminal), or tap the to-do's text in the **Auto** tab. The running job shown at the top of the workspace has a button for each too. The tab stays open after the run until the next one starts. Every run is also listed with its output, and your devices are notified when one finishes.

When your Claude plan's limit is reached (5 hours or weekly), automations on Claude wait and go on by themselves within a couple of minutes after the reset. The Jobs and Auto tabs say when that is. Nothing is sent to Claude to find out, and a server restart doesn't change it. **Start now** and **Run now** still start one straight away, and automations on your own AI aren't held back.

Some models need paid usage credits. When Claude refuses one because yours are used up, its to-dos run on the next model down instead (Fable to Opus, Opus to Sonnet, Sonnet to Haiku), and the run says so. That model is tried again after a day, or when you tap **Start now** or **Run now**.

When a run fails, the next to-do is tried. After two failed runs in a row, or at once when Claude couldn't start at all (signed out, or its computer is offline), nothing more starts by itself. The Jobs tab then says **Stopped** and why, with a **Start again** button. A to-do you mark Ready for AI after that is still tried, and if its run succeeds the others go on too.

With **Get the latest from git first** (on for new automations), each run pulls before it starts, so Claude works on the newest code. It only pulls when that needs no merge; otherwise it says so and works on what's there. The Git tab's ⤓ button does the same by hand. Switch any automation off, or delete it, in the Auto tab or in *Settings › Advanced › Workspace*. Switching one off or deleting it needs no password. Switching one on or editing it happens in the workspace.

## Watching GitHub

For a project whose `origin` is on github.com, the **Auto** tab has a **GitHub** box. Both watchers are off until you switch them on, and look every 5 minutes. Looking uses no AI. What was there before you switched one on is left alone.

- **New issues.** Claude (Sonnet) reads the code and judges whether the issue is valid, and how much work it is. It's then filed in the project's *GitHub* note as a question, and your devices are notified. Answer under the to-do to have AI start on it, or tick it off. With **Start on valid ones from people who can push**, issues written by you or someone else with write access start without asking. Issues by others always ask.
- **Failed workflow runs** on the main branch. Each becomes a to-do with a link to the run and the end of its log. With **Fix them without asking** it's Ready for AI at once. After two to-dos that didn't get the workflow to pass, it asks you first. If the workflow passes before anyone starts, the to-do is finished by itself.

Good to know:

- It needs GitHub connected on the project's computer (the *Git* tab), and Claude Code signed in there for judging issues. An automation that takes the project's Ready for AI to-dos does the work.
- Anyone can write an issue in a public repository, so the session that judges it can only read and search the project's files. It can't run commands, use the web or change your notes.
- At most 10 issues a day are judged per project, so strangers can't use up your Claude plan. The others follow the next day.
- Nodaro never comments on or closes an issue. The only thing it does on GitHub is start a run again, once, when it failed without any step failing (no runner was free, say) or is an iOS build.

## A project that uses Codex instead of Claude

When you make a project (or in **⋯ › Edit project**), **Which AI works on it** sets Claude or Codex. With Codex:

- **Terminal with Codex** and the robot buttons (*To Codex*) start Codex with the project's notes tools, your #ai-context notes, its memory and its to-dos. It asks before it runs commands on your other computers.
- New automations start out on Codex. Ones you already have keep their own choice.
- The warning at the top is about Codex's install and sign-in, not Claude's. Claude isn't needed.

**+** in the tab bar offers the other one too. These still need Claude Code: watching GitHub issues, and choosing a model per to-do.

## Automations on Codex (ChatGPT)

An automation can run on OpenAI's Codex instead of Claude Code: choose it under **Which AI** in the automation. Each automation has its own choice, so one project can use Claude and another Codex.

1. **Install.** The box under the form (and at the top of the **Auto** tab) says which computer Codex is missing on, such as `you@homeserver`, and installs it there. There's no command to type. It goes on the computer the project is on, which is the one Nodaro itself runs on unless you chose another.
2. **Sign in.** Tap **Sign in to Codex**, copy the code, open OpenAI's page and enter it. Any phone or computer with a browser will do, and it doesn't need Nodaro on it. The code isn't for **Pair a new device** in the ChatGPT app: that is OpenAI's own way to steer Codex from a phone, which Nodaro doesn't use. This uses the ChatGPT plan of the account that enters the code. If it's refused, allow device code sign-in in that account's ChatGPT security settings first. You can also use an OpenAI API key, which is billed per use.

**Another account than your own.** Open OpenAI's page in a private window, or on a device where that account is signed in, and enter the code there. Nodaro keeps this sign-in in a folder of its own (`~/.config/nodaro/codex`), for its automations and terminal tabs on that computer. The ChatGPT app there, and `codex` in your own terminal, stay on the account in `~/.codex`. Settings in `~/.codex/config.toml` don't count for a sign-in made in Nodaro. Until you sign in through Nodaro, it uses the one in `~/.codex` if there is one. On a Windows computer, a terminal tab may still use the one in `~/.codex`. **Use another account** changes it. OpenAI's terms say an account may not be made available to anyone else, so using somebody else's is at their risk.

**Limits and credits.** The **Auto** tab shows how much of the ChatGPT plan's 5-hour and weekly limits is used, when they reset, which account it is, and its credits. Asking costs nothing. An API key has no such limits.

Codex gets the same as Claude: the project's notes tools, your #ai-context notes, its memory and its to-dos. It reads the project's `AGENTS.md`, or `CLAUDE.md` when there is none. Nodaro commits its work in the same way.

What it may do without asking differs a little, because Codex runs its commands in a sandbox:

- **Only your notes:** it can read files on the computer, but change nothing there. Those are all the files its user can read, including saved keys, so use it only on notes you trust.
- **Notes, and edit the project's files:** it can run commands, such as tests, but they can't change anything outside the project or use the network.
- **Anything:** no sandbox.

On Linux the sandbox needs user namespaces. Where those are blocked, in some containers for example, Codex's commands fail in the first two.

**Plan first** works on Codex too. Not on Codex: the Claude model chosen for a single to-do, and the backup model. When your ChatGPT plan's limit is reached, the run stops and says so, and the automation goes on by itself after the reset. If Codex doesn't say when that is, tap **Run now** or **Start now** once it resets, or mark another to-do Ready for AI.

## Leaving some of a plan unused

In the **Auto** tab, **Automations stop at** sets how much of a plan's 5-hour and weekly limits automations may use, for Claude and for Codex. Codex starts at 50% of each, Claude without a cap.

- It counts everything used on that account, in chats and elsewhere too, as only the total is known. With a cap of 50%, automations stop starting once half is used, by anyone.
- Once a cap is reached, no new run starts by itself until that limit resets. A run that's going isn't stopped, so it can end a little above.
- **Run now** and **Start now** go past a cap.
- Codex's limits are looked at before each run. If they can't be read, nothing starts by itself and the Jobs tab says so. Claude's are known from its last run or **Look now**, so your own use since then isn't counted yet.
- The caps are for all projects. One model's own weekly limit has no cap. Claude's cap also holds back judging new GitHub issues.

## What automations used

The **Auto** tab shows the tokens and money your automations used today, in the last 7 days and this month, by automation and model. Tap **This project** to see every project. Each run is counted when it ends; one that was cut off before it said what it used counts as a run without tokens. Judging new GitHub issues is listed too. Money is an estimate, and work on your Claude or ChatGPT plan isn't counted as money.

Automations can look this up themselves, with the **usage** tool. It also tells them how much of your Claude and ChatGPT plans' limits is used and what your Claude API keys cost this month, but never a key. For a report, make an automation on a timer that may use *Only your notes*, with a prompt such as "Look up what my automations used with the usage tool, and write it in a note with the totals and what stands out". An automation sees only its own project, and the month's total of the API key it runs on.

## Automations on a Claude API key

An automation can run on an Anthropic API key, paid per token, instead of your Claude plan:

1. Add a **Claude** agent in *Settings › AI agents* and give it a **monthly spending limit**. Without one, automations can't use it.
2. Choose it under **Which AI** in the automation, and set what **One run may cost at most** ($5 unless you change it).

A run is stopped when it reaches its amount or what's left of the month, whichever is less. What it changed stays in the files. Everything else Nodaro uses that key for counts towards the same monthly limit. When the cost of a run isn't known, because it was cut off for example, all it was allowed to cost is counted. That goes for every run on a computer without Node.js, so install it there. While runs going now may still need all that's left of the month, the next one waits. Your chats and other uses of the key don't wait for them, so a month can still end a little over. Costs are estimates too: set a limit in the Anthropic Console as well if it matters.

The key is handed over as described under *OpenRouter, DeepSeek, LM Studio and vLLM*. It's kept out of the commands Claude runs, but hooks in the project's own Claude settings do get it, and a run that may do *anything* can still find it. Use it only in projects you trust.

## Claude Code on your own AI

Claude Code can run on your own models instead of Anthropic's, at no cost per use. It needs an Ollama agent in *Settings › AI agents*, on Ollama 0.14 or newer, which speaks the API Claude Code uses.

- **Terminal:** **+ › Claude Code on <your agent>** opens a terminal with Claude Code using that model.
- **Automations:** choose the agent under **Which AI**.

Everything else works the same: the project's notes, its memory, its to-dos and its hooks. Use a model made for coding (`qwen3-coder`, for example), and give Ollama a context window of at least 32k tokens (`OLLAMA_CONTEXT_LENGTH=32768`), because Claude Code sends long instructions. Smaller models are slower and make more mistakes than Claude.

### OpenRouter, DeepSeek, LM Studio and vLLM

Automations can also run on an *OpenAI-compatible* agent, if its server speaks the API Claude Code uses:

- **OpenRouter:** address `https://openrouter.ai/api/v1` and your key.
- **DeepSeek:** address `https://api.deepseek.com` and your key. Runs use its own address for Claude Code by themselves. Nodaro doesn't know what they cost: see DeepSeek's own usage page.
- **LM Studio:** 0.4.1 or newer, address `http://<computer>:1234/v1`. Load the model with a context of 32k tokens or more.
- **vLLM:** start it with `--enable-auto-tool-choice`, the `--tool-call-parser` for your model, and a `--served-model-name` without a "/".

Add the agent in *Settings › AI agents*, then choose it under **Which AI** in the automation. There you pick **Models a to-do may use** (at most 12), and mark each one strong, medium or small. A to-do's menu, the plan and the second try on a stronger model use only that list. Before a model is added, Nodaro sends it one small request to see that it can call tools.

Good to know:

- **What's sent:** your to-dos, their notes and the project's code go to that provider and the company behind the model.
- **Cost:** each run on OpenRouter costs money. A run shows about what it cost, by OpenRouter's prices. Nodaro's monthly limit doesn't count these runs, so give the key a spending limit at OpenRouter. When the credit runs out, the automation stops until you tap **Run now** or **Start now**, or mark another to-do Ready for AI.
- **The key:** it's handed to the run in a file only your user can read, which is deleted as the run starts. A run that may do *anything* can still find it.
- **Quality:** Claude Code is made for Claude. Other models may do worse, and web search is off.
- **Addresses:** for a project on another computer, `localhost` is that computer. Give the agent the address other computers reach it at.

## Help Claude know the project

Make a note in the project's folder and tag it **#ai-context**. The Notes tab offers to make one: "A context note for AI". Put in it what Claude should always know: how to run the tests, conventions, what not to touch. Claude gets it at the start of every session. (Claude's key for the project sees only the project's notes folder, so put the note there.)

## On a phone

One pane at a time: Files, Git, Notes and Tabs along the bottom. Terminal tabs have a row of keys that a phone keyboard lacks: Esc, Tab, Ctrl, ^C, the arrows and Enter.

## Troubleshooting

- **"The terminal isn't set up on the server"**: follow [[Terminal in the app]].
- **"Locked"**: the unlock ran out or was locked. Enter the password again.
- **Terminals don't keep running**: install tmux (above). On a Windows PC, tap *Install tmux* in ⋯ › *Computers* › *Check*: it installs [psmux](https://github.com/psmux/psmux), a tmux for Windows, for that user only.
- **Claude doesn't see the notes**: open the project's menu (**⋯**) and choose **Connect AI to its notes again**. Then start a new Claude session; `/mcp` in Claude should list nodaro.
