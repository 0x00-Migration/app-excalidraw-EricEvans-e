import { expect, test } from 'acdev/test'
import type { AppWindow } from 'acdev/test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { decryptData } from '../src/crypto/aes-gcm.js'
import { parseDopameLink } from '../src/dopame/links.js'

const imageFixture = fileURLToPath(new URL('../upstream/excalidraw/public/screenshots/collaboration.png', import.meta.url))
const linkEntry = '打开链接 / 加入房间'
const checkpointEntry = '画布检查点'

async function openMainMenu(app: AppWindow) {
  await app.getByRole('button', {name: 'Menu', exact: true}).click()
}

async function openLinkDialog(app: AppWindow) {
  await openMainMenu(app)
  await app.getByRole('menuitem', {name: linkEntry, exact: true}).click()
}

async function dismissCollaborationDialog(app: AppWindow) {
  const point = await app.locator('.Modal__background').evaluate((element) => {
    const bounds = element.getBoundingClientRect()
    return {x: bounds.left + 12, y: bounds.top + 12}
  })
  await app.mouse.click(point.x, point.y)
  await expect(app.getByRole('heading', {name: 'Live collaboration'})).toHaveCount(0)
}

async function drawRectangle(app: AppWindow) {
  await app.getByRole('button', {name: 'Rectangle'}).click()
  const canvas = app.locator('canvas.excalidraw__canvas.interactive')
  const start = await canvas.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return {x: rect.left + rect.width * 0.42, y: rect.top + rect.height * 0.38}
  })
  await app.mouse.move(start.x, start.y)
  await app.mouse.down()
  await app.mouse.move(start.x + 130, start.y + 90, {steps: 6})
  await app.mouse.up()
  await app.getByRole('button', {name: 'Selection'}).click()
}

test('inserts a rectangle from the semantic menu without a canvas drag', {timeout: 120000}, async ({app}) => {
  const window = app!
  await openMainMenu(window)
  await window.getByRole('menuitem', {name: '插入矩形', exact: true}).click()
  await expect(window.getByRole('region', {name: 'Selected shape actions'})).toBeVisible()
  await expect(window.getByRole('button', {name: 'Undo'})).toBeEnabled()
})

