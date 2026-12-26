# Videos from notes

Write a video as notes: each note in a folder is a scene. Google Gemini makes the scenes one at a time, from the note's text and pictures. Then your server joins them into one video.

## Set it up

1. Make a key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey), in a project with billing switched on. Google makes no videos for free in its API.
2. In *Settings › AI agents*, choose **Add AI agent**, and as its type **Google Gemini – makes videos (Omni)**. Paste the key and save. A key you already use for pictures works too, in a second agent.
3. Joining needs `ffmpeg` on the server: `sudo apt install ffmpeg`. The Docker image has it.

## Make a video

1. Put the notes in a folder, and choose **Read in order** in the folder's ⋯ menu. Drag them into order.
2. In the same menu, choose **Make a video**. The folder's scenes open. Later you get back there with **Scenes and video**.
3. Pick a shape and a quality for the whole video, and a length for each scene: 3 to 15 seconds.
4. Choose **Make** at a scene. It takes a few minutes, and goes on if you close the app.
5. Choose **Join the scenes** and watch or save the result. Joining is free, so do it as often as you like.

A note that isn't a scene, such as your ideas for the story, can be left out.

## Characters and places

Write a note about a character or a place, with a picture or two, and link it in every scene it's in. The linked notes go along, so they look the same each time. Keep them in another folder, or leave them out of the video.

Up to eight linked notes go along; the scene says when some don't. Up to six pictures are sent with a scene, its own first. Drawings count as pictures. GIFs aren't sent.

## Change a scene

Change the note and choose **Redo**. Only that scene is made again. Earlier versions are kept: pick the one you want in the list beside it.

**Changed since it was made** shows at a scene when its note, its pictures or a note it links to has changed. The others stay as they are.

## What it costs, and the limit

Google charges by the second (December 2026):

| Quality | A second | 10 seconds |
| --- | --- | --- |
| Draft, 360p | about 2¢ | about 24¢ |
| Normal, 720p | about 7¢ | about 70¢ |
| Sharp, 1080p | about 11¢ | about $1.05 |

The price is on the button before you choose it. The agent has a monthly limit, $10 to start with, and a scene that would go past it isn't made. Nodaro adds up Google's published prices, so Google's bill is what counts.

A scene is never tried again by itself, because that could be paid for twice. If the server restarts while Google is working, it collects that same clip afterwards. A scene you stop halfway may be charged all the same.

## What is sent

The scene's note, its pictures, and the text and pictures of the notes it links to go to Google. Google keeps them until the clip is collected, then Nodaro asks it to delete them.

Notes in an encrypted or locked folder are never sent, and neither is a scene that links to one.

Google has rules of its own: it may refuse pictures of recognizable people, and in Europe pictures of children.
