/** Emoji that show as pictures: flags, joined ones (families), skin tones, and symbols made into one (❤️). */
const EMOJI =
  /\p{RI}\p{RI}|(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})|\p{Emoji_Presentation})(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*/gu

/** where the emoji in a text are */
export const findEmoji = (text: string) => [...text.matchAll(EMOJI)].map((m) => ({ from: m.index, to: m.index + m[0].length }))