test('inserts a local image from Pictures into the collaboration room', {timeout: 120000}, async ({app, acde}) => {
  const window = app!
  const web = await window.web()
  const fixtureName = `codex-image-picker-${randomUUID()}.png`
  const fixtureData = (await readFile(imageFixture)).toString('base64')
  await acde.evaluate(web, `import("acde:fs").then(async ({ fs }) => {
    const pictures = (await fs.roots()).find((root) => root.id === "pictures")
    if (!pictures || pictures.mode !== "writable") {
      throw new Error("The isolated Pictures test root is unavailable")
    }
    const bytes = Uint8Array.from(atob("${fixtureData}"), (character) => character.charCodeAt(0))
    await fs.writeFile(pictures.id, "${fixtureName}", bytes)
  })`)

  try {
    await window.getByRole('button', {name: 'Share'}).click()
    await window.getByRole('button', {name: 'Start session'}).click()
    await expect.poll(() => window.evaluate('location.hash')).toMatch(/^#room=/)
    await expect(window.getByRole('heading', {name: 'Live collaboration'})).toBeVisible()
    await dismissCollaborationDialog(window)

    await openMainMenu(window)
    await expect(window.getByRole('menuitem', {name: checkpointEntry, exact: true})).toHaveCount(0)
    await expect(window.getByRole('menuitem', {name: '插入本地图片', exact: true})).toBeVisible()
    await window.getByRole('menuitem', {name: '插入本地图片', exact: true}).click()
    await expect(window.getByRole('heading', {name: '插入本地图片', exact: true})).toBeVisible()
    const imageUpload = window.waitForRequest(/\/api\/rooms\/.+\/files\//, {method: 'PUT', timeout: 15000})
    await window.getByRole('button', {name: `插入图片 ${fixtureName}`, exact: true}).click()
    expect((await imageUpload).status).toBe(204)
    await expect(window.getByRole('region', {name: 'Selected shape actions'})).toBeVisible()
    await expect(window.getByRole('button', {name: 'Undo'})).toBeEnabled()
  } finally {
    await acde.evaluate(web, `import("acde:fs").then(({ fs }) => fs.delete("pictures", "${fixtureName}"))`)
  }
})

test('restores a named local checkpoint with an embedded image after reload', {timeout: 120000}, async ({app}) => {
  const window = app!
  const name = '评审 / 本地草图'
  const openCheckpoints = async () => {
    await openMainMenu(window)
    await window.getByRole('menuitem', {name: checkpointEntry, exact: true}).click()
  }
  const sceneTypes = () => window.evaluate(
    'JSON.parse(localStorage.getItem("excalidraw") || "[]").map(element => element.type)',
  )

  await drawRectangle(window)
  const canvas = window.locator('canvas.excalidraw__canvas.interactive')
  const position = await canvas.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return {x: rect.left + rect.width * 0.68, y: rect.top + rect.height * 0.38}
  })
  await window.drop(imageFixture, position)
  await expect.poll(sceneTypes).toEqual(['rectangle', 'image'])
  await openCheckpoints()
  await window.getByLabel('检查点名称').fill(name)
  await window.getByRole('button', {name: '保存检查点', exact: true}).click()
  await expect(window.getByRole('status')).toContainText('已保存检查点')
  await window.getByRole('button', {name: '完成', exact: true}).click()
  await canvas.click()
  await window.keyboard.press('Control+a')
  await window.keyboard.press('Backspace')
  await expect.poll(sceneTypes).toEqual([])
  await window.reload()
  await openCheckpoints()
  const restore = window.getByRole('button', {name: `恢复 ${name}`, exact: true})
  await restore.click()
  await window.getByRole('button', {name: '取消', exact: true}).click()
  await expect.poll(sceneTypes).toEqual([])
  await restore.click()
  await window.getByRole('button', {name: '确认恢复', exact: true}).click()
  await expect.poll(sceneTypes).toEqual(['rectangle', 'image'])
  await expect.poll(() => window.evaluate(`(() => {
    const canvas = document.querySelector('canvas.excalidraw__canvas.static')
    if (!canvas) return false
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] && Math.abs(data[index] - data[index + 2]) > 24) return true
    }
    return false
  })()`)).toBe(true)
  const undo = window.getByRole('button', {name: 'Undo', exact: true})
  await undo.click()
  await expect.poll(sceneTypes).toEqual([])

  await openCheckpoints()
  await window.getByRole('button', {name: `删除 ${name}`, exact: true}).click()
  await window.getByRole('button', {name: '确认删除', exact: true}).click()
  await expect(window.getByRole('status')).toContainText('已删除检查点')
  await window.getByRole('button', {name: '完成', exact: true}).click()
  await openCheckpoints()
  await expect(window.getByText('此设备还没有画布检查点。')).toBeVisible()
})

