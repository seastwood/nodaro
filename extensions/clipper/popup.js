/* global ext, Nodaro */
const $ = (id) => document.getElementById(id)
const status = (text, kind) => {
  $('status').textContent = ''
  $('status').className = kind || ''
  if (typeof text === 'string') $('status').textContent = text
  else if (text) $('status').append(...text)
}
const openOptions = (e) => {
  if (e) e.preventDefault()
  ext.runtime.openOptionsPage()
  window.close()
}
$('open-options').addEventListener('click', openOptions)
$('settings-link').addEventListener('click', openOptions)

let tab = null

async function start() {
  const s = await Nodaro.fromConfig()
  if (!s.server || !s.key) {
    $('setup').hidden = false
    return
  }
  $('main').hidden = false
  $('tidy').checked = Boolean(s.tidy)
  ;[tab] = await ext.tabs.query({ active: true, currentWindow: true })
  if (!tab || !/^https?:/i.test(tab.url || '')) {
    status('Only web pages (http:// or https://) can be saved.', 'error')
    $('save-page').disabled = $('to-newspaper').disabled = true
    return
  }
  $('page-title').textContent = tab.title || tab.url
  // something selected on the page: offer that first
  Nodaro.inTab(tab.id, 'info')
    .then((info) => {
      $('save-selection').hidden = !info.hasSelection
      if (info.hasSelection) $('save-page').classList.remove('primary')
      else $('save-page').classList.add('primary')
    })
    .catch(() => $('save-page').classList.add('primary'))
  // the folders (the last one used is picked)
  Nodaro.folders(s)
    .then((list) => {
      for (const f of list) $('folder').append(new Option(f.label, f.id, false, f.id === s.folderId))
    })
    .catch((e) => status(e.message, 'error'))
}

$('folder').addEventListener('change', () => Nodaro.save({ folderId: $('folder').value }))
$('tidy').addEventListener('change', () => Nodaro.save({ tidy: $('tidy').checked }))

async function save(what) {
  $('save-page').disabled = $('save-selection').disabled = true
  status('Sending…')
  try {
    const job = await Nodaro.clip(tab, what)
    status('Saving it as a note…')
    const s = await Nodaro.settings()
    const done = await Nodaro.finished(job.id, 3)
    if (!done) return status('Sent – it’ll be a note in a moment (see Jobs in Nodaro).', 'ok')
    if (done.status !== 'done') return status(done.error || 'It couldn’t be saved.', 'error')
    const noteId = done.result && done.result.noteId
    const link = document.createElement('a')
    link.textContent = 'Open the note'
    link.href = Nodaro.noteUrl(s.server, noteId)
    link.target = '_blank'
    status(noteId ? ['Saved. ', link] : 'Saved.', 'ok')
  } catch (e) {
    status(e.message, 'error')
  } finally {
    $('save-page').disabled = $('save-selection').disabled = false
  }
}
$('save-page').addEventListener('click', () => save('page'))
$('save-selection').addEventListener('click', () => save('selection'))
$('to-newspaper').addEventListener('click', async () => {
  $('to-newspaper').disabled = true
  status('Sending…')
  try {
    status('Added. ' + (await Nodaro.toNewspaper(tab.url, tab.title)), 'ok')
  } catch (e) {
    status(e.message, 'error')
    $('to-newspaper').disabled = false
  }
})

start()
