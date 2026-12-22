/* 방학 차량표 → 한글 문서(HWPX) 만들기
 * 한글 2014 이상에서 바로 열리는 .hwpx (한글 문서 표준 형식) 파일을 브라우저에서 만듭니다.
 * 빈 문서 틀(header.xml)은 python-hwpx (Apache-2.0, Copyright 2025-2026 airmang) 의 Skeleton.hwpx 에서 가져와
 * 맑은 고딕 글꼴만 더했어요. 모양(글자 크기·색, 칸 색)은 도장에서 쓰던 방학 차량표 한글 파일과 같게 맞췄어요. */
import HEADER from './hwpx/header.xml?raw'

export interface VacName { name: string; days: string }            // days: '' 이면 매일, '월,수' 처럼
export type VacRow =
  | { kind: 'stop'; id: string; time: string; days: string; place: string; address: string; names: VacName[]; next: VacName[]; lat?: number | null; lng?: number | null }
  | { kind: 'sep'; id: string; text: string }
/** 표 한 장 = 한 쪽. next 가 있으면 4번째 칸(예: '2부 등원': 하원 길에 태워 오는 다음 부 아이들) */
export interface VacPage { id: string; no: number; label: string; word: '등원' | '하원'; next: string | null; rows: VacRow[] }
/** kind 'base' = 한글 파일에서 불러온 기존 차량표 (비교용), compareId = 비교할 차량표 */
export interface VacData { pages: VacPage[]; kind?: 'base'; compareId?: string | null }

/* ---------- 모양 (한글 단위: 1pt = 100, 1mm ≈ 283) ---------- */
const PAGE = { w: 59528, h: 84186, left: 566, right: 566, top: 283, bottom: 283 }
const USABLE_H = PAGE.h - PAGE.top - PAGE.bottom - 1400          // 표 앞뒤 줄 여유
const W3 = [11333, 22397, 22400]                                  // 등원: 시간 · 장소 · 이름
const W4 = [5895, 23547, 15467, 12071]                            // 하원: 시간 · 장소 · 이름 · 다음 부 등원
const CELL_M = { l: 510, r: 510, t: 141, b: 141 }

// 글자 모양 id (header 에 더함)
const C = { base: 7, red: 8, big: 9, addr: 10, title: 11, titleRed: 12, titleBlue: 13 } as const
// 칸 모양 id
const B = { line: 3, title: 4, sep: 5 } as const
const P_CENTER = 20

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function charPr(id: number, height: number, color: string, bold: boolean): string {
  const f = 'hangul="2" latin="2" hanja="2" japanese="2" other="2" symbol="2" user="2"'
  const a100 = 'hangul="100" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"'
  const a0 = 'hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"'
  return `<hh:charPr id="${id}" height="${height}" textColor="${color}" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="2">`
    + `<hh:fontRef ${f}/><hh:ratio ${a100}/><hh:spacing ${a0}/><hh:relSz ${a100}/><hh:offset ${a0}/>`
    + (bold ? '<hh:bold/>' : '')
    + '<hh:underline type="NONE" shape="SOLID" color="#000000"/><hh:strikeout shape="NONE" color="#000000"/><hh:outline type="NONE"/><hh:shadow type="NONE" color="#C0C0C0" offsetX="10" offsetY="10"/></hh:charPr>'
}
function borderFill(id: number, fill: string | null): string {
  const side = (n: string): string => `<hh:${n} type="SOLID" width="0.12 mm" color="#000000"/>`
  return `<hh:borderFill id="${id}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0"><hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>`
    + side('leftBorder') + side('rightBorder') + side('topBorder') + side('bottomBorder')
    + '<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/>'
    + (fill ? `<hc:fillBrush><hc:winBrush faceColor="${fill}" hatchColor="#999999" alpha="0"/></hc:fillBrush>` : '')
    + '</hh:borderFill>'
}
function paraPrCenter(id: number): string {
  const m = '<hh:margin><hc:intent value="0" unit="HWPUNIT"/><hc:left value="0" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin><hh:lineSpacing type="PERCENT" value="130" unit="HWPUNIT"/>'
  return `<hh:paraPr id="${id}" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="1" suppressLineNumbers="0" checked="0" textDir="LTR"><hh:align horizontal="CENTER" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/><hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="BREAK_WORD" widowOrphan="0" keepWithNext="0" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/><hh:autoSpacing eAsianEng="0" eAsianNum="0"/>`
    + `<hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">${m}</hp:case><hp:default>${m}</hp:default></hp:switch><hh:border borderFillIDRef="2" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/></hh:paraPr>`
}

