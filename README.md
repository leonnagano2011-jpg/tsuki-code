# Tsuki Code ☾

**Code by moonlight.** Tsuki Code is a Mac app where Marc, a small pixel buddy, reads, edits and runs code in your project, and you approve every change. It works with Claude models through your own Anthropic API key, or for free with open models that run privately on your Mac.

> Tsuki (月) means "moon" in Japanese.

## What it does

- **Chat about any project.** Pick a folder; Marc can read, search, edit files and run commands, and asks before changing anything.
- **Auto mode.** Picks the right Claude model for each job: Haiku 5.5 routes, Sonnet 5.5 does the work, Opus 5.5 plans and reviews (Fable 5.2 optional).
- **Free, private models.** Five open models run on your Mac through [Ollama](https://ollama.com), no key needed:

  | Name in Tsuki Code | Built on | Good for |
  |---|---|---|
  | Ginga 1.0 27b | Bonsai 2 27B (PrismML) | the strongest local model; sees pictures |
  | Mangetsu 1.0 20b | gpt-oss-20b (OpenAI) | careful step-by-step thinking |
  | Yoru 1.0 9b | Qwen3.5 9B (Alibaba Qwen) | the everyday default; sees pictures |
  | Hoshi 1.0 8b | Ministral 3 8B (Mistral AI) | quick replies and reviews; sees pictures |
  | Hotaru 1.0 1.7b | LFM3 1.7B (Liquid AI) | tiny and fast |

  These models are made by the companies listed and keep their own licences. Tsuki Code doesn't include them; Ollama downloads them when you choose one.
- **Voice.** Talk with Marc, or say "Hey Marc" on the Mac.
- **Pictures, video and voices** made on your Mac, **sketch to website**, a **time machine** that snapshots your project before every change, **connections** to services like Gmail, Slack and GitHub, **away mode** with phone alerts, and **computer control** (Marc can use other Mac apps after you approve a plan).

## Requirements

- A Mac with Apple silicon (M1 or later). 16 GB of memory or more is best for the local models.
- [Node.js](https://nodejs.org) 22 or newer.
- Optional: an [Anthropic API key](https://console.anthropic.com) for Claude models, and [Ollama](https://ollama.com) for the free local models.

## Build and run from source

```bash
git clone https://github.com/leonnagano2011-jpg/tsuki-code.git
cd tsuki-code
npm install
npm run app        # run the desktop app
npm run package    # or build "dist/mac-arm64/Tsuki Code.app"
```

The app opens a welcome screen: pick a project folder (⌘O), add your API key once if you want Claude models, and chat. The key is stored only on your Mac, in the app's data folder (`~/Library/Application Support/Forge Mac mini`, a name kept from before the rename).

You can also use it without the desktop app:

```bash
npm link                      # optional: puts the `forge` command on your PATH
forge web                     # browser UI at http://127.0.0.1:4242
forge                         # terminal session
forge "fix the failing test"  # start with a task
```

The command is still called `forge`, the app's working name before it became Tsuki Code.

## Auto mode: the right model for each job

With the model set to **Auto** (the default), every request goes through four roles:

| Role | Default model | Job |
|---|---|---|
| Router | Haiku 5.5 | Labels each request light, standard or heavy (costs a fraction of a cent) |
| Worker | Sonnet 5.5 | Handles light requests, and subtasks the master delegates |
| Master | Opus 5.5 | Handles standard (high effort) and heavy (extra-high effort) requests; can delegate |
| Reviewers | Opus 5.5 + up to 2 models on this Mac | Check changes made with the file tools, separately. A model never checks its own work. Real problems go back to the model that wrote the code; if problems remain after two fixes, the master makes the third |

Change the master (for example to Fable 5.2), worker or reviewer, or turn review off, in the ⋯ menu. Picking a single model in the model menu turns Auto off.

## Open models

**No key needed to start.** New users begin on a free model on this Mac, if Ollama has one, and can chat straight away. Tsuki Code starts Ollama by itself if it's installed but not running. The Anthropic key screen only appears if you pick Claude, and it has a **use the free model instead** button.

Open **⋯ → open models** (desktop and browser versions), to see what's available. Switch with the button under the message box, **⌘K**, or by typing `/model`:

- **Best:** Claude picks the model for each job and reviews changes.
- **Saver:** a model on this Mac does light jobs; Claude does the rest and reviews.
- **Free:** one model on this Mac writes the code and up to two others on this Mac check it. Claude is not used.

You can pick up to three reviewers yourself under **checked by**. A local reviewer must quote the faulty line; if that line is not in the changed code, the problem is shown as unconfirmed and is not sent for fixing. A review that cannot run is shown as skipped, never as passed. Files changed by shell commands are not reviewed.
- Or click any model in the list. Review stays as you set it.

Where models run:

- **On this Mac:** downloaded Ollama models that support tools. Free and private; Ollama must be running.
  - Tsuki Code's five, under their own names (largest first): **Ginga 1.0 27b** (bonsai-2:27b), **Mangetsu 1.0 20b** (gpt-oss:20b), **Yoru 1.0 9b** (qwen3.5:9b), **Hoshi 1.0 8b** (ministral-3:8b) and **Hotaru 1.0 1.7b** (lfm3:1.7b). Searching the list by the original name still finds them. Where this README names qwen3.5:9b, that's Yoru. Each knows its name: every instruction it gets says which one it is, so asked which AI it is, it says it's Marc, running on (for example) Yoru 1.0 9b, and only if asked what that's built on does it name the original model and its maker.
  - Left out and never used, even while still downloaded: deepseek-r1:8b, gemma4:e4b, granite4.1:8b, qwen3:14b and qwen3:8b. A saved choice of one of them switches to a kept model. Names and the left-out list are at the top of `src/open-models.js`. Other models you download later show under Ollama's own name.
- **Online:** OpenRouter models that support tools, with your own key. Free ones have usage limits, and providers may keep or train on what you send. Paid DeepSeek and Qwen models stay blocked until you allow them.

Claude still does routing, the hardest work and reviews. In Auto, Claude takes over if an open worker fails. A model you pick by hand never switches to Claude. With automatic reviewers, an open model you pick by hand is only checked by models on this Mac; Claude checks its work only if you choose Claude as a reviewer. Open models can't use connections or delegate, and a conversation that used a connection is never sent to OpenRouter. Model, effort, role and review choices are remembered. Auto-approve and paid open models always start off. You can't switch models while Buddy is working.

Commands Marc runs no longer inherit Tsuki Code's API keys from its environment. An approved command still runs as you and can read your files.

## Web, photos and page checks

- **Web:** every model can search and read public pages. Without any account, searches use DuckDuckGo (the whole web, in any language) together with Wikipedia (Japanese Wikipedia for Japanese questions); after signing in to Ollama (`ollama signin`), Ollama's own web search is used instead. If DuckDuckGo asks an "are you a robot?" question, Tsuki Code never answers it and uses Wikipedia that time. Questions about anything that changes (the newest products, versions, prices, release dates, news, weather) always go to search, and Marc is told today's date. Private and local network addresses are blocked. New addresses that didn't come from you, a search or a page already read always ask first. After any web use, every command asks again.
- **Photos:** `find_photos` and `save_photo` use Wikimedia Commons and Openverse (CC0, public domain and CC BY only), check the real size and record credits in `photo-credits.md`. Check each source page before publishing.
- **Page kit:** `add_page_kit` adds tested page layouts and scroll animations that respect reduced motion.
- **Page check (desktop app):** after web changes, Tsuki Code opens the page in a hidden, separate browser at desktop and phone sizes and looks for errors, missing files, invisible text and sideways scrolling. If it finds no serious problems, a model on this Mac that can see images also looks at screenshots. Other sites are blocked there, except Google Fonts.

## Pictures, videos and voices

On a Mac with the models in `~/Forge-media`, Marc can make pictures, short videos and voices. They're made on your Mac, so they're free and private. If the models aren't there, Marc doesn't get these tools.

- **`create_image`** makes a picture in any style with Z-Image Turbo. It can be square, wide or tall.
- **`edit_image`** makes a changed copy of a picture, such as a photo you attached, with FLUX.2 klein 4B. It keeps the original. It can change the whole picture or **just one part**. Tell Marc which part ("make only her hair pink"), or click **edit a part** under a picture made in Tsuki Code, drag a box and say what to change. Tsuki Code edits just that area and blends in its edges. For changes such as a new colour, SAM 2.1 traces the thing before and after the edit. If its shape stayed the same, only its **exact outline** changes, so things around it usually don't. Very thin or similar-coloured edges can still change a little. If you add, remove or reshape something, or the outline isn't clear, Tsuki Code uses the whole box instead. Other things inside the box can then change too. If `qwen3.5:9b` is on the Mac, Tsuki Code compares that area before and after the edit. If it notices an unwanted change, it tries once more, then tells you about any it still sees. When you save it as a `.png`, every pixel outside that area stays exactly the same. Saving as a `.jpg` can change the rest very slightly.
- **Checks:** if `qwen3.5:9b` is on the Mac, it finds the part you describe and looks for clear mistakes in new pictures and edits. Tsuki Code also checks whether the edited part really changed. If something looks wrong, Tsuki Code tries once more. If it still looks wrong, Tsuki Code shows a note under the picture. These checks can miss mistakes, so look at the result yourself.
- **`create_video`** makes a 1280x704 video without sound, with FastMetal 5B. The usual length is 5 seconds, which takes about 11 minutes. That's the length the model was trained for, so it looks best. A quick 2-second test takes about 2 minutes. It can't start from a picture.
- **`join_videos`** joins 2 to 6 clips into one longer video. Each clip is its own scene, so people and places can look different from one to the next. Joining removes sound, so add a voice afterwards.
- **`create_voice`** turns English or Japanese text into speech, saved as an `.m4a` file. **`add_voice_to_video`** adds speech to a copy of a video. The usual voice is James (Ming-3.0-tts) for both English and Japanese, and you can ask Marc for another (ZONOS3-Mini or Qwen3-TTS). James is one of Ming's built-in voices. Two clips made by Ming keep James sounding like the same person. If Ming keeps going after the words end, Tsuki Code stops it and tries again. A listening model (Qwen3-ASR) checks the words. If they don't match exactly, Tsuki Code makes up to two more versions and keeps the closest match. If that version still doesn't match exactly, Tsuki Code shows what it heard under the player. To fit a video, Tsuki Code can speed up a voice by up to 15%. If it's still too long, Tsuki Code saves nothing and tells Marc how much to shorten it. People's lips won't match the words. Tsuki Code only uses the voices that come with the models and can't copy a real person's voice.

Tsuki Code asks before making anything, unless you've turned on auto-approve or chosen "always". Results appear in the chat, including on your phone through private access. Tsuki Code makes one at a time and unloads chat models first, because these models need most of the Mac's memory. Press Stop to cancel. Each job runs without internet access, can't see your API keys, and can only save to its own temporary folder and the Mac's cache folder. Tsuki Code then copies the result into your project and never replaces a file.

AI pictures and videos can get details wrong, so check them before you use them. Don't present them as real. Use real photos for real products, places, people and events.

## Voice conversations

Click the microphone button to talk with Marc in English or Japanese. On the Mac, you'll need a microphone, and macOS asks for permission the first time. Your iPhone or iPad needs a private link that starts with `https://`, and Safari asks for permission. Pause for about a second when you finish talking. Tsuki Code sends what it heard as a message, then reads the reply out loud in James's voice. With a suitable model on the Mac, everyday chat uses short instructions without tools, so Marc can start talking after the first sentence. If you ask for work, Marc uses the full instructions and tools, and thinks it through first. If a reply is slow, Marc says something short, such as "Give me a moment." It's hands-free, except for approvals. Code and links aren't read out.

- **Private:** your speech is turned into text on this Mac without using the internet, and each recording is then deleted. The text is sent to your chosen chat model like a typed message, so if that's Claude or OpenRouter, the text goes online. The microphone is off while Marc is thinking or talking. Voice mode turns off after 2 minutes of silence.
- **Careful:** words can be misheard. Voice requests always need your OK on screen before Tsuki Code runs commands or moves files, even if you've turned on auto-approve or chosen "always". You can't give approval by voice.
- **Memory:** the voice models unload after 5 minutes without use. They also unload before Tsuki Code makes a picture, video or voice, or starts a code review, then load again when needed. Very large chat models can't be used with voice.
- **On your iPhone or iPad:** your speech travels to the Mac through Tailscale's encrypted private connection, and is turned into text there. Tsuki Code still checks your Tailscale account and secret code. Voice mode turns off if you switch apps or lock the device. The screen stays on while voice mode is on, if your device supports it. Voice is blocked on the `http://` link. Turning on HTTPS permanently adds the Mac's Tailscale name to a public certificate list, but it doesn't make Tsuki Code public.

### "Hey Marc" (on the Mac)

Turn on **⋯ → “Hey Marc”** and you don't need to click the microphone. Tsuki Code listens on this Mac for Marc's name. Say "Hey Marc" and then what you want, such as "Hey Marc, make the title bigger", or just "Hey Marc" and wait for "Yes?". After about 25 seconds of quiet, Tsuki Code goes back to waiting for Marc's name. **end** does the same, and **turn off** stops listening. Japanese works too ("ねえマーク", "ヘイ、マーク").

- **Private:** everything you say near the Mac is turned into text on the Mac, without the internet, and each recording is deleted straight away. Only what starts with Marc's name is sent, without the name, as a message. Anything else is thrown away. Talk longer than 12 seconds without a pause isn't checked at all.
- **Visible:** while it's on, the bar above the message box says "Say “Hey Marc” to talk", Marc wears headphones, and macOS shows its microphone light.
- **Limits:** it only works in Tsuki Code on this Mac, never through the phone link. Tsuki Code has to be open, though it can be in the background. The first "Hey Marc" after a while can take a few seconds, while the voice models load. They use some memory while loaded. Approvals still need a click.

## Away mode

Turn on **⋯ → away mode** before giving Marc a bigger job, then walk away. Marc works through the whole task without stopping to ask questions. He makes sensible choices, lists them at the end and checks his work as he goes. Free local models get up to 150 steps instead of 40. While he works, the Mac doesn't go to sleep. An orange outline around the message box shows away mode is on.

- **Alerts:** this Mac shows a notice when Marc needs your OK, is done, runs into a problem or is stopped. To get them on your phone, open your Tsuki Code link there and choose **⋯ → phone alerts**. On iPhone, first add Tsuki Code to your Home Screen (Share → Add to Home Screen) and open it from there, then allow notifications. Alerts only say what happened ("Marc is done"), never what you asked. They travel encrypted through your phone maker's push service, which can't read them. **⋯ → phone alerts → turn off** removes every device.
- **Approvals still apply:** away mode never approves anything for you. Tap the alert, then allow or deny in Tsuki Code on your phone.
- **Using the computer from your phone:** with away mode on, Marc can use the Mac's apps for a request sent from your phone. He still shows the plan first, and you approve it on the phone. Without away mode, computer control only works from Tsuki Code on the Mac.
- **Step pictures:** after each step of a computer-control plan, and every 6 actions in a long step, Marc posts a picture of the window and a plain list of what he did. The last 40 pictures are kept in memory only, until Tsuki Code closes. Phone alerts only say "Marc finished step 2 of 5".

## Sketch to website

Draw a page on paper, take a photo and attach it with a message like "make this into a web page". Marc builds the page to match the sketch's layout, then puts your sketch and the real page **side by side** in the chat (**compare_to_sketch**). A model on this Mac lists where they still differ. Marc fixes the real differences and tells you what still differs. Side by side only works in the Tsuki Code app on the Mac, because it opens the page to take a picture.

## Show me

Ask about something on your screen, such as "Hey Marc, what's this error?", while you're looking at another app. Marc takes a picture of the front window (not Tsuki Code) with **look_at_screen**, reads its words, and explains them in plain words. It only looks: nothing is clicked or typed. It needs Screen Recording, and only works from Tsuki Code on the Mac.

- Password apps (such as Passwords, Keychain Access and 1Password) are never looked at. Lines that look like passwords, keys or card numbers are left out, and then the picture isn't used either. Each look is listed in **⋯ → computer activity**.
- With a model on this Mac, nothing leaves it. With Claude or another online model, Tsuki Code asks first, because the words on the screen are sent to it.

## Marc remembers you

When you tell Marc a lasting preference ("remember I like orange and black", "I prefer short answers"), he saves a short note with **remember**. The chat shows "Marc will remember…" with an **undo** link. Notes are used in every project and chat, and they never override what you say now. See, add or remove them in **⋯ → what Marc remembers**. They're kept on this Mac in Tsuki Code's settings folder.

- Passwords, keys, card numbers and other private numbers are never kept.
- After Marc has read a web page, a connected account, an attached file or another app's screen in a conversation, saving a note asks you first, so outside text can't plant one.

## Steadier clicks

When Marc uses your apps, words on screen are found exactly by macOS.

- **Fast reading.** Tsuki Code asks macOS's accessibility directly, so a window is read in about a tenth of a second instead of several, and only what's really visible is listed.
- **Knowing what's going on.** Each look also says where the typing focus is, and whether a dialog, sheet, popover, menu or something still loading is showing.
- **What changed.** After every click, key, typing, drag or scroll, Tsuki Code waits until the window stops changing (longer while something loads), then tells Marc what appeared, changed or went away, with up-to-date numbers, so he doesn't need to look again.
- **Direct presses.** Buttons, tabs, checkboxes and menu items are pressed through accessibility, which can't miss. If a press seems to do nothing, the next click uses the mouse.
- **Numbered labels for icons.** Icons have no words, so Tsuki Code draws numbered boxes on the window's clickable things and the model on this Mac picks a number. In a test with 24 word-less icons, qwen3.5:9b got 21 right this way, against 16 by guessing a spot and taking a closer look. Window buttons (close, minimise, zoom) are never labelled. If no number fits, Tsuki Code falls back to guessing a spot with a **closer look**.
- **Exact moves.** Marc can drag something by an exact distance ("25 right, 10 up") and look closely at one small area.
- **Typing into number boxes.** Marc can replace what's in a box instead of adding to it, and Tsuki Code reads the box back afterwards so he knows what it now holds.
- **Knowing new screens.** When a window, dialog, menu or panel appears, Tsuki Code tells Marc what kind of screen it is, what it says, which button is the main one and which one cancels, the boxes to fill in and the choices on it.
- **Knowing what a button will do.** Each button, menu item, tab and switch in Marc's list comes with a short guess of what pressing it does ("opens a list to choose from", "opens a window that asks for more first", "turns it off"), from its kind, its name, its shortcut and the app's own tooltip. Icons without words are named by their tooltip. Marc says what he expects before each action, and Tsuki Code tells him when the result is different, so he looks again instead of guessing.
- **The right icon.** When icons without words sit side by side, Tsuki Code presses the exact one Marc chose, not its neighbour.
- **Canva tips.** Marc knows Canva's position and size boxes, arrow-key nudges and shortcuts. If Canva is connected under **⋯ → connections**, he uses that instead of clicking.
- **Numbers however Marc writes them.** "element 13 (the Rectangle)", "the Position button [4]" or "#7" in a description all mean that numbered thing from the last look, instead of being refused.
- **Listed things first.** When a description names something already in the list ("the green rectangle on the poster" for **[13] Rectangle**), Tsuki Code uses it directly: about a second, instead of about nine for finding it in a picture. Pictures and shapes on a page are listed in the overview, so Marc can select them by number.
- **Next to, not on.** A description of a spot beside something ("the grey area beside the "Title" text") never clicks the quoted words themselves.
- **Proof that a change worked.** After a resize or move, Tsuki Code says what moved or changed size ("Rectangle: now 200 wide, was 120"), so Marc can check without a slow picture. Marc checks numbers and words with look (under a second) and keeps see (about ten seconds) for how things look; see's own answer is kept short.
- **Close-ups never refused.** A close-up of an area that can't be pinned down ("the top bar") becomes a look at the whole window about it.
- **Unnamed icons placed.** Icon buttons with no name are described by their neighbours ("the 1st of 2 unnamed buttons between "Position" and "Duplicate""). Drop-down choices that only carry their words as a value (such as **PNG**) are named by them.
- **Window buttons left alone.** The window's own close, minimise and zoom buttons aren't listed and are never pressed (in a test, Marc closed the whole window trying to close a panel). To close the window when you ask, he presses cmd+w.
- **Dragging what's selected.** A drag with only a distance moves the thing Marc just clicked on.
- **Notes after looking at the screen.** After Marc has used other apps or looked at the screen, saving a note asks you first, as after reading the web.

## Working like a co-worker

- **A real brief first.** Before using an app, Marc's plan has a goal, concrete steps, every word he'll put in (for slides, posters, documents and messages), and the checks that prove it's finished. The plan card shows all of it. If a small model sends the lists as one block of lines or leaves out the goal or checks, Tsuki Code sorts it out instead of refusing.
- **Tsuki Code checks before "done".** When Marc says he's finished, Tsuki Code takes a picture of the window and the model on this Mac checks every item, plus (in design apps such as Canva) words on top of other words and leftover template words. Anything wrong sends Marc back to fix it, twice at most; after that he has to tell you honestly what isn't right. The result shows as "finished · 6 of 6 checks right".
- **Short memory of screens.** Only the newest three screen reports stay whole in the conversation; older ones shrink to one line. Marc doesn't act on out-of-date numbers, and each step reads far less, which matters in big windows such as Canva.
- **find.** Marc can ask for just the numbered things whose words match ("Position", "テキスト"), instead of reading a whole big window.
- **set_text.** Replaces all the words in a text box on a page or canvas (double-click to edit the words inside, select them all, type), then says what the box now reads.
- **batch.** Up to 8 sure actions in one go (such as set_text on several boxes); it stops at the first problem.
- **Notes from earlier jobs.** At the end of each job, Tsuki Code saves what worked, what went wrong and how the check went (in `computer-notes.jsonl`, next to the activity list). The next job in the same app starts with the latest notes.
- **Tab close buttons left alone.** Like the window's own buttons, "close tab" (タブを閉じる) is never pressed; if you ask to close a tab, Marc presses cmd+w.
- **Starts in the right app.** With one app in the plan, a look before open_app brings that app forward instead of failing.
- **Fixed:** picture questions with a fixed answer format (picking a numbered icon, the final check, and comparing a page with a sketch) failed silently because their formats were built with an older version of the zod library. They work now.

In a practice test of a slide made from a tea template (replace every word, add no boxes), the December 4 version failed both tries; this version passed all 4. In one, Marc first put the words in the wrong boxes; Tsuki Code's check caught it twice, and the final check passed 6 of 6. Without Smart control, the small model's picture check only decides about words: they're checked exactly against the text read on screen (words in quotes, words from the brief's content, Japanese words), and anything else it doubts is only a warning. (In tests it wrongly said "not finished" after correct flips and downloads, and Marc redid them: that roughly doubled the time.) If Marc tries to stop while still using an app without saying done, Tsuki Code sends him back once to finish with done, so the check always runs. A picture can't measure exact numbers, so checks such as "the X box shows 120" are left to Marc to read with look (Tsuki Code asks him to, once, before he finishes), and only what the picture clearly shows is wrong sends him back. set_text presses return by itself in number boxes, and won't type a bare number over words on the page.

## Smart control

For computer jobs done by a free model on this Mac, Claude can be the planner and checker while the free model does the clicking (⋯ → **smart control**, shown only when a Claude key is set; off until you turn it on):

- **The brief.** Claude (the master model, Opus 5.5 by default) turns Marc's draft into a brief a careful employee could follow: concrete steps naming the buttons, every word written out in full, and checks. The plan card says "Planned by Opus 5.5 (smart control)".
- **The check.** When Marc says he's done, Claude checks the picture of the window against the brief (exact numbers in boxes included).
- **Help when stuck.** After two problems in a row, five looks in a row without doing anything, or a failed check, Claude looks at the window, the numbered list and Marc's last actions, and says what's wrong and the next few actions (up to 4 times a job).
- **Claude takes over when Marc is stuck** (⋯ → Claude takeover: off, up to $0.30, $1 or $3 a job; $1 unless you change it). If two rounds of advice didn't help, Tsuki Code's check failed twice, or the free model ran out of steps, Claude continues the same job with the same tools and finishes it. While Claude drives, see gives it the real picture of the window. At the limit Claude is asked to wrap up, and a little above it Tsuki Code ends computer control. A job's results say when Claude took over.
- **Claude does the clicking** (⋯, under smart control, off unless you turn it on): Claude does computer jobs from the start, even when a free model is chosen, within the same per-job limit. In practice tests on December 5 it passed 8 of 8 tasks in 8 minutes for $1.64 in all (about 20 cents a task), against 6 or 7 of 8 in about 16 minutes for the free model.
- **Fixed:** with Claude using the computer, Tsuki Code used to shorten old screen lists in the conversation, which Claude's API refuses once Claude has started thinking about it (the job stopped after a few steps). Old screen lists are now only shortened while a model on this Mac is driving.
- **What it sends and costs.** The request, the brief and pictures of the app window Marc is using go to Claude. In practice tests a job cost 2 to 5 cents (a brief about 4 cents in 20 seconds, a check under 1 cent in 3 seconds). It's counted in token usage.

## Jobs

⋯ → **jobs** keeps a list of work for Marc: as soon as he's free, at a set time, or every day at a time.

- Jobs run one at a time, only when Marc isn't busy with something else, each in a fresh conversation with your current model and settings (Smart control included). While one runs, new chat messages wait, and the stop button (or esc) stops it.
- A job's plan is allowed on auto: you chose that when you added it. When adding a job you also choose what Marc may do without asking, so it doesn't stall while you're away: use the web and make or change files in the project (both on unless you untick them), and run commands (off unless you tick it; after reading the web, commands always ask). Anything that sends, buys or deletes still waits for your two clicks, and other questions wait for your yes, with an alert on your phone. Nobody answering within an hour counts as no.
- A job that ran before and passed its checks gets the steps that worked last time (what Marc meant to do and what really happened), to follow if the screen looks the same.
- Each job keeps its last 5 runs: how it went, Marc's answer, the step pictures, the checks and the cost. Alerts say only that a job is done, stopped, needs you or ran into a problem, never what it is.
- A job added from your phone follows the phone rule: it may use apps only in away mode.
- **Work while I'm away** (in the jobs panel, off unless you turn it on, with a warning first): Marc can only use apps while the Mac is unlocked, so this keeps the screen awake while jobs are waiting (due within 12 hours) or running, and the Mac doesn't lock by itself. Anyone who can reach the Mac could then use it and see your files and accounts, so only use it where the Mac is safe. When the list is clear and nobody has used the Mac for 5 minutes, Tsuki Code puts the screen to sleep, which locks it if your Mac asks for a password after sleep (Tsuki Code never changes that setting). With it off, jobs that need apps wait until you unlock the Mac; jobs that only use files, the web or connected services run either way.
- The list is kept in `jobs.json` next to Tsuki Code's settings.

## Time machine

Before Marc changes anything in a project (editing or making files, running commands, moving files, or making pictures, videos and voices), Tsuki Code saves a snapshot of the project. Only one is saved per message, just before the first change, and the chat shows "snapshot saved". If nothing has changed since the last snapshot, Tsuki Code doesn't save another.

Open **⋯ → time machine** to see them, newest first, each named after what you asked for. Click **go back**, then **yes, go back**. Files Marc changed are put back, files Marc removed come back, and files added since then are removed. Tsuki Code first saves a snapshot of where you are, so going back can be undone the same way. Marc is told you went back, so Marc reads the files again. You can't go back while Marc is working.

- Snapshots are kept in Tsuki Code's settings folder, not in your project. Each version of a file is stored once, so they take little space. The newest 60 are kept for each project.
- **Not saved and never touched:** `.env` files and keys, `node_modules`, `.git`, build folders such as `dist`, and files over 25 MB. Projects with more than 5,000 files or over 400 MB of files can't be saved. Tsuki Code says so in the chat and Marc still works.
- Changes Marc makes in other apps with computer control aren't covered.

## Connections

Open the ⋯ menu and choose **connections** (desktop and browser versions). Pick a service and sign in on its own page. Tools become available in your next conversation.

- **52 ready-made services in 7 groups** (email, calendar and files; chat and customers; payments and accounting; marketing and social; projects and notes; design, websites and forms; automation, data and code). Each address is on the service's own domain and was checked on December 6, 2026.
- **One sign-in (39 of them),** for example Notion, Stripe, PayPal, Square, freee, Mailchimp, Klaviyo, Intercom, Dropbox, Calendly, Atlassian (Jira and Confluence), monday.com, ClickUp, Airtable, Todoist, Zapier (thousands of other apps), Make, Webflow, Wix, Typeform and more. On December 6, 2026 all 39 reached their sign-in page from Tsuki Code; what happens after you sign in can only be tested with a real account. **Figma** uses the MCP server in Figma's desktop app (Figma's web server only lets apps on its own approved list in).
- **Coming soon (11):** Gmail, Google Calendar, Google Drive, Slack, HubSpot, Asana, Box, DocuSign, GitHub, Canva and Xero. These services only let in apps registered with them (none offers automatic registration; checked Dec 6, 2026), so they wait under **coming soon** until Tsuki Code's own app is filled in (next point), then connect in one click. Users are never asked for a client ID: clicking one explains why it isn't ready, and an **advanced** link still lets someone use an app of their own (it shows the redirect address and, for Canva and Xero, where to make the app). The **Other…** form hides the client ID fields behind the same kind of link. For Canva, Tsuki Code uses Canva's developer MCP server (`api.canva.com/connect/v1/mcp`), the one that accepts apps made in Canva's Developer Portal; `mcp.canva.com` only serves the AI apps Canva lists itself.
- **Tsuki Code's own apps:** Tsuki Code's maker can register Tsuki Code once at any of those services and put that app's client ID in `src/forge-apps.json`. That service then connects in one click for everyone: click, then Allow on the service's page, with no app of their own. Client IDs are public, but everything in that file ships inside Tsuki Code, so secrets don't go there (Google's desktop apps excepted, by Google's own rule). Services that require a secret use the **sign-in helper** (`site/helper/`), a small web function the publisher hosts once for free: it adds Tsuki Code's secret only on the way to that service's real token address, forwards the browser back to Tsuki Code for services that only return to https, and stores nothing. Sign-ins still stay on each user's Mac. (`site/oauth/back/` is the same way back as a static page, for hosts that only serve files.) See [PUBLISHING-APPS.md](PUBLISHING-APPS.md) for each service's steps.
- **API key:** Similarweb takes the key from User Settings → API Access in Similarweb (Business, Enterprise or API plans).
- **When a connection fails, Tsuki Code says why** in plain words, using what the service answered: for example that it only lets approved apps sign in, that it let you sign in but then refused Tsuki Code, or that it didn't accept an API key. Services that refuse `http://127.0.0.1` as the return address (Calendly) get `http://localhost` instead, which also reaches this Mac; Tsuki Code switches by itself when a service says so.
- **Questions from a service:** a connected service can ask you something in the middle of a task (MCP "elicitation", form mode). Google's Gmail, Calendar and Drive servers do this to have you confirm before they send or change something, and other servers use it too. It shows as a card marked with that service's name: its message, plus a small form if it wants details (text, email, web address, date, number, yes/no, a choice from a list, or several choices). **submit** sends only what you filled in, and only to that service; **decline** and **cancel** send nothing else. Its words are shown as plain text, never as part of Tsuki Code's page. Only a click answers it: no key, no auto-approve, no "always", and a job never answers it for you. If nobody answers within an hour, or you stop the task, Tsuki Code cancels it. While it waits, the service's 3-minute limit for the action is paused. In away mode or during a job, your phone gets an alert that only says a connected service is asking something, never what or which one. Questions that send you to a web page instead ("URL mode") aren't supported yet.
- **Find more services:** search the official MCP Registry (tens of thousands of servers) from the same screen. Each result says who runs it: "by notion.com" means a server on Notion's own site, while a GitHub user, another company, or a hosting site (such as smithery.ai) is someone else, who then sees what passes through it. Only the words you type are sent to the registry.
- **Other…** adds any MCP server (https, or http on this Mac). For services that use an API key instead of a sign-in, enter it there (and the header name if it isn't Authorization): it's kept in `connections.json` and only sent to that service. Servers that only speak the older SSE way work too.
- **Many tools:** with more than 25 connected tools, Claude doesn't read them all up front; it searches for the ones it needs (Claude's tool search, up to 10,000 tools).
- **Free models:** models on this Mac never get your accounts directly. With Smart control on, they can hand a task to Claude through **connected services**: Claude does it with those services' tools and reports back (in a test, the free model asked Microsoft Learn's docs through Claude and answered correctly in about a minute, for 7 cents). Jobs can do the same, and may read from connected services without asking if you allow it; anything that changes something there still asks.

