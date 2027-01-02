/*
 * Right-click menu and keyboard shortcut: save without opening the popup.
 * Chrome runs this as a service worker (clip.js is loaded here);
 * Firefox and Safari load clip.js first from the manifest.
 */
/* global ext, Nodaro, importScripts */
if (typeof Nodaro === 'undefined') importScripts('clip.js')

ext.runtime.onInstalled.addListener((details) => {
  ext.contextMenus.removeAll(() => {
    ext.contextMenus.create({ id: 'page', title: 'Save page to Nodaro', contexts: ['page'] })
    ext.contextMenus.create({ id: 'selection', title: 'Save selection to Nodaro', contexts: ['selection'] })
    ext.contextMenus.create({ id: 'link', title: 'Save linked page to Nodaro', contexts: ['link'] })
    ext.contextMenus.create({ id: 'page-newspaper', title: 'Add page to my newspaper', contexts: ['page'] })
    ext.contextMenus.create({ id: 'link-newspaper', title: 'Add linked page to my newspaper', contexts: ['link'] })
  })
  // downloaded from Nodaro's settings: already connected; otherwise ask for the server and key
  Nodaro.fromConfig().then((s) => {
    if (details.reason === 'install' && !(s.server && s.key)) ext.runtime.openOptionsPage()
  })
})

function notify(title, message) {
  ext.notifications.create({ type: 'basic', iconUrl: 'icons/icon.png', title, message })
}

async function run(tab, what, linkUrl) {
  try {
    const job = await Nodaro.clip(tab, what, linkUrl)
    notify('Saving to Nodaro…', job.title)
    const done = await Nodaro.finished(job.id, 4)
    if (done && done.status === 'done') notify('Saved to Nodaro', job.title)
    else if (done) notify('Couldn’t save it', done.error || job.title)
  } catch (e) {
    notify('Couldn’t save it', e.message)
  }
}

async function toNewspaper(url, title) {
  try {
    notify('Added to your newspaper', await Nodaro.toNewspaper(url, title))
  } catch (e) {
    notify('Couldn’t add it', e.message)
  }
}

ext.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'page-newspaper') toNewspaper(tab.url, tab.title)
  else if (info.menuItemId === 'link-newspaper') toNewspaper(info.linkUrl)
  else if (info.menuItemId === 'link') run(tab, 'link', info.linkUrl)
  else if (info.menuItemId === 'selection') run(tab, 'selection')
  else run(tab, 'page')
})

// the shortcut: the selection if there is one, else the page
ext.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'save-page') return
  if (!tab) [tab] = await ext.tabs.query({ active: true, currentWindow: true })
  if (tab) run(tab, 'selection')
})
