# 프로그램 스토어 (site/)

여러 프로그램을 소개하고, 무료 배포하거나 구매 문의를 받는 정적 사이트입니다. 빌드가 필요 없습니다.

```bash
cd site && python3 -m http.server 8080   # http://localhost:8080
```

## 프로그램 추가
`data/programs.json` 의 `programs` 배열에 항목을 추가하면 목록·상세 페이지가 자동으로 생깁니다.
- `status`: `available`(다운로드) / `inquiry`(구매 문의) / `soon`(준비 중)
- `downloadUrl`: 설치 파일 또는 GitHub Releases 주소
- `site.contactEmail`: 문의 메일 수신 주소 (비어 있으면 문의 전송이 막힙니다)

## 배포
GitHub Pages, Netlify, Vercel, Supabase Storage 등 정적 호스팅에 `site/` 폴더를 올리면 됩니다.
