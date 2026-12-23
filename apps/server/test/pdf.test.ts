import { describe, expect, it } from 'vitest'
import { pdfSections } from '../src/pdf'
import { figurePdf, makePdf, manualPdf, placedPdf } from './pdfHelper'

describe('a PDF manual', () => {
  it('keeps a rule’s number ("R12.") – it isn’t a list marker', async () => {
    const pdf = makePdf([[[24, '7 Robot Rules'], [11, 'R11. Lubricants may be used only to reduce friction.'], [11, 'R12. BUMPERS are required.'], [11, 'a) a lettered item'], [11, 'b) another one']]])
    const html = (await pdfSections(pdf)).sections[0].html
    expect(html).toContain('R11. Lubricants may be used only to reduce friction.')
    expect(html).toContain('R12. BUMPERS are required.')
    expect(html).toContain('<li>a lettered item</li>')
  })

  it('is split at its chapters, with its sections, lists and paragraphs – without running headers and page numbers', async () => {
    const r = await pdfSections(manualPdf())
    expect(r.pages).toBe(4)
    expect(r.sections.map((s) => s.title)).toEqual(['1 Introduction', '6 Game Rules', '9 Robot Rules'])
    const intro = r.sections[0].html
    expect(intro).toContain('<p>Welcome to the game. Teams build robots to play matches on a field.</p>')
    expect(intro).toContain('<ul><li>Read every rule</li><li>Ask questions in the Q&amp;A</li></ul>')
    const rules = r.sections[1].html
    expect(rules).toMatch(/<h2>6\.1 Fouls<\/h2>/)
    expect(rules).toMatch(/<h2>6\.2 Scoring<\/h2>/)
    // a word hyphenated across lines, and a sentence across a page
    expect(rules).toContain('frame perimeter. Violation: minor foul. This rule continues on the next page with more detail about extension.')
    expect(r.sections[1].pages).toEqual([2, 3])
    for (const s of r.sections) {
      expect(s.html).not.toContain('GAME MANUAL')
      expect(s.html).not.toMatch(/Page \d/)
    }
  })
})

describe('figures', () => {
  it('a drawing under its caption becomes a picture there, its labels out of the text', async () => {
    const { sections } = await pdfSections(figurePdf())
    const html = sections.map((s) => s.html).join('')
    const img = /<img src="data:image\/png;base64,([^"]+)" alt="Figure 8-3 BUMPER coverage requirements">/.exec(html)
    expect(img).toBeTruthy()
    const png = Buffer.from(img![1], 'base64')
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    // between the caption and the next rule, in that order
    expect(html.indexOf('Figure 8-3 BUMPER coverage')).toBeLessThan(html.indexOf('<img'))
    expect(html.indexOf('<img')).toBeLessThan(html.indexOf('R402'))
    // the drawing's label is in the picture, not the text
    expect(html).not.toContain('ROBOT PERIMETER')
  })
})

describe('layout', () => {
  it('columns side by side become a table – not lines that run across them', async () => {
    const pdf = placedPdf([
      [
        [72, 700, 16, '1 Introduction', 'b'],
        [72, 670, 11, 'Our purpose, vision and mission:'],
        [90, 640, 11, 'Purpose', 'b'],
        [280, 640, 11, 'Vision', 'b'],
        [470, 640, 11, 'Mission', 'b'],
        [40, 620, 11, 'We exist to prepare the young'],
        [40, 606, 11, 'people of today for the world of'],
        [40, 592, 11, 'tomorrow.'],
        [230, 620, 11, 'To transform our culture by'],
        [230, 606, 11, 'creating a world where science'],
        [230, 592, 11, 'is celebrated.'],
        [420, 620, 11, 'The mission is to provide'],
        [420, 606, 11, 'programs that give young people'],
        [420, 592, 11, 'a better world.'],
        [72, 550, 11, 'Teams then build robots across the whole width of the page to play matches.'],
      ],
    ])
    const html = (await pdfSections(pdf)).sections[0].html
    expect(html).toContain(
      '<table><tr><th>Purpose</th><th>Vision</th><th>Mission</th></tr><tr><td>We exist to prepare the young people of today for the world of tomorrow.</td><td>To transform our culture by creating a world where science is celebrated.</td><td>The mission is to provide programs that give young people a better world.</td></tr></table>',
    )
    expect(html).toContain('<p>Teams then build robots across the whole width of the page to play matches.</p>')
  })

  it('keeps italic and bold words, and lists inside lists', async () => {
    const pdf = placedPdf([
      [
        [72, 700, 16, '1 Introduction', 'b'],
        [72, 670, 11, 'Read the '],
        [118, 670, 11, 'FIRST', 'i'],
        [150, 670, 11, ' manual, '],
        [195, 670, 11, 'every word', 'b'],
        [255, 670, 11, ' of it.'],
        [54, 640, 11, '-'],
        [72, 640, 11, 'first item'],
        [54, 626, 11, '-'],
        [72, 626, 11, 'second item'],
        [90, 612, 11, 'o'],
        [108, 612, 11, 'nested item'],
        [54, 598, 11, '-'],
        [72, 598, 11, 'third item'],
      ],
    ])
    const html = (await pdfSections(pdf)).sections[0].html
    expect(html).toContain('<p>Read the <em>FIRST</em> manual, <strong>every word</strong> of it.</p>')
    expect(html).toContain('<ul><li>first item</li><li>second item<ul><li>nested item</li></ul></li><li>third item</li></ul>')
  })

  it('leaves out a running header that names each page’s section, and isn’t titled "Contents"', async () => {
    const r = await pdfSections(
      makePdf([
        [[8, 'Section 1 Introduction Version 2 1 of 3'], [24, 'Contents'], [11, '1 Introduction 2'], [11, '6 Game Rules 3']],
        [[8, 'Section 1 Introduction Version 2 2 of 3'], [24, '1 Introduction'], [11, 'Welcome to the game.']],
        [[8, 'Section 6 Game Rules Version 2 3 of 3'], [24, '6 Game Rules'], [11, 'Robots may not damage the field.']],
      ]),
    )
    expect(r.title).toBe('')
    const html = r.sections.map((s) => s.html).join('')
    expect(html).not.toContain('Version 2')
    expect(html).toContain('<p>Welcome to the game.</p>')
  })
})