function buildHeader(): string {
  let h = HEADER
  const add = (list: string, items: string): void => {
    const re = new RegExp(`<hh:${list} itemCnt="(\\d+)">`)
    const m = re.exec(h)
    if (!m) throw new Error(`header: ${list} 없음`)
    const n = (items.match(new RegExp(`<hh:${list === 'charProperties' ? 'charPr' : list === 'borderFills' ? 'borderFill' : 'paraPr'} `, 'g')) ?? []).length
    h = h.replace(m[0], `<hh:${list} itemCnt="${Number(m[1]) + n}">`).replace(`</hh:${list}>`, `${items}</hh:${list}>`)
  }
  add('borderFills', borderFill(B.line, null) + borderFill(B.title, '#FAF3DB') + borderFill(B.sep, '#F2F2F2'))
  add('charProperties',
    charPr(C.base, 1200, '#000000', true) + charPr(C.red, 1200, '#FF0000', true) + charPr(C.big, 1600, '#000000', true)
    + charPr(C.addr, 1200, '#000000', false) + charPr(C.title, 2000, '#000000', true) + charPr(C.titleRed, 2000, '#FF0000', true)
    + charPr(C.titleBlue, 2000, '#0000FF', true))
  add('paraProperties', paraPrCenter(P_CENTER))
  return h
}

/* ---------- 문단·표 ---------- */
type Run = [string, number]          // [글자, 글자 모양]
let uid = 1000
const nid = (): number => ++uid
const para = (runs: Run[], extra = ''): string =>
  `<hp:p id="${nid()}" paraPrIDRef="${P_CENTER}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">`
  + (runs.length ? runs.map(([t, c]) => `<hp:run charPrIDRef="${c}"><hp:t>${esc(t)}</hp:t></hp:run>`).join('') : `<hp:run charPrIDRef="${C.base}"><hp:t/></hp:run>`)
  + extra + '</hp:p>'

/** "김철수(월,수)" → 이름은 검정, (요일) 은 빨강 */
const nameRuns = (n: VacName): Run[] => (n.days ? [[n.name, C.base], [`(${n.days})`, C.red]] : [[n.name, C.base]])

interface Cell { col: number; row: number; colSpan: number; paras: string[]; fill: number; h: number }
function tc(c: Cell, widths: number[]): string {
  const w = widths.slice(c.col, c.col + c.colSpan).reduce((a, b) => a + b, 0)
  return `<hp:tc name="" header="0" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="${c.fill}">`
    + '<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">'
    + (c.paras.length ? c.paras.join('') : para([]))
    + `</hp:subList><hp:cellAddr colAddr="${c.col}" rowAddr="${c.row}"/><hp:cellSpan colSpan="${c.colSpan}" rowSpan="1"/>`
    + `<hp:cellSz width="${w}" height="${c.h}"/><hp:cellMargin left="${CELL_M.l}" right="${CELL_M.r}" top="${CELL_M.t}" bottom="${CELL_M.b}"/></hp:tc>`
}

// 줄 높이 (줄간격 130%)
const LINE = { 1200: 1560, 1600: 2080, 2000: 2600 } as const
const pad = CELL_M.t + CELL_M.b + 200

