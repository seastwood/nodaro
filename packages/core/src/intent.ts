/**
 * What a chat message asks for, worked out from its words (no AI): used to send "make a 3D model of…"
 * to the 3D builder instead of answering it in text.
 */

/** a word for making something */
const VERB = /\b(?:make|create|design|model|build|generate|sculpt|draw|render|produce|construct|cad|mock\s+up|put\s+together)\b/gi
/** what says it's a 3D thing: "a 3D model", "in 3D", "an STL", "printable" */
const THREE_D = /\b3-?d\s+(?:models?|objects?|parts?|print\b|printable|versions?|designs?|shapes?|cad|renders?|mesh)|\b(?:an?|in|as)\s+3-?d\b|\b(?:stl|3mf|obj)\s+(?:file|of|for)\b|\ban?\s+(?:stl|3mf)\b|\bprintable\b/i
/** "3D print me a hook" */
const PRINT_ME = /\b3-?d[- ]?print\s+(?:me\s+)?(?:a|an|some|the|my|this|that)\b/i
/** "I need a 3D model of…", "give me an STL of…" */
const WANT = /\b(?:i\s+(?:need|want|would like|'d like|’d like)|give\s+me|show\s+me|send\s+me|get\s+me)\s+(?:a|an|the|some)\s+(?:3-?d\b|stl\b|3mf\b|printable\b)/i
/** a question about making one, not a request ("how do I make a 3D model?", "can I make STLs here?") */
const HOW_TO =
  /^\s*(?:how|what|why|which|where|when|who|whose|is|are|was|were|does|did|has|have|do\s+(?:i|we|they|people|teams)|can\s+(?:i|we|they)|could\s+(?:i|we)|should|explain|tell\s+me\s+(?:how|about|what|why)|is\s+it)\b/i
/** "don't make a 3D model", "without building…" */
const NOT = /\b(?:don(?:'|’)?t|do\s+not|no\s+need\s+to|without|instead\s+of|rather\s+than|never)\s+(?:\w+\s+){0,2}$/i
/** what's made isn't the model: "make a list of 3D printable parts", "create a checklist for the 3D model" */
const NOT_A_MODEL = /^\s*(?:me\s+)?(?:(?:an?|the|some|my)\s+)?(?:\w+\s+)?(?:list|checklist|table|summary|outline|note|notes|plan|bill|bom|schedule|to-?do|spreadsheet|doc|document|report|guide|description|prompt)s?\b/i

/** A request to make a 3D model ("Do your best to build a 3D model of a robot…", "make an STL of…", "3D print me a hook"). */
export function asksFor3dModel(text: string): boolean {
  const sentences = text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?;:\n])\s+|\s+(?=\b(?:then|and then|also|now)\b)/i)
  return sentences.some((s) => {
    if (HOW_TO.test(s)) return false
    if (PRINT_ME.test(s) || WANT.test(s)) return true
    const marker = THREE_D.exec(s)
    if (!marker) return false
    for (const v of s.matchAll(VERB)) {
      const at = v.index ?? 0
      if (at > marker.index) break
      if (NOT.test(s.slice(0, at))) continue
      if (NOT_A_MODEL.test(s.slice(at + v[0].length))) continue
      return true
    }
    return false
  })
}

/** A request that's to be made from the user's notes ("based on the game manual", "for this competition", "from my notes"). */
export const FROM_NOTES =
  /\b(?:based on|according to|following|from|using|per|in|for|with)\s+(?:th(?:is|ese|e)|my|our)\b|\b(?:th(?:is|ese|e)|my|our)\s+(?:notes?|manual|rules?|rulebook|document|doc|pdf|specs?|specifications?|requirements|game|competition|challenge|contest|match|event|plans?)\b|\b(?:game|team)\s+manual\b|\b(?:above|described|mentioned)\b/i

/**
 * A command typed at the start of a chat message, which picks the route itself – for when the
 * AI can't choose tools (a small model) or chose wrong: "/3d a phone stand", "/todo call Sam",
 * "/ask make a 3D model checklist" (answer it, don't act on it).
 */
export function chatCommand(text: string): { command: '3d' | 'todo' | 'ask'; rest: string } | null {
  const m = /^\s*\/(3d|todo|ask)\b[\s:]*([\s\S]*)$/i.exec(text)
  if (!m) return null
  return { command: m[1].toLowerCase() as '3d' | 'todo' | 'ask', rest: m[2].trim() }
}

/** "please…", "can you…", "could you…": asking for something to be done, though it ends with "?" */
const POLITE = /^\s*(?:please\b|(?:can|could|would|will)\s+you\b)/i

/**
 * Reads like asking for something to be done ("make…", "add a to-do…", "can you design…"), not a
 * question about the notes ("what's due?", "how tall can the robot be?"). Only these are offered to
 * the AI to pick a tool for: a question goes straight to the answer, with no extra request.
 */
export function readsLikeRequest(text: string): boolean {
  const t = text.trim()
  if (!t) return false
  if (POLITE.test(t)) return true
  return !HOW_TO.test(t) && !/\?\s*$/.test(t)
}