describe('tables', () => {
  /** Table 6-4 of the FRC manual, smaller: a two-line header, cells merged across and down. */
  const points: Parameters<typeof placedPdf>[0][0] = [
    [72, 740, 16, '1 Scoring', 'b'],
    [72, 715, 11, 'The points are in this table, for every match that the teams play.'],
    [255, 685, 11, 'MATCH points', 'b'],
    [405, 685, 11, 'Ranking', 'b'],
    [405, 671, 11, 'Points', 'b'],
    [255, 665, 11, 'AUTO', 'b'],
    [330, 665, 11, 'TELEOP', 'b'],
    [77, 645, 11, 'TOWER', 'b'],
    [135, 645, 11, 'LEVEL 1 (2 max'],
    [135, 632, 11, 'in AUTO)'],
    [255, 645, 11, '15'],
    [330, 645, 11, '10'],
    [135, 605, 11, 'LEVEL 2'],
    [255, 605, 11, '-'],
    [330, 605, 11, '20'],
    [77, 585, 11, 'WIN:', 'b'],
    [110, 585, 11, 'more points than the other side'],
    [405, 585, 11, '3'],
    [72, 540, 11, 'Text after the table goes on as a paragraph of its own, below it.'],
  ]
  // [x0, y0, x1, y1]
  const borders = [
    [72, 700, 460, 700],
    [250, 680, 400, 680],
    [72, 660, 460, 660],
    [130, 620, 400, 620],
    [72, 600, 460, 600],
    [72, 580, 460, 580],
    [72, 580, 72, 700],
    [130, 600, 130, 700],
    [250, 600, 250, 700],
    [325, 600, 325, 680],
    [400, 580, 400, 700],
    [460, 580, 460, 700],
  ]
  const want =
    '<table><tr><th></th><th></th><th>MATCH points – AUTO</th><th>MATCH points – TELEOP</th><th>Ranking Points</th></tr>' +
    '<tr><td><strong>TOWER</strong></td><td>LEVEL 1 (2 max in AUTO)</td><td>15</td><td>10</td><td></td></tr>' +
    '<tr><td><strong>TOWER</strong></td><td>LEVEL 2</td><td>-</td><td>20</td><td></td></tr>' +
    '<tr><td><strong>WIN:</strong> more points than the other side</td><td></td><td></td><td></td><td>3</td></tr></table>'

  it.each([
    ['lines', borders.map(([a, b, c, d]) => `${a} ${b} m ${c} ${d} l S`).join('\n')],
    ['thin filled boxes', borders.map(([a, b, c, d]) => `${a} ${b} ${Math.max(0.5, c - a)} ${Math.max(0.5, d - b)} re f`).join('\n')],
  ])('with borders drawn as %s: merged cells and a two-line header', async (_, drawn) => {
    // the last row's text stands inside it, the rows above in theirs
    const html = (await pdfSections(placedPdf([points.map((q) => (q[1] === 605 ? [q[0], 607, q[2], q[3], q[4]] : q) as (typeof points)[0])], drawn))).sections[0].html
    expect(html).toContain(want)
    expect(html).toContain('<p>Text after the table goes on as a paragraph of its own, below it.</p>')
    expect(html).not.toMatch(/<h[2-6]>/)
  })

  it('without borders: a header over two lines is one header row', async () => {
    const pdf = placedPdf([
      [
        [72, 740, 16, '1 Points', 'b'],
        [72, 700, 11, 'Type', 'b'],
        [220, 700, 11, 'Regional and', 'b'],
        [380, 700, 11, 'Championship', 'b'],
        [220, 686, 11, 'District Events', 'b'],
        [380, 686, 11, 'Events', 'b'],
        [72, 666, 11, 'Energized'],
        [220, 666, 11, '100'],
        [380, 666, 11, '360'],
        [72, 646, 11, 'Traversal'],
        [220, 646, 11, '50'],
        [380, 646, 11, '70'],
      ],
    ])
    const html = (await pdfSections(pdf)).sections[0].html
    expect(html).toContain('<table><tr><th>Type</th><th>Regional and District Events</th><th>Championship Events</th></tr><tr><td>Energized</td><td>100</td><td>360</td></tr><tr><td>Traversal</td><td>50</td><td>70</td></tr></table>')
  })

  it('a bold row of columns by itself isn’t a heading – a bold line is', async () => {
    const pdf = placedPdf([
      [
        [72, 740, 16, '1 Sorting', 'b'],
        [72, 710, 11, 'Teams are sorted in the order that the table below gives them.'],
        [72, 670, 11, 'Order', 'b'],
        [220, 670, 11, 'Sort Criteria', 'b'],
        [72, 630, 11, 'This is text that runs under both of the columns, all the way across.'],
        [72, 590, 11, 'Ties', 'b'],
        [72, 570, 11, 'When two teams are the same, the order they have is random.'],
      ],
    ])
    const html = (await pdfSections(pdf)).sections[0].html
    expect(html).toContain('<p><strong>Order Sort Criteria</strong></p>')
    expect(html).toMatch(/<h\d>Ties<\/h\d>/)
  })
})