/** 표 한 장 (등원 또는 하원) */
function tableXml(title: string, titleWord: '등원' | '하원', nextLabel: string | null, t: { rows: VacRow[] }): string {
  const four = nextLabel !== null
  const widths = four ? W4 : W3
  const cols = widths.length
  const total = widths.reduce((a, b) => a + b, 0)
  const rows: Cell[][] = []
  const titleH = LINE[2000] + pad
  const headH = LINE[1200] + pad
  rows.push([{ col: 0, row: 0, colSpan: cols, fill: B.title, h: titleH, paras: [para([[title + ' ', C.title], [titleWord, titleWord === '등원' ? C.titleRed : C.titleBlue]])] }])
  const heads: Run[][] = [[['시간', C.base]], [['장소', C.base]], [['이름', C.base]]]
  if (four) { const m = /^(.*?)(등원)$/.exec(nextLabel!); heads.push(m ? [[m[1], C.base], [m[2], C.red]] : [[nextLabel!, C.base]]) }
  rows.push(heads.map((r, i) => ({ col: i, row: 1, colSpan: 1, fill: B.title, h: headH, paras: [para(r)] })))

  // 내용 줄: 먼저 필요한 높이를 재고, 남는 높이는 정류장 줄에 고르게 나눠서 한 쪽을 채움 (원래 표처럼)
  const body: { cells: Cell[]; min: number; stop: boolean }[] = []
  for (const r of t.rows) {
    const ri = rows.length + body.length
    if (r.kind === 'sep') {
      body.push({ stop: false, min: LINE[1200] + pad, cells: [{ col: 0, row: ri, colSpan: cols, fill: B.sep, h: 0, paras: [para([[r.text || '태권도장 하차', C.base]])] }] })
      continue
    }
    const timeP = [para([[r.time || '', C.big]])]
    if (r.days) timeP.push(para([[`(${r.days})`, C.red]]))
    const placeP = [para([[r.place || '', C.big]])]
    if (r.address) placeP.push(para([[`[${r.address}]`, C.addr]]))
    const nameP = r.names.filter((n) => n.name.trim()).map((n) => para(nameRuns(n)))
    const nextP = r.next.filter((n) => n.name.trim()).map((n) => para(nameRuns(n)))
    const hTime = LINE[1600] + (r.days ? LINE[1200] : 0)
    const hPlace = LINE[1600] + (r.address ? LINE[1200] * Math.max(1, Math.ceil(r.address.length / (four ? 18 : 17))) : 0)
    const min = Math.max(hTime, hPlace, LINE[1200] * Math.max(1, nameP.length), LINE[1200] * nextP.length) + pad
    const cells: Cell[] = [
      { col: 0, row: ri, colSpan: 1, fill: B.line, h: 0, paras: timeP },
      { col: 1, row: ri, colSpan: 1, fill: B.line, h: 0, paras: placeP },
      { col: 2, row: ri, colSpan: 1, fill: B.line, h: 0, paras: nameP }
    ]
    if (four) cells.push({ col: 3, row: ri, colSpan: 1, fill: B.line, h: 0, paras: nextP })
    body.push({ stop: true, min, cells })
  }
  const used = titleH + headH + body.reduce((a, b) => a + b.min, 0)
  const stops = body.filter((b) => b.stop).length
  const extra = stops && used < USABLE_H ? Math.min(Math.floor((USABLE_H - used) / stops), 9000) : 0
  for (const b of body) { const h = b.min + (b.stop ? extra : 0); for (const c of b.cells) c.h = h; rows.push(b.cells) }
  const height = rows.reduce((a, r) => a + r[0].h, 0)

  return `<hp:tbl id="${nid()}" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="1" rowCnt="${rows.length}" colCnt="${cols}" cellSpacing="0" borderFillIDRef="${B.line}" noAdjust="0">`
    + `<hp:sz width="${total}" widthRelTo="ABSOLUTE" height="${height}" heightRelTo="ABSOLUTE" protect="0"/>`
    + '<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>'
    + `<hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:inMargin left="${CELL_M.l}" right="${CELL_M.r}" top="${CELL_M.t}" bottom="${CELL_M.b}"/>`
    + rows.map((r) => `<hp:tr>${r.map((c) => tc(c, widths)).join('')}</hp:tr>`).join('')
    + '</hp:tbl>'
}

