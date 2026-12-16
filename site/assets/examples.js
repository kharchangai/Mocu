const fa = document.documentElement.lang === 'fa'
for (const button of document.querySelectorAll('article button')) {
  button.hidden = false
  const label = button.textContent
  button.setAttribute('aria-live', 'polite')
  button.onclick = async () => {
    const prompt = button.previousElementSibling
    try {
      await navigator.clipboard.writeText(prompt.textContent)
      button.textContent = fa ? 'کپی شد' : 'Copied'
    } catch {
      const selection = window.getSelection()
      selection.selectAllChildren(prompt)
      button.textContent = fa ? 'متن را دستی کپی کنید' : 'Copy selected text manually'
    }
    setTimeout(() => { button.textContent = label }, 2500)
  }
}