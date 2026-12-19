import { describe, expect, it } from 'vitest'
import { needsYouIn } from '../src/aiTasks'

describe('needsYouIn: what a summary still leaves for the user', () => {
  it('finds "For you:" and "Steps for you:"', () => {
    expect(needsYouIn('Fixed it. For you: run `sudo nodaro-update`.')).toBe('run `sudo nodaro-update`.')
    expect(needsYouIn('Steps for you: 1. git push 2. restart')).toBe('1. git push 2. restart')
    expect(needsYouIn('Done. **For you:** reload the app')).toBe('reload the app')
  })
  it('finds "you need to run / test …" sentences', () => {
    expect(needsYouIn('Built it. You need to restart the server for it to load.')).toBe('You need to restart the server for it to load.')
  })
  it('leaves plain summaries alone', () => {
    expect(needsYouIn('Renamed it and updated the imports.')).toBeNull()
    expect(needsYouIn('Made it ready for you: nothing else changed')).toBeNull()
    expect(needsYouIn('Left uncommitted; all tests pass.')).toBeNull()
  })
})