const NS = 'xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hp10="http://www.hancom.co.kr/hwpml/2016/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hhs="http://www.hancom.co.kr/hwpml/2011/history" xmlns:hm="http://www.hancom.co.kr/hwpml/2011/master-page" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf/" xmlns:ooxmlchart="http://www.hancom.co.kr/hwpml/2016/ooxmlchart" xmlns:hwpunitchar="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar" xmlns:epub="http://www.idpf.org/2007/ops" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"'

function secPr(): string {
  const note = (t: string, len: string, place: string): string => `<hp:${t}><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="${len}" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="283" belowLine="567" aboveLine="850"/><hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="${place}" beneathText="0"/></hp:${t}>`
  const pbf = (type: string): string => `<hp:pageBorderFill type="${type}" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>`
  return '<hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="1" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0">'
    + '<hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/><hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/>'
    + '<hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/>'
    + '<hp:lineNumberShape restartType="0" countBy="0" distance="0" startNumber="0"/>'
    + `<hp:pagePr landscape="WIDELY" width="${PAGE.w}" height="${PAGE.h}" gutterType="LEFT_ONLY"><hp:margin header="0" footer="0" gutter="0" left="${PAGE.left}" right="${PAGE.right}" top="${PAGE.top}" bottom="${PAGE.bottom}"/></hp:pagePr>`
    + note('footNotePr', '-1', 'EACH_COLUMN') + note('endNotePr', '14692344', 'END_OF_DOCUMENT')
    + pbf('BOTH') + pbf('EVEN') + pbf('ODD') + '</hp:secPr>'
}

export const pageTitle = (p: VacPage): string => `${p.no}부${p.label ? `(${p.label})` : ''}`

function sectionXml(pages: VacPage[]): string {
  uid = 1000
  const body = pages.map((pg, i) => {
    const tbl = `<hp:run charPrIDRef="${C.base}">${tableXml(pageTitle(pg), pg.word, pg.next, pg)}<hp:t/></hp:run>`
    if (i === 0) {
      return `<hp:p id="${nid()}" paraPrIDRef="${P_CENTER}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="${C.base}">${secPr()}<hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl></hp:run>${tbl}</hp:p>`
    }
    return `<hp:p id="${nid()}" paraPrIDRef="${P_CENTER}" styleIDRef="0" pageBreak="1" columnBreak="0" merged="0">${tbl}</hp:p>`
  })
  if (!body.length) body.push(`<hp:p id="${nid()}" paraPrIDRef="${P_CENTER}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="${C.base}">${secPr()}<hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl></hp:run><hp:run charPrIDRef="${C.base}"><hp:t/></hp:run></hp:p>`)
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><hs:sec ${NS}>${body.join('')}</hs:sec>`
}

function contentHpf(title: string): string {
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><opf:package ${NS} version="" unique-identifier="" id=""><opf:metadata><opf:title>${esc(title)}</opf:title><opf:language>ko</opf:language>`
    + '<opf:meta name="creator" content="text">강철노트</opf:meta><opf:meta name="subject" content="text"/><opf:meta name="description" content="text"/>'
    + `<opf:meta name="lastsaveby" content="text">강철노트</opf:meta><opf:meta name="CreatedDate" content="text">${now}</opf:meta><opf:meta name="ModifiedDate" content="text">${now}</opf:meta><opf:meta name="keyword" content="text"/></opf:metadata>`
    + '<opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/><opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/><opf:item id="settings" href="settings.xml" media-type="application/xml"/></opf:manifest>'
    + '<opf:spine><opf:itemref idref="header" linear="yes"/><opf:itemref idref="section0" linear="yes"/></opf:spine></opf:package>'
}