Safety: every action asks first. Auto-approve never covers connected tools, and "always" is only offered for actions the service marks as read-only. A service's questions are only ever answered by you. After a conversation uses a connection, every shell command asks again. Sign-in tokens are stored unencrypted in `connections.json` next to your API key, in a file only your user account can read. The reviewer checks code changes, not actions taken in connected services.

Each conversation keeps the same instructions and tools from start to finish, which Claude requires. Changes to FORGE.md or connections apply from the next conversation.

## Marc

Marc is the pixel mascot, drawn from the owner's own 14-frame animation. Effects beside Marc show what's happening: dots while thinking, a computer while working, a question mark when you need to approve something, confetti or sparks when something's finished, a sweat drop for errors, and Zs when idle. Marc's eyes also change for reviews, errors and sleep.

When you send your first message, the chat moves left and Marc walks to the right side. **+ new** sends Marc back to the middle. On a narrow screen, such as a phone, Marc stands above the right end of the message box instead. For tasks, Marc brings out a desk and computer. The screen shows code, a picture or a search, and the computer stays out until the task is finished. In voice conversations, Marc puts on headphones, leans in to listen, bounces with the loudness of your voice, looks puzzled while working out what you said, and moves their mouth while talking. Between tasks, Marc stands still and blinks. About once a minute, Marc might do one short move: a bounce, hop, spin, dance or wave, or look around or hum a tune. During longer tasks, Marc may take a coffee break. Click Marc for a surprise. If **Reduce motion** is turned on for your device, these animations don't play.

 To change the name, set `FORGE_BUDDY_NAME`.

