# Pictures

Describe a picture, such as "a watercolour of a red fox in snow", and an image model makes it, right in your note. It works with Google Gemini ("Nano Banana") and with OpenAI.

## Set it up

You need a key from one of them, with billing switched on. Neither makes pictures for free in its API.

1. Make a key: Google's at [aistudio.google.com/apikey](https://aistudio.google.com/apikey), OpenAI's at [platform.openai.com/api-keys](https://platform.openai.com/api-keys). OpenAI may ask you to verify your organization first.
2. In *Settings › AI agents*, choose **Add AI agent**, and as its type **Google Gemini – makes pictures** or **OpenAI – makes pictures**.
3. Paste the key and save. Keep keys here, never in a note: they stay on your server.

With both set up, *Which agent does what › Making pictures* says which is asked first. The other takes over if it fails.

## Make one

1. In a note, choose the brush in the toolbar. On a phone it's **Make picture** in the **Aa** panel.
2. Describe it: what's in it, the style, the colours, any words. Pick a shape.
3. Choose **Make it**. The picture takes the block's place, as an ordinary picture.

**Add a picture** sends up to four of your own along, to change ("the same scene at night") or to go by ("in this style").

To change one that's made, open the jobs list, find its job and choose **Redo with instructions**, such as "make it night". The picture is sent along to be changed, and the new one replaces it.

## What it costs, and the limit

A picture costs about 3 to 13 cents, depending on the model. The block says about how much before you send it.

Each agent has a monthly limit, $10 to start with: change it by editing the agent. At the limit it makes no more until next month. Nodaro adds up the cost from the services' published prices, so their bill is what counts. A model Nodaro has no price for is counted as expensive, so the limit stops it early rather than late. One on a server of your own counts as free.

If a picture fails, it isn't tried again by itself: that could be paid for twice. The block says what went wrong, and you choose **Try again**.

## What is sent

Your description, and the pictures you add to it, go to Google or OpenAI. The rest of the note doesn't. Google is asked not to keep a copy.

Pictures can't be made in an encrypted folder, because the server can't read or change its notes.

## With Claude and other AI apps

AI apps connected to Nodaro ([[AI apps (MCP)]]) get **make_picture** when their key may write in your notes and give your AI jobs. In *Settings › AI agents › AI apps*, "only agents on your own network" has to be off as well, because Gemini and OpenAI aren't on it. That setting covers every AI app and all your cloud agents, not only pictures. Their pictures count toward the same monthly limit and the app's hourly allowance.
