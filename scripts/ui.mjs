// Drive the built UI headlessly: play, wait, skip, screenshot.
import { chromium } from 'playwright-core'
import { preview } from 'vite'
const outDir = process.argv[2] || '.'
const server = await preview({ preview: { port: 5197 }, logLevel: 'error' })
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable', args: ['--autoplay-policy=no-user-gesture-required'] })
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
page.on('console', (m) => console.log('[page]', m.type(), m.text()))
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
await page.goto('http://localhost:5197/')
await page.screenshot({ path: `${outDir}/ui-idle.png`, fullPage: true })
// vibe changes must reach the player: solo one style before pressing play
await page.dblclick('.style:has-text("Warehouse Techno")')
await page.waitForTimeout(1200)
await page.click('button.play')
const t0 = Date.now()
await page.waitForSelector('.now:text("now playing")', { timeout: 60000 })
console.log('first song after', Date.now() - t0, 'ms')
await page.waitForTimeout(6000)
console.log('title:', await page.textContent('h1.title'), '| next:', await page.textContent('.next').catch(() => '-'))
const chips = await page.textContent('.chips')
if (!chips.includes('Warehouse Techno')) throw new Error('style selection was ignored: ' + chips)
await page.screenshot({ path: `${outDir}/ui-playing.png`, fullPage: true })
await page.click('text=next ⏭')
await page.waitForTimeout(4000)
console.log('after skip title:', await page.textContent('h1.title'))
// tweak an fx slider + gen setting
await page.locator('.style').first().click()
await page.waitForTimeout(3000)
console.log('history items', await page.locator('.history li').count())
await page.setViewportSize({ width: 420, height: 900 })
await page.screenshot({ path: `${outDir}/ui-mobile.png`, fullPage: true })
await browser.close()
server.httpServer.close()