## Browser UI

`forge web` starts a small local server for the folder you're in and opens it in your browser. It has a chat with streaming replies and collapsible thinking, tool rows you can expand, approval cards with real diffs (Allow · Always · Deny with a note, or press Y / A / N), a file tree with a viewer, a model picker, effort levels, and a spend counter. Reloading the page keeps the conversation.

To remove a file, hover over it in the file list and click **×**. It goes to the Bin, so you can put it back from Finder. Tsuki Code won't remove files while Marc is working.

**Chat first:** an ordinary typed message gets a quick reply without reading your files. Marc only looks at files and earlier work when you ask for a task, name a file, or mention something from before ("the essay you made", "like last time").

The server only listens on 127.0.0.1 and needs the secret link printed in the terminal, so other websites can't control it. Use `--port 5000` to pick a port and `--no-open` to skip opening the browser. Press ctrl+c in the terminal to shut it down.

### Uploads

Attach up to 6 files per message (20 MB each; text files up to 1 MB): pictures, PDFs, text and code. They're copied to the project's `uploads/` folder when you press Send and never replace a file. Tsuki Code asks before a conversation with uploads goes to an online model. Photos keep their location data, if they have any.

### Private access from your own devices (off by default)

The desktop app can accept connections from your own devices through **Tailscale Serve**. Never use Tailscale Funnel or a router port: Tsuki Code can change files and run commands. Tsuki Code itself still only listens on 127.0.0.1. Set `remote` in the app's `config.json`, then reopen Tsuki Code:

```json
"remote": { "host": "your-mac.your-network.ts.net", "login": "you@example.com" }
```

Only that exact address and Tailscale account are accepted, and Tsuki Code's secret link is still needed. Keep the link private: that device remembers the secret until you clear its website data. Previews and connected-service sign-ins still need to be done on the Mac. To turn it off, remove `remote`, reopen Tsuki Code, and turn off Serve.

## Options

| Flag | Meaning |
|---|---|
| `-m, --model` | `opus` (default, `claude-opus-5-5`), `sonnet`, `haiku`, `fable`, or a full model id |
| `-e, --effort` | `low` · `medium` · `high` (default) · `xhigh` · `max` |
| `-y, --yes` | auto-approve every write and command (careful!) |
| `-p, --print` | run one prompt and exit |

Environment variables: `FORGE_BUDDY_NAME` (default `Marc`), `FORGE_MODEL`, `FORGE_EFFORT`.

## Commands

`/help` `/clear` `/model` `/effort` `/thinking` `/cost` `/init` `/memory` `/allow` `/exit`

`/init` asks your buddy to write a `FORGE.md` with notes about the project. It loads into every later session in that folder.

## Tools

`read_file`, `write_file`, `edit_file`, `list_files`, `search` (grep), `bash`, `move_path`, `create_folder`, `start_app`, `stop_app`, `show_preview`. Moves stay inside the project and never replace anything. Apps must listen on this Mac only, or Tsuki Code stops them when they start. Previews open in a panel beside the chat, and hidden files are never served. File paths can't leave the folder you started in. Writes and shell commands need your approval: `y` yes, `a` always allow for this session, `n` no. You can type a note after `n` to tell your buddy why.

## How it works

`src/agent.js` runs a streaming Messages API loop (`@anthropic-ai/sdk`) with adaptive thinking, prompt caching, and the server-side refusal fallback. It sends everything it shows as events, so the same loop drives both front ends: `src/cli-render.js` + `src/ui.js` draw the terminal, and `src/server.js` + `web/` serve the browser UI. `src/tools.js` holds the tools.

## Licence

Copyright © 2026 Tsuki Code. All rights reserved. The source is public to read; see [LICENSE](LICENSE).
