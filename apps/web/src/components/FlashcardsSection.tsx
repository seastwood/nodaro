import { CARD_GOALS, setCardGoal, useCardGoal } from '../lib/studyGoal'

/** Settings › General › Flash cards: how well to remember them, which sets how often they come back (core: fsrs.ts). */
export function FlashcardsSection() {
  const goal = useCardGoal()
  return (
    <section>
      <h3>Flash cards</h3>
      <label>
        Cards to still remember when they come back
        <select value={goal} onChange={(e) => setCardGoal(Number(e.target.value))}>
          {CARD_GOALS.map((g) => (
            <option key={g} value={g}>
              {Math.round(g * 100)} out of 100{g === 0.9 ? ' (suggested)' : ''}
            </option>
          ))}
        </select>
      </label>
      <p className="hint">Each card comes back just before you’d forget it, going by how you answered it so far. A higher number means studying more often. It counts from your next answer on each card.</p>
    </section>
  )
}
