/* global Nodaro */
const $ = (id) => document.getElementById(id)

Nodaro.fromConfig().then((s) => {
  $('server').value = s.server
  $('key').value = s.key
})

$('form').addEventListener('submit', async (e) => {
  e.preventDefault()
  // a setup link pasted in either box: it holds both
  const link = Nodaro.parseSetupLink($('key').value) || Nodaro.parseSetupLink($('server').value)
  const s = link || { server: Nodaro.cleanServer($('server').value), key: $('key').value.trim() }
  $('server').value = s.server
  $('key').value = s.key
  $('status').className = ''
  $('status').textContent = 'Testing…'
  try {
    const folders = await Nodaro.folders(s)
    await Nodaro.save(s)
    $('status').className = 'ok'
    $('status').textContent = `Connected – ${folders.length} folder${folders.length === 1 ? '' : 's'}. Click the Nodaro button on any page to save it.`
  } catch (err) {
    $('status').className = 'error'
    $('status').textContent = err.message
  }
})
