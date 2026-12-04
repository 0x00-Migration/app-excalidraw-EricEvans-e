import { expect, test } from 'acdev/test'

async function drawRectangle(app: NonNullable<import('acdev/test').Fixtures['app']>) {
  await app.getByRole('button', {name: 'Rectangle'}).click()
  const canvas = app.locator('canvas.excalidraw__canvas.interactive')
  const bounds = await canvas.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return {left: rect.left, top: rect.top, width: rect.width, height: rect.height}
  })
  const startX = bounds.left + bounds.width * 0.42
  const startY = bounds.top + bounds.height * 0.38
  await app.mouse.move(startX, startY)
  await app.mouse.down()
  await app.mouse.move(startX + 130, startY + 90, {steps: 6})
  await app.mouse.up()
  await app.getByRole('button', {name: 'Selection'}).click()
  await expect(app.locator('.excalidraw__canvas.interactive')).toBeVisible()
}

test('creates a read-only share and opens it from the Dopame link control', {timeout: 120000}, async ({app, acde}) => {
  const window = app!
  await expect(window.getByRole('button', {name: 'Rectangle'})).toBeVisible()
  await drawRectangle(window)

  await window.getByRole('button', {name: 'Share'}).click()
  await window.getByRole('button', {name: 'Export to Link'}).click()
  await expect(window.getByRole('dialog')).toBeVisible()
  await window.getByRole('button', {name: 'Copy link'}).click()
  const shareLink = await acde.clipboard()
  expect(shareLink).toMatch(/^excalidraw:\/\/share\/[A-Za-z0-9_-]+#[A-Za-z0-9_-]{22}$/)

  await window.keyboard.press('Escape')
  await window.locator('canvas.excalidraw__canvas.interactive').click()
  await window.keyboard.press('Control+a')
  await window.keyboard.press('Backspace')
  await window.getByRole('button', {name: '打开链接 / 加入房间'}).click()
  await window.getByLabel('房间链接或只读分享链接').fill(shareLink)
  await window.getByRole('button', {name: '打开', exact: true}).click()

  await expect(window.locator('canvas.excalidraw__canvas.interactive')).toBeVisible()
  await expect(window.getByRole('button', {name: 'Rectangle'})).toHaveCount(0)
  await window.getByRole('button', {name: '打开链接 / 加入房间'}).click()
  await expect(window.getByRole('button', {name: '返回本地画布'})).toBeVisible()
})

test('starts collaboration and asks in the page before stopping the room', {timeout: 120000}, async ({app}) => {
  const window = app!
  await drawRectangle(window)
  await window.getByRole('button', {name: 'Share'}).click()
  await window.getByRole('button', {name: 'Start session'}).click()
  await expect.poll(() => window.evaluate('location.hash')).toMatch(/^#room=/)

  await window.getByRole('button', {name: 'Stop session'}).last().click()
  await expect(window.getByRole('heading', {name: 'Stop session'})).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(window.getByRole('button', {name: 'Stop session'})).toBeVisible()

  await window.getByRole('button', {name: 'Stop session'}).last().click()
  await expect(window.getByRole('heading', {name: 'Stop session'})).toBeVisible()
  await window.getByRole('button', {name: 'Stop session', exact: true}).last().click()
  await expect.poll(() => window.evaluate('location.hash')).not.toMatch(/^#room=/)
  await expect(window.getByRole('button', {name: 'Rectangle'})).toBeVisible()
})
