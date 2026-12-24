/* 휴대폰 화면 캡처(긴 스크롤 캡처 포함)를 AI가 읽기 좋게 나눠서 JPEG 로 줄임
 * 폭 900px 로 맞추고, 너무 길면 1500px 씩 잘라서(조금씩 겹치게) 여러 장으로 보냄 → 작은 글씨도 읽힘 */
export type Shot = { media_type: string; data: string }

export async function shotsOf(files: File[], max = 12): Promise<Shot[]> {
  const out: Shot[] = []
  for (const f of files) {
    if (out.length >= max) break
    const url = URL.createObjectURL(f)
    try {
      const img = await new Promise<HTMLImageElement>((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error('사진을 열 수 없어요')); i.src = url })
      const scale = Math.min(1, 900 / img.naturalWidth)
      const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale)
      const STEP = 1500, OVER = 120
      for (let y = 0; y < h && out.length < max; y += STEP - OVER) {
        const ch = Math.min(STEP, h - y)
        if (y > 0 && ch < OVER + 40) break
        const c = document.createElement('canvas')
        c.width = w; c.height = ch
        const g = c.getContext('2d')!
        g.fillStyle = '#fff'; g.fillRect(0, 0, w, ch)
        g.drawImage(img, 0, y / scale, img.naturalWidth, ch / scale, 0, 0, w, ch)
        out.push({ media_type: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.85).split(',')[1] })
        if (y + ch >= h) break
      }
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  return out
}