const FIXED: Record<string, string> = {
  'version.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="1" buildNumber="0" os="1" xmlVersion="1.5" application="Hancom Office Hangul" appVersion="13, 0, 0, 1408 WIN32LEWindows_10"/>',
  'settings.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><ha:HWPApplicationSetting xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"><ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/></ha:HWPApplicationSetting>',
  'META-INF/container.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/><ocf:rootfile full-path="Preview/PrvText.txt" media-type="text/plain"/><ocf:rootfile full-path="META-INF/container.rdf" media-type="application/rdf+xml"/></ocf:rootfiles></ocf:container>',
  'META-INF/container.rdf': '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about=""><ns0:hasPart xmlns:ns0="http://www.hancom.co.kr/hwpml/2016/meta/pkg#" rdf:resource="Contents/header.xml"/></rdf:Description><rdf:Description rdf:about="Contents/header.xml"><rdf:type rdf:resource="http://www.hancom.co.kr/hwpml/2016/meta/pkg#HeaderFile"/></rdf:Description><rdf:Description rdf:about=""><ns0:hasPart xmlns:ns0="http://www.hancom.co.kr/hwpml/2016/meta/pkg#" rdf:resource="Contents/section0.xml"/></rdf:Description><rdf:Description rdf:about="Contents/section0.xml"><rdf:type rdf:resource="http://www.hancom.co.kr/hwpml/2016/meta/pkg#SectionFile"/></rdf:Description><rdf:Description rdf:about=""><rdf:type rdf:resource="http://www.hancom.co.kr/hwpml/2016/meta/pkg#Document"/></rdf:Description></rdf:RDF>',
  'META-INF/manifest.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>'
}

/* ---------- 압축 없는 zip (mimetype 이 맨 앞, 압축 안 함 — HWPX 규칙) ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })()
const crc32 = (b: Uint8Array): number => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function zip(files: [string, Uint8Array][]): Uint8Array {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = [], central: Uint8Array[] = []
  let off = 0
  for (const [name, data] of files) {
    const nb = enc.encode(name), crc = crc32(data)
    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true)
    lh.setUint16(10, 0, true); lh.setUint16(12, 0x21, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true)
    lh.setUint16(26, nb.length, true); lh.setUint16(28, 0, true)
    parts.push(new Uint8Array(lh.buffer), nb, data)
    const ch = new DataView(new ArrayBuffer(46))
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true)
    ch.setUint16(12, 0, true); ch.setUint16(14, 0x21, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true)
    ch.setUint16(28, nb.length, true); ch.setUint32(42, off, true)
    central.push(new Uint8Array(ch.buffer), nb)
    off += 30 + nb.length + data.length
  }
  const cdSize = central.reduce((a, b) => a + b.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, off, true)
  const all = [...parts, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0))
  let p = 0; for (const a of all) { out.set(a, p); p += a.length }
  return out
}

/** 한글 문서(.hwpx) 바이트 만들기 */
export function buildHwpx(title: string, pages: VacPage[]): Uint8Array {
  const enc = new TextEncoder()
  const prv = pages.map((p) => `${pageTitle(p)} ${p.word}`).join('\r\n')
  return zip([
    ['mimetype', enc.encode('application/hwp+zip')],
    ['version.xml', enc.encode(FIXED['version.xml'])],
    ['Contents/header.xml', enc.encode(buildHeader())],
    ['Contents/section0.xml', enc.encode(sectionXml(pages))],
    ['Preview/PrvText.txt', enc.encode(prv)],
    ['settings.xml', enc.encode(FIXED['settings.xml'])],
    ['META-INF/container.xml', enc.encode(FIXED['META-INF/container.xml'])],
    ['META-INF/container.rdf', enc.encode(FIXED['META-INF/container.rdf'])],
    ['Contents/content.hpf', enc.encode(contentHpf(title))],
    ['META-INF/manifest.xml', enc.encode(FIXED['META-INF/manifest.xml'])]
  ])
}
