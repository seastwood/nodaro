import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { FooterList } from './FooterList'

let root: Root | null = null
let host: HTMLElement

function render(id: string, n: number) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const items = Array.from({ length: n }, (_, i) => <a key={i} className="item">Note {i + 1}</a>)
  act(() => root!.render(<FooterList id={id} title="Linked from">{items}</FooterList>))
}
const items = () => host.querySelectorAll('.item').length
const toggle = () => host.querySelector<HTMLButtonElement>('.footer-list-toggle')!
const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('.footer-list-more')].find((b) => b.textContent === text)
const click = (b: HTMLElement | undefined) => {
  expect(b).toBeTruthy()
  act(() => b!.click())
}

afterEach(() => {
  act(() => root?.unmount())
  root = null
})

describe('FooterList (Linked from, Related notes)', () => {
  it('shows the title and the count', () => {
    render('linked', 3)
    expect(toggle().textContent).toBe('Linked from3')
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(items()).toBe(3)
    expect(host.querySelector('.footer-list-more')).toBeNull()
  })

  it('folds away from its heading, and unfolds again', () => {
    render('linked', 3)
    click(toggle())
    expect(items()).toBe(0)
    expect(host.querySelector('aside')!.classList.contains('closed')).toBe(true)
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    // the count still shows while it's folded
    expect(toggle().querySelector('small')!.textContent).toBe('3')
    click(toggle())
    expect(items()).toBe(3)
  })

  it('remembers the fold for every note, per list', () => {
    render('linked', 2)
    click(toggle())
    expect(localStorage.getItem('footer-closed:linked')).toBe('true')
    act(() => root!.unmount())
    render('linked', 4)
    expect(items()).toBe(0)
    act(() => root!.unmount())
    render('related', 4)
    expect(items()).toBe(4)
  })

  it('shows the first 5 of a long list, then "Show N more" and "Show fewer"', () => {
    render('related', 12)
    expect(items()).toBe(5)
    expect(button('Show fewer')).toBeUndefined()
    click(button('Show 7 more'))
    expect(items()).toBe(12)
    expect(button('Show 7 more')).toBeUndefined()
    click(button('Show fewer'))
    expect(items()).toBe(5)
  })

  it('exactly 5: no "Show more"', () => {
    render('related', 5)
    expect(items()).toBe(5)
    expect(host.querySelector('.footer-list-more')).toBeNull()
  })
})
