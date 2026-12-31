import { expect, it, vi } from 'vitest'

vi.mock('./bookText', () => ({ isEncryptedNote: (id: string) => id.startsWith('secret') }))
import { cardsLeaving } from './cardMaker'

const card = (noteId: string) => ({ id: '1', front: 'a', back: 'b', src: { noteId, find: 'its words' } })

it('cards out of an encrypted note don’t take its words along, except into an encrypted one', () => {
  expect(cardsLeaving([card('secret1')], 'plain1')).toEqual([{ id: '1', front: 'a', back: 'b' }])
  expect(cardsLeaving([card('secret1')], null)[0].src).toBeUndefined()
  expect(cardsLeaving([card('secret1')], 'secret1')[0].src).toBeDefined()
  expect(cardsLeaving([card('plain1')], 'plain2')[0].src).toBeDefined()
})
