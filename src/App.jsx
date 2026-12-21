import { useEffect, useRef } from 'react'

// ---------- 遊戲常數 ----------
const GRID = 12 // 12x12 格子
const ISLAND_R = 6.2 // 小島半徑（格子距離）
const TILE_W = 64
const TILE_H = 32
const GROW_TIME = 20 // 秒，成熟時間
const WATER_TIME = 10 // 澆水後成熟時間（長得比較快）
const SAVE_KEY = 'happyfarm-save-v1'

const CROPS = {
  carrot: { name: '胡蘿蔔', cost: 5, sell: 12, color: '#ff8c42', leaf: '#3fae4a' },
  potato: { name: '馬鈴薯', cost: 10, sell: 25, color: '#c9a227', leaf: '#4c9e3f' },
  pumpkin: { name: '南瓜', cost: 20, sell: 60, color: '#e0701f', leaf: '#3c8a38' },
}
const CROP_KEYS = Object.keys(CROPS)

const TOOLS = [
  { id: 'hoe', name: '鋤頭', icon: 'hoe' },
  { id: 'seed', name: '種子', icon: 'seed' },
  { id: 'water', name: '澆水', icon: 'water' },
  { id: 'harvest', name: '採收', icon: 'harvest' },
]

// 小島遮罩：中心附近的格子才是陸地
const isLand = (x, y) => {
  const dx = x - (GRID - 1) / 2
  const dy = y - (GRID - 1) / 2
  return dx * dx + dy * dy <= ISLAND_R * ISLAND_R
}

function makeTiles() {
  const tiles = []
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      tiles.push({ land: isLand(x, y), tilled: false, crop: null })
    }
  }
  return tiles
}

// ---------- 存檔（可能被瀏覽器擋住，全部 try/catch） ----------
function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw)
    if (!data || !Array.isArray(data.tiles) || data.tiles.length !== GRID * GRID) return null
    return data
  } catch {
    return null // 隱私模式 / 配額問題 / 壞資料 → 用新遊戲
  }
}

function writeSave(state) {
  try {
    localStorage.setItem(
      SAVE_KEY,
      JSON.stringify({
        coins: state.coins,
        selectedSeed: state.selectedSeed,
        tiles: state.tiles.map((t) => ({
          tilled: t.tilled,
          crop: t.crop ? { type: t.crop.type, progress: t.crop.progress, watered: t.crop.watered } : null,
        })),
      }),
    )
  } catch {
    // 存檔失敗（配額、隱私模式）→ 遊戲繼續玩，不中斷
  }
}

