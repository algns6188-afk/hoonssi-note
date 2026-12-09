const STATUS = { available: ['배포 중', 'b-available'], inquiry: ['구매 문의', 'b-inquiry'], soon: ['준비 중', 'b-soon'] };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function load() {
  const r = await fetch('data/programs.json');
  return r.json();
}

function card(p) {
  const [label, cls] = STATUS[p.status] || STATUS.soon;
  return `<a class="card" href="program.html?id=${encodeURIComponent(p.id)}">
    <div class="meta"><span class="badge ${cls}">${label}</span><span class="tag">${esc(p.category)}</span></div>
    <h3>${esc(p.name)}</h3><p>${esc(p.summary)}</p>
    <div class="meta">${(p.platforms || []).map(x => `<span class="tag">${esc(x)}</span>`).join('')}</div>
    <div class="price">${esc(p.priceNote)}</div></a>`;
}

async function home() {
  const data = await load();
  document.querySelector('.logo').innerHTML = esc(data.site.name);
  document.querySelector('#tagline').textContent = data.site.tagline;
  const cats = ['전체', ...new Set(data.programs.map(p => p.category))];
  const filters = document.querySelector('#filters'), grid = document.querySelector('#grid');
  let cur = '전체';
  const draw = () => {
    filters.innerHTML = cats.map(c => `<button class="chip ${c === cur ? 'on' : ''}" data-c="${esc(c)}">${esc(c)}</button>`).join('');
    grid.innerHTML = data.programs.filter(p => cur === '전체' || p.category === cur).map(card).join('');
  };
  filters.addEventListener('click', e => { const c = e.target.dataset.c; if (c) { cur = c; draw(); } });
  draw();
}

async function detail() {
  const data = await load();
  const id = new URLSearchParams(location.search).get('id');
  const p = data.programs.find(x => x.id === id);
  const root = document.querySelector('#detail');
  if (!p) { root.innerHTML = '<p>프로그램을 찾을 수 없습니다. <a href="./">목록으로</a></p>'; return; }
  document.title = `${p.name} - ${data.site.name}`;
  const [label, cls] = STATUS[p.status] || STATUS.soon;
  const mail = data.site.contactEmail;
  const action = p.openUrl
    ? `<a class="btn" href="${esc(p.openUrl)}">바로 사용하기</a>`
    : p.status === 'available' && p.downloadUrl
    ? `<a class="btn" href="${esc(p.downloadUrl)}" target="_blank" rel="noopener">다운로드${p.version ? ' v' + esc(p.version) : ''}</a>`
    : p.status === 'inquiry' ? `<a class="btn" href="#inquiry">구매 문의하기</a>` : `<button class="btn" disabled>준비 중</button>`;
  root.innerHTML = `<span class="badge ${cls}">${label}</span><h1>${esc(p.name)}</h1>
    <p class="note">${(p.platforms || []).join(' · ')} · ${esc(p.priceNote)}</p>
    <p>${esc(p.description)}</p>
    ${p.features?.length ? `<ul>${p.features.map(f => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
    <div class="actions">${action}<a class="btn ghost" href="./">전체 프로그램</a></div>
    <div class="panel" id="inquiry"><h3>구매·도입 문의</h3>
      <form id="f"><input name="name" placeholder="이름 / 도장명" required>
      <input name="contact" placeholder="연락처 (전화 또는 이메일)" required>
      <textarea name="msg" rows="4" placeholder="문의 내용"></textarea>
      <button class="btn" type="submit">문의 보내기</button></form>
      <p class="note">${mail ? '' : '운영자 이메일이 설정되지 않았습니다. data/programs.json 의 contactEmail 을 입력하세요.'}</p></div>`;
  document.querySelector('#f').addEventListener('submit', e => {
    e.preventDefault();
    if (!mail) return alert('운영자 이메일이 아직 설정되지 않았습니다.');
    const f = new FormData(e.target);
    const body = `이름/도장: ${f.get('name')}\n연락처: ${f.get('contact')}\n\n${f.get('msg')}`;
    location.href = `mailto:${mail}?subject=${encodeURIComponent('[문의] ' + p.name)}&body=${encodeURIComponent(body)}`;
  });
}

document.addEventListener('DOMContentLoaded', () => {
  if (document.querySelector('#grid')) home();
  if (document.querySelector('#detail')) detail();
});