test('opens a read-only share with its image from the Excalidraw menu', {timeout: 120000}, async ({app, acde}) => {
  const window = app!
  await expect(window.getByRole('menuitem', {name: linkEntry})).toHaveCount(0)
  await drawRectangle(window)

  const web = await window.web()
  const canvas = window.locator('canvas.excalidraw__canvas.interactive')
  const imagePosition = await canvas.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return {x: rect.left + rect.width * 0.68, y: rect.top + rect.height * 0.38}
  })
  await acde.drop(imageFixture, {web, ...imagePosition})

  await window.getByRole('button', {name: 'Share'}).click()
  const imageUpload = window.waitForRequest(/\/api\/shares\/.+\/files\//, {method: 'PUT', timeout: 15000})
  await window.getByRole('button', {name: 'Export to Link'}).click()
  await window.getByRole('button', {name: 'Copy link'}).click()
  expect((await imageUpload).status).toBe(204)
  const shareLink = await acde.clipboard()
  expect(shareLink).toMatch(/^excalidraw:\/\/share\/[A-Za-z0-9_-]+#[A-Za-z0-9_-]{22}$/)

  await window.keyboard.press('Escape')
  await canvas.click()
  await window.keyboard.press('Control+a')
  await window.keyboard.press('Backspace')

  await openLinkDialog(window)
  await window.getByLabel('房间链接或只读分享链接').fill(shareLink)
  const imageDownload = window.waitForRequest(/\/api\/shares\/.+\/files\//, {method: 'GET', timeout: 15000})
  await window.getByRole('button', {name: '打开', exact: true}).click()
  expect((await imageDownload).status).toBe(200)
  await expect(canvas).toBeVisible()
  await expect(window.getByRole('button', {name: 'Rectangle'})).toHaveCount(0)
  await openMainMenu(window)
  await expect(window.getByRole('menuitem', {name: checkpointEntry, exact: true})).toHaveCount(0)
  await expect(window.getByRole('menuitem', {name: '插入矩形', exact: true})).toHaveCount(0)
  await expect(window.getByRole('menuitem', {name: '插入本地图片', exact: true})).toHaveCount(0)
  await window.keyboard.press('Escape')
  await openLinkDialog(window)
  await window.getByRole('button', {name: '返回本地画布'}).click()
  await expect(window.getByRole('button', {name: 'Rectangle'})).toBeVisible()
})

test('selects the collaboration name and full room link with the mouse', {timeout: 120000}, async ({app, acde}) => {
  const window = app!
  await window.getByRole('button', {name: 'Share'}).click()
  await window.getByRole('button', {name: 'Start session'}).click()

  const name = window.getByPlaceholder('Your name')
  await name.fill('Manual QA')
  await name.dblclick()
  const nameSelection = await name.evaluate((element: HTMLInputElement) =>
    element.value.slice(element.selectionStart ?? 0, element.selectionEnd ?? 0),
  )

  const link = window.locator('.ShareDialog__active__linkRow input')
  await link.click()
  const linkSelection = await link.evaluate((element: HTMLInputElement) => ({
    length: element.value.length,
    start: element.selectionStart,
    end: element.selectionEnd,
    readOnly: element.readOnly,
  }))
  expect({nameSelection, linkSelection}).toEqual({
    nameSelection: 'Manual QA',
    linkSelection: {length: linkSelection.length, start: 0, end: linkSelection.length, readOnly: true},
  })
  await name.dblclick()
  await window.keyboard.type('Renamed')
  expect(await name.value()).toBe('Renamed')

  await window.getByRole('button', {name: 'Copy link'}).click()
  const copied = await acde.clipboard()
  expect(copied).toMatch(/^excalidraw:\/\/room\/[A-Za-z0-9_-]+#[A-Za-z0-9_-]{22}$/)
  expect(copied.length).toBe(linkSelection.length)
})

test('starts collaboration and asks in the page before stopping the room', {timeout: 120000}, async ({app}) => {
  const window = app!
  await drawRectangle(window)
  await window.getByRole('button', {name: 'Share'}).click()
  await window.getByRole('button', {name: 'Start session'}).click()
  await expect.poll(() => window.evaluate('location.hash')).toMatch(/^#room=/)

  const stop = window.getByRole('button', {name: 'Stop session', exact: true})
  const confirmation = window.getByRole('heading', {name: 'Stop session', exact: true})
  await stop.last().click()
  await expect(confirmation).toBeVisible()
  await window.keyboard.press('Escape')
  await expect.poll(() => window.evaluate('location.hash')).toMatch(/^#room=/)
  await expect(stop).toBeVisible()

  await stop.last().click()
  await expect(confirmation).toBeVisible()
  await stop.last().click()
  await expect.poll(() => window.evaluate('location.hash')).not.toMatch(/^#room=/)
  await expect(window.getByRole('button', {name: 'Rectangle'})).toBeVisible()
})

test('remembers and rejoins a room through the menu after reload', {timeout: 120000}, async ({app}) => {
  const window = app!
  const rejoin = window.getByRole('button', {name: '重新加入上次房间', exact: true})
  const live = window.getByRole('heading', {name: 'Live collaboration'})
  await openLinkDialog(window)
  await expect(rejoin).toHaveCount(0)
  await window.getByRole('button', {name: '取消', exact: true}).click()

  await window.getByRole('button', {name: 'Share'}).click()
  await window.getByRole('button', {name: 'Start session'}).click()
  await expect.poll(() => window.evaluate('location.hash.startsWith("#room=")')).toBe(true)
  const originalRoom = await window.evaluate('location.hash')
  await expect(live).toBeVisible()
  await dismissCollaborationDialog(window)
  await expect(live).toHaveCount(0)

  await openLinkDialog(window)
  await window.getByRole('button', {name: '记住此房间', exact: true}).click()
  await expect(window.getByRole('status')).toContainText('已记住此房间')
  await window.getByRole('button', {name: '取消', exact: true}).click()
  await window.getByRole('button', {name: /^Share/}).click()
  const stop = window.getByRole('button', {name: 'Stop session', exact: true})
  await stop.last().click()
  await stop.last().click()
  await expect.poll(() => window.evaluate('location.hash')).not.toMatch(/^#room=/)

  await window.reload()
  await openLinkDialog(window)
  await rejoin.click()
  await expect.poll(async () => (await window.evaluate('location.hash')) === originalRoom).toBe(true)
  await openLinkDialog(window)
  const forget = window.getByRole('button', {name: '忘记上次房间', exact: true})
  const confirmForget = window.getByRole('button', {name: '确认忘记', exact: true})
  const keepRoom = window.getByRole('button', {name: '保留房间记录', exact: true})
  await forget.click()
  await expect(keepRoom).toBeFocused()
  await keepRoom.click()
  await expect(forget).toBeVisible()
  await forget.click()
  await expect(confirmForget).toBeVisible()
  await confirmForget.click()
  await expect(window.getByRole('status')).toContainText('已忘记上次房间')
  await expect(forget).toHaveCount(0)
  await expect.poll(async () => (await window.evaluate('location.hash')) === originalRoom).toBe(true)

  await window.getByRole('button', {name: '取消', exact: true}).click()
  await openLinkDialog(window)
  await expect(forget).toHaveCount(0)
})

test('copies an encrypted room revision and its image into a separate room', {timeout: 240000}, async ({app, acde}) => {
  const window = app!
  const roomScene = async (hash?: string) => {
    const [roomId, key] = (hash ?? await window.evaluate<string>('location.hash')).slice(6).split(',')
    const scene = await window.evaluate<{revision: number; iv: string; ciphertext: string} | null>(
      `fetch(${JSON.stringify('/api/rooms/' + roomId + '/scene')}, {cache: 'no-store'}).then(
        (response) => response.ok ? response.json() : null
      )`,
    )
    if (!scene) return null
    const {revision, iv, ciphertext} = scene
    const cleartext = await decryptData(
      Buffer.from(iv, 'base64url'),
      Buffer.from(ciphertext, 'base64url'),
      key,
    )
    const elements = JSON.parse(new TextDecoder().decode(cleartext)) as {
      isDeleted: boolean; type: string; status?: string
    }[]
    return {
      revision,
      types: elements.filter((element) => !element.isDeleted).map((element) => element.type),
      hasSavedImage: elements.some((element) =>
        element.type === 'image' && !element.isDeleted && element.status === 'saved',
      ),
    }
  }
  const renderedImage = () => window.evaluate(`(() => {
    const canvas = document.querySelector('canvas.excalidraw__canvas.static')
    if (!canvas) return false
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index + 3] > 0 && Math.abs(pixels[index] - pixels[index + 2]) > 24) return true
    }
    return false
  })()`)

  await drawRectangle(window)
  await window.getByRole('button', {name: 'Share'}).click()
  await window.getByRole('button', {name: 'Start session'}).click()
  await expect.poll(() => window.evaluate('location.hash')).toMatch(/^#room=/)
  await dismissCollaborationDialog(window)

  const canvas = window.locator('canvas.excalidraw__canvas.interactive')
  const position = await canvas.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return {x: rect.left + rect.width * 0.68, y: rect.top + rect.height * 0.38}
  })
  await window.drop(imageFixture, position)
  await expect.poll(() => roomScene(), {timeout: 50000}).toMatchObject({
    types: ['rectangle', 'image'],
    hasSavedImage: true,
  })
  const original = (await roomScene())!

  await canvas.click()
  await window.keyboard.press('Control+a')
  await window.keyboard.press('Backspace')
  await expect.poll(() => roomScene(), {timeout: 50000}).toMatchObject({types: [], hasSavedImage: false})
  const source = (await roomScene())!
  const originalHash = await window.evaluate<string>('location.hash')

  await openLinkDialog(window)
  await window.getByRole('button', {name: '查看房间历史', exact: true}).click()
  const copyVersion = window.getByRole('button', {name: `复制版本 ${original.revision}`, exact: true})
  await copyVersion.click()
  await window.getByRole('button', {name: '取消', exact: true}).click()
  expect(await roomScene()).toEqual(source)
  await copyVersion.click()
  const imageRead = window.waitForRequest(/\/api\/rooms\/.+\/files\//, {method: 'GET', timeout: 15000})
  await window.getByRole('button', {name: '创建协作副本', exact: true}).click()
  expect((await imageRead).status).toBe(200)
  const copyField = window.getByLabel('协作副本链接')
  const copyLink = await copyField.evaluate((input: HTMLInputElement) => input.value)
  const newRoom = parseDopameLink(copyLink)
  expect(newRoom?.kind).toBe('room')
  expect(newRoom?.id === originalHash.slice(6).split(',')[0]).toBe(false)
  expect(newRoom?.key === originalHash.split(',')[1]).toBe(false)
  expect(await roomScene(newRoom!.hash)).toEqual({
    revision: 1, types: original.types, hasSavedImage: true,
  })
  expect(await roomScene()).toEqual(source)

  const stopped = await acde.action('excalidraw', 'stop_collaboration', {})
  expect('ok' in stopped && stopped.ok).toBe(true)
  const joined = await acde.action('excalidraw', 'join_room', {url: copyLink})
  expect('ok' in joined && joined.ok).toBe(true)
  await expect.poll(renderedImage, {timeout: 20000}).toBe(true)
})

test('calls Excalidraw collaboration and sharing through declared actions', {timeout: 120000}, async ({app, acde}) => {
  const window = app!
  const invoke = (name: string, args = {}) => acde.action('excalidraw', name, args)
  await drawRectangle(window)
  const canvas = window.locator('canvas.excalidraw__canvas.interactive')
  const imagePosition = await canvas.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return {x: rect.left + rect.width * 0.68, y: rect.top + rect.height * 0.38}
  })
  await acde.drop(imageFixture, {web: await window.web(), ...imagePosition})

  await window.getByRole('button', {name: 'Share'}).click()
  await window.getByRole('button', {name: 'Start session'}).click()
  await window.getByRole('button', {name: 'Copy link'}).click()
  const room = await acde.clipboard()
  expect(room.startsWith('excalidraw://room/')).toBe(true)
  const stopped = await invoke('stop_collaboration')
  expect('ok' in stopped && stopped.ok).toBe(true)
  await expect.poll(() => window.evaluate('location.hash')).not.toMatch(/^#room=/)

  const joined = await invoke('join_room', {url: room})
  expect('ok' in joined && joined.ok).toBe(true)
  expect((joined as {output: {images: number}}).output.images).toBe(1)
  await expect.poll(() => window.evaluate('location.hash')).toMatch(/^#room=/)

  const published = await invoke('create_readonly_share')
  expect('ok' in published && published.ok).toBe(true)
  const share = (published as {output: {url: string}}).output.url
  expect(share.startsWith('excalidraw://share/')).toBe(true)

  const stoppedAgain = await invoke('stop_collaboration')
  expect('ok' in stoppedAgain && stoppedAgain.ok).toBe(true)

  const opened = await invoke('open_readonly_share', {url: share})
  expect('ok' in opened && opened.ok).toBe(true)
  expect((opened as {output: {images: number}}).output.images).toBe(1)
  await expect(window.getByRole('button', {name: 'Rectangle'})).toHaveCount(0)
})
