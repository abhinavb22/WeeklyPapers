const { contextMenus, runtime, storage, action } = chrome

runtime.onInstalled.addListener(() => {
  contextMenus.create({ id: 'link', title: 'Add to Weekly Papers', contexts: ['link'], targetUrlPatterns: ['http://*/*', 'https://*/*'] })
})

/** The popup does the rest, so the browser asks only once whether it may open the app. */
contextMenus.onClicked.addListener(({ linkUrl }, tab) => {
  // Not waited for: Firefox opens a popup only straight after a click.
  void storage.session.set({ link: linkUrl })
  void action.openPopup({ windowId: tab.windowId })
})