export default function App() {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas.getContext('2d')

    // ---------- 遊戲狀態 ----------
    const saved = loadSave()
    const state = {
      coins: saved ? saved.coins : 30,
      tiles: saved
        ? saved.tiles.map((t) => ({
            land: isLand(0, 0) && t.land !== undefined ? t.land : false,
            tilled: !!t.tilled,
            crop: t.crop && CROPS[t.crop.type] ? { type: t.crop.type, progress: t.crop.progress, watered: !!t.crop.watered } : null,
          }))
        : makeTiles(),
      tool: 'hoe',
      selectedSeed: saved && CROPS[saved.selectedSeed] ? saved.selectedSeed : 'carrot',
      shopOpen: false,
      camX: 0,
      camY: -40,
      zoom: 1,
      hover: null, // {x,y}
      message: '',
      messageT: 0,
    }
    // 還原存檔時補回 land 遮罩
    if (saved) {
      for (let y = 0; y < GRID; y++)
        for (let x = 0; x < GRID; x++) state.tiles[y * GRID + x].land = isLand(x, y)
    }

    let dpr = Math.max(1, window.devicePixelRatio || 1)
    let width = 0
    let height = 0
    const hudButtons = [] // 每幀重建的按鈕清單 {id,x,y,w,h}

    function resize() {
      dpr = Math.max(1, window.devicePixelRatio || 1)
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = width + 'px'
      canvas.style.height = height + 'px'
    }
    resize()
    window.addEventListener('resize', resize)

    // ---------- 座標轉換 ----------
    function worldToScreen(x, y) {
      return {
        sx: ((x - y) * TILE_W) / 2 * state.zoom + state.camX + width / 2,
        sy: ((x + y) * TILE_H) / 2 * state.zoom + state.camY + height / 2,
      }
    }
    function screenToWorld(sx, sy) {
      const px = (sx - state.camX - width / 2) / state.zoom
      const py = (sy - state.camY - height / 2) / state.zoom
      const x = py / TILE_H + px / TILE_W
      const y = py / TILE_H - px / TILE_W
      return { x: Math.floor(x + 0.5), y: Math.floor(y + 0.5) }
    }
    const tileAt = (x, y) => (x >= 0 && y >= 0 && x < GRID && y < GRID ? state.tiles[y * GRID + x] : null)

    function flash(msg) {
      state.message = msg
      state.messageT = 2.5
    }

    // ---------- 工具行為 ----------
    function useTool(x, y) {
      const t = tileAt(x, y)
      if (!t || !t.land) return
      if (state.tool === 'hoe') {
        if (t.crop) return flash('這格有作物，不能翻土')
        t.tilled = !t.tilled
      } else if (state.tool === 'seed') {
        const crop = CROPS[state.selectedSeed]
        if (!t.tilled) return flash('要先用鋤頭翻土')
        if (t.crop) return flash('這格已經有作物了')
        if (state.coins < crop.cost) return flash('金幣不夠買' + crop.name)
        state.coins -= crop.cost
        t.crop = { type: state.selectedSeed, progress: 0, watered: false }
      } else if (state.tool === 'water') {
        if (!t.crop) return flash('這格沒有作物')
        if (t.crop.watered) return flash('這格已經澆過水了')
        t.crop.watered = true
      } else if (state.tool === 'harvest') {
        if (!t.crop) return flash('這格沒有作物')
        if (t.crop.progress < 1) return flash('還沒成熟，再等等')
        const crop = CROPS[t.crop.type]
        state.coins += crop.sell
        t.crop = null
        flash('+' + crop.sell + ' 金幣！')
      }
      writeSave(state)
    }

    // ---------- 輸入 ----------
    let mouseDown = false
    let dragging = false
    let last = { x: 0, y: 0 }
    let downPos = { x: 0, y: 0 }

    function onPointerDown(e) {
      mouseDown = true
      dragging = false
      last = { x: e.clientX, y: e.clientY }
      downPos = { x: e.clientX, y: e.clientY }
    }
    function onPointerMove(e) {
      const mx = e.clientX
      const my = e.clientY
      // 更新滑鼠懸停格子
      const w = screenToWorld(mx, my)
      state.hover = tileAt(w.x, w.y) && tileAt(w.x, w.y).land ? w : null
      if (mouseDown) {
        const dx = mx - last.x
        const dy = my - last.y
        if (!dragging && Math.hypot(mx - downPos.x, my - downPos.y) > 5) dragging = true
        if (dragging) {
          state.camX += dx
          state.camY += dy
        }
        last = { x: mx, y: my }
      }
      // 滑鼠游標：按鈕上用手指
      const overBtn = hudButtons.some((b) => mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h)
      canvas.style.cursor = overBtn ? 'pointer' : dragging ? 'grabbing' : 'default'
    }
    function onPointerUp(e) {
      if (mouseDown && !dragging) {
        // 點按：先測 HUD 按鈕，再測格子
        const mx = e.clientX
        const my = e.clientY
        const btn = hudButtons.find((b) => mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h)
        if (btn) {
          clickButton(btn.id)
        } else {
          const w = screenToWorld(mx, my)
          useTool(w.x, w.y)
        }
      }
      mouseDown = false
      dragging = false
    }
    function onWheel(e) {
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1
      const newZoom = Math.min(2.5, Math.max(0.5, state.zoom * factor))
      // 以滑鼠位置為縮放中心
      const mx = e.clientX
      const my = e.clientY
      state.camX = mx - (mx - state.camX) * (newZoom / state.zoom)
      state.camY = my - (my - state.camY) * (newZoom / state.zoom)
      state.zoom = newZoom
    }
    function clickButton(id) {
      if (id === 'shop') state.shopOpen = !state.shopOpen
      else if (id.startsWith('tool:')) state.tool = id.slice(5)
      else if (id.startsWith('buy:')) {
        const key = id.slice(4)
        const crop = CROPS[key]
        if (state.coins >= crop.cost) {
          state.selectedSeed = key
          state.tool = 'seed'
          flash('購買' + crop.name + '種子，已選取種子工具')
          writeSave(state)
        } else flash('金幣不夠買' + crop.name)
      } else if (id.startsWith('seed:')) {
        state.selectedSeed = id.slice(5)
        state.tool = 'seed'
      }
    }

    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })

    // ---------- 繪圖工具 ----------
    function diamond(sx, sy, w, h) {
      ctx.beginPath()
      ctx.moveTo(sx, sy - h / 2)
      ctx.lineTo(sx + w / 2, sy)
      ctx.lineTo(sx, sy + h / 2)
      ctx.lineTo(sx - w / 2, sy)
      ctx.closePath()
    }
    function roundRect(x, y, w, h, r) {
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, r)
    }
    function button(id, x, y, w, h, label, active, color) {
      hudButtons.push({ id, x, y, w, h })
      ctx.fillStyle = active ? color || '#ffd166' : 'rgba(20,30,40,0.85)'
      roundRect(x, y, w, h, 8)
      ctx.fill()
      ctx.strokeStyle = active ? '#fff' : 'rgba(255,255,255,0.35)'
      ctx.lineWidth = active ? 2 : 1
      ctx.stroke()
      ctx.fillStyle = active ? '#332' : '#eee'
      ctx.font = 'bold 15px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, x + w / 2, y + h / 2 + 1)
    }
    function drawToolIcon(icon, cx, cy, s) {
      ctx.save()
      ctx.translate(cx, cy)
      ctx.scale(s, s)
      ctx.lineWidth = 2.5
      ctx.lineCap = 'round'
      if (icon === 'hoe') {
        ctx.strokeStyle = '#a5713b'
        ctx.beginPath()
        ctx.moveTo(-6, 8)
        ctx.lineTo(6, -8)
        ctx.stroke()
        ctx.strokeStyle = '#9aa7b0'
        ctx.beginPath()
        ctx.moveTo(3, -10)
        ctx.lineTo(9, -5)
        ctx.stroke()
      } else if (icon === 'seed') {
        ctx.fillStyle = '#8bc34a'
        ctx.beginPath()
        ctx.ellipse(0, 1, 4, 6, 0.5, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = '#33691e'
        ctx.beginPath()
        ctx.moveTo(0, -3)
        ctx.quadraticCurveTo(3, -7, 6, -7)
        ctx.stroke()
      } else if (icon === 'water') {
        ctx.fillStyle = '#4fc3f7'
        ctx.beginPath()
        ctx.moveTo(0, -7)
        ctx.quadraticCurveTo(6, 2, 0, 7)
        ctx.quadraticCurveTo(-6, 2, 0, -7)
        ctx.fill()
      } else if (icon === 'harvest') {
        ctx.strokeStyle = '#cfd8dc'
        ctx.beginPath()
        ctx.arc(0, 2, 6, Math.PI * 0.9, Math.PI * 2.1)
        ctx.stroke()
        ctx.strokeStyle = '#a5713b'
        ctx.beginPath()
        ctx.moveTo(2, 5)
        ctx.lineTo(7, 9)
        ctx.stroke()
      }
      ctx.restore()
    }

    // ---------- 主迴圈 ----------
    let raf = 0
    let lastT = performance.now()
    let saveTimer = 0

    function frame(now) {
      const dt = Math.min(0.1, (now - lastT) / 1000)
      lastT = now

      // 作物生長
      for (const t of state.tiles) {
        if (t.crop && t.crop.progress < 1) {
          t.crop.progress = Math.min(1, t.crop.progress + dt / (t.crop.watered ? WATER_TIME : GROW_TIME))
        }
      }
      if (state.messageT > 0) state.messageT -= dt
      saveTimer += dt
      if (saveTimer > 3) {
        saveTimer = 0
        writeSave(state)
      }

      // ---------- 背景 ----------
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const sky = ctx.createLinearGradient(0, 0, 0, height)
      sky.addColorStop(0, '#8fd3f4')
      sky.addColorStop(1, '#cdeffd')
      ctx.fillStyle = sky
      ctx.fillRect(0, 0, width, height)

      // 海面
      ctx.fillStyle = '#4aa3c7'
      ctx.fillRect(0, height * 0.35, width, height * 0.65)

      hudButtons.length = 0
      const tw = TILE_W * state.zoom
      const th = TILE_H * state.zoom

      // ---------- 地形與作物（由後往前畫） ----------
      for (let sum = 0; sum <= (GRID - 1) * 2; sum++) {
        for (let x = 0; x < GRID; x++) {
          const y = sum - x
          if (y < 0 || y >= GRID) continue
          const t = state.tiles[y * GRID + x]
          if (!t.land) continue
          const { sx, sy } = worldToScreen(x, y)
          // 土地側面（做出厚度）
          ctx.fillStyle = '#8a6b3f'
          ctx.beginPath()
          ctx.moveTo(sx - tw / 2, sy)
          ctx.lineTo(sx, sy + th / 2)
          ctx.lineTo(sx, sy + th / 2 + 10 * state.zoom)
          ctx.lineTo(sx - tw / 2, sy + 10 * state.zoom)
          ctx.closePath()
          ctx.fill()
          ctx.fillStyle = '#75582f'
          ctx.beginPath()
          ctx.moveTo(sx + tw / 2, sy)
          ctx.lineTo(sx, sy + th / 2)
          ctx.lineTo(sx, sy + th / 2 + 10 * state.zoom)
          ctx.lineTo(sx + tw / 2, sy + 10 * state.zoom)
          ctx.closePath()
          ctx.fill()
          // 地面
          diamond(sx, sy, tw, th)
          ctx.fillStyle = t.tilled ? (t.crop && t.crop.watered ? '#5d4326' : '#7a5a33') : '#69b84f'
          ctx.fill()
          ctx.strokeStyle = 'rgba(0,0,0,0.15)'
          ctx.lineWidth = 1
          ctx.stroke()
          // 懸停高亮
          if (state.hover && state.hover.x === x && state.hover.y === y) {
            diamond(sx, sy, tw, th)
            ctx.fillStyle = 'rgba(255,255,255,0.25)'
            ctx.fill()
          }
          // 作物
          if (t.crop) {
            const crop = CROPS[t.crop.type]
            const p = t.crop.progress
            const stemH = (4 + 18 * p) * state.zoom
            ctx.strokeStyle = crop.leaf
            ctx.lineWidth = Math.max(2, 3 * state.zoom)
            ctx.beginPath()
            ctx.moveTo(sx, sy)
            ctx.lineTo(sx, sy - stemH)
            ctx.stroke()
            // 葉子
            ctx.fillStyle = crop.leaf
            const leafS = (2 + 4 * p) * state.zoom
            ctx.beginPath()
            ctx.ellipse(sx - leafS, sy - stemH * 0.6, leafS, leafS * 0.5, -0.6, 0, Math.PI * 2)
            ctx.fill()
            ctx.beginPath()
            ctx.ellipse(sx + leafS, sy - stemH * 0.6, leafS, leafS * 0.5, 0.6, 0, Math.PI * 2)
            ctx.fill()
            if (p >= 1) {
              // 成熟果實 + 閃光
              const r = 6 * state.zoom
              ctx.fillStyle = crop.color
              ctx.beginPath()
              ctx.arc(sx, sy - stemH - r * 0.5, r, 0, Math.PI * 2)
              ctx.fill()
              ctx.strokeStyle = '#fff'
              ctx.lineWidth = 1.5
              ctx.stroke()
              const tw2 = (now / 300) % (Math.PI * 2)
              ctx.fillStyle = 'rgba(255,255,120,' + (0.5 + 0.5 * Math.sin(tw2)) + ')'
              ctx.beginPath()
              ctx.arc(sx + r, sy - stemH - r, 2.5 * state.zoom, 0, Math.PI * 2)
              ctx.fill()
            }
          }
        }
      }

      // ---------- HUD ----------
      // 左上：金幣與標題
      ctx.fillStyle = 'rgba(20,30,40,0.85)'
      roundRect(12, 12, 220, 64, 10)
      ctx.fill()
      ctx.fillStyle = '#ffd166'
      ctx.font = 'bold 20px sans-serif'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText('🪙 ' + state.coins, 26, 32)
      ctx.fillStyle = '#cdeffd'
      ctx.font = '13px sans-serif'
      ctx.fillText('開心農場 HappyFarm', 26, 58)

      // 右上：商店按鈕
      button('shop', width - 112, 12, 100, 40, state.shopOpen ? '關閉商店' : '商店', state.shopOpen, '#ffd166')

      // 底部工具列
      const barW = 4 * 84 + 20
      const barX = width / 2 - barW / 2
      const barY = height - 68
      ctx.fillStyle = 'rgba(20,30,40,0.85)'
      roundRect(barX, barY, barW, 56, 12)
      ctx.fill()
      TOOLS.forEach((tool, i) => {
        const bx = barX + 10 + i * 84
        button('tool:' + tool.id, bx, barY + 8, 74, 40, '', state.tool === tool.id)
        drawToolIcon(tool.icon, bx + 22, barY + 28, 1.4 * (state.tool === tool.id ? 1.15 : 1))
        ctx.fillStyle = state.tool === tool.id ? '#332' : '#eee'
        ctx.font = '11px sans-serif'
        ctx.textAlign = 'left'
        ctx.fillText(tool.name, bx + 38, barY + 29)
      })
      // 目前種子提示
      if (state.tool === 'seed') {
        const c = CROPS[state.selectedSeed]
        ctx.fillStyle = 'rgba(20,30,40,0.85)'
        roundRect(width / 2 - 130, barY - 34, 260, 26, 8)
        ctx.fill()
        ctx.fillStyle = c.color
        ctx.font = 'bold 13px sans-serif'
        ctx.textAlign = 'center'
        ctx.fillText('目前種子：' + c.name + '（買 ' + c.cost + ' / 賣 ' + c.sell + '）', width / 2, barY - 21)
      }

      // 商店面板
      if (state.shopOpen) {
        const px = width - 260
        const py = 64
        ctx.fillStyle = 'rgba(20,30,40,0.92)'
        roundRect(px, py, 244, 60 + CROP_KEYS.length * 52, 12)
        ctx.fill()
        ctx.fillStyle = '#ffd166'
        ctx.font = 'bold 16px sans-serif'
        ctx.textAlign = 'left'
        ctx.fillText('種子商店', px + 16, py + 26)
        CROP_KEYS.forEach((key, i) => {
          const crop = CROPS[key]
          const by = py + 44 + i * 52
          ctx.fillStyle = crop.color
          ctx.beginPath()
          ctx.arc(px + 26, by + 16, 9, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = '#eee'
          ctx.font = '14px sans-serif'
          ctx.fillText(crop.name + '  買' + crop.cost + ' / 賣' + crop.sell, px + 44, by + 14)
          button('buy:' + key, px + 150, by, 78, 32, '購買', state.selectedSeed === key, '#ffd166')
        })
      }

      // 訊息
      if (state.messageT > 0) {
        ctx.fillStyle = 'rgba(20,30,40,' + Math.min(0.85, state.messageT) + ')'
        const mw = ctx.measureText(state.message).width + 40
        roundRect(width / 2 - mw / 2, 90, mw, 34, 8)
        ctx.fill()
        ctx.fillStyle = '#fff'
        ctx.font = 'bold 15px sans-serif'
        ctx.textAlign = 'center'
        ctx.fillText(state.message, width / 2, 108)
      }

      // 操作提示
      ctx.fillStyle = 'rgba(255,255,255,0.7)'
      ctx.font = '12px sans-serif'
      ctx.textAlign = 'left'
      ctx.fillText('拖曳平移．滾輪縮放．點格子使用工具', 14, height - 14)

      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('wheel', onWheel)
      writeSave(state)
    }
  }, [])

  return <canvas ref={canvasRef} />
}
