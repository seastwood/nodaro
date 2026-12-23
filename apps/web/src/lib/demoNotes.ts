/**
 * The demo's sample notes (lib/demo.ts): made in the visitor's browser the first
 * time they open the public demo. Markdown, read by noteFromMarkdown.
 */
export const DEMO_NOTES: { title: string; markdown: string }[] = [
  {
    title: 'Welcome to Nodaro',
    markdown: `# Welcome to Nodaro

This is a live copy of the app, running right in your browser. Type, tick, draw and move things around: **everything you do stays in this browser** and nothing is sent anywhere. Use **Start over** in the banner at the bottom to get the sample notes back.

## Try these

- [ ] Tick this to-do
- [ ] Type \`/\` on an empty line to add a checklist, a table, a drawing or a heading
- [ ] Press **⌘K** (Ctrl+K) to search notes and run any command
- [ ] Open [[Sketching and handwriting]] and draw with a mouse, finger or Apple Pencil
- [ ] Open [[Plan a weekend trip]] to see to-dos with due dates
- [ ] Make a new note with the **+** button

## What Nodaro is

A notes app that works offline first and syncs to **your own server**. With a server you also get:

- Handwriting turned into searchable text
- Ask questions about all your notes
- Meeting recordings with transcripts
- To-dos you hand to an AI, which does the work and reports back under the to-do
- A workspace with a terminal and your projects beside your notes

Those need a server of your own, so they're switched off in this demo.
`,
  },
  {
    title: 'Sketching and handwriting',
    markdown: `# Sketching and handwriting

Add a drawing with \`/\` → **Drawing**, or the pen button in the toolbar. Then:

- Draw with a mouse, a finger or an Apple Pencil
- Use the lasso to select strokes and move or copy them
- Pick a pen colour: ink stays readable in light and dark themes

On your own server, handwriting is read in the background, so a search for a word finds it in your sketches too.

Try it below this line.
`,
  },
  {
    title: 'Plan a weekend trip',
    markdown: `# Plan a weekend trip

## Before we go

- [ ] Book the cabin
- [ ] Check the weather forecast
- [x] Ask Sam about borrowing the tent
- [ ] Fill up the car

## Packing

<!-- list -->
- [ ] Sleeping bags
- [ ] Head torch
- [ ] Rain jackets
- [ ] Snacks for the drive

## Budget

| Item | Cost |
| --- | --- |
| Cabin, 2 nights | 180 |
| Fuel | 60 |
| Food | 90 |
`,
  },
  {
    title: 'Study notes: the water cycle',
    markdown: `# Study notes: the water cycle

## Key ideas

1. **Evaporation**: the sun heats water, which rises as vapour.
2. **Condensation**: the vapour cools into clouds.
3. **Precipitation**: water falls as rain, snow or hail.
4. **Collection**: it gathers in rivers, lakes and oceans, and the cycle starts again.

## Questions to review

- What drives evaporation?
- Why do clouds form higher up, where it's colder?

> Tip: on your own server, Nodaro can turn notes like these into flashcards.
`,
  },
]
