// LP Room 사용 가이드 — 헤더의 "가이드" 버튼으로 열어요. 문구를 고치려면 여기
const GUIDE = {
  ko: `
<h2>LP Room 사용 가이드</h2>
<p class="g-lead">유튜브 음원을 실제 LP 플레이어처럼 틀어 주는 페이지예요. 레코드장에 LP 를 담고, 턴테이블에 올려 들어요.</p>

<h3>1. LP 담기</h3>
<ol>
  <li>오른쪽 <b>레코드장</b> 검색창에 <b>앨범·아티스트·노래 제목</b>을 입력하고 <b>검색</b></li>
  <li>결과(유명한 LP 부터 보여요)에서 LP 를 누르면 레코드장에 담겨요</li>
  <li>실제 바이닐이 발매된 앨범은 그 LP 의 면(A·B·C…) 구성과 라벨을 그대로 가져와요</li>
</ol>

<h3>2. 유튜브 링크로 담기 <span class="g-tag">추천 · 키 필요 없음</span></h3>
<ul>
  <li><b>앨범 재생목록 링크</b>: 유튜브 뮤직이나 유튜브에서 앨범 → <b>공유 → 링크 복사</b> → 검색창에 붙여넣기. 그 앨범을 찾아 레코드장에 담고 모든 곡을 공식 음원으로 연결해요</li>
  <li><b>영상 링크</b>: 곡 하나를 싱글 판으로 담아요</li>
  <li><b>여러 곡이 이어진 긴 영상</b>(메들리·전곡 영상): 설명란이나 댓글의 곡 시간표(<kbd>0:00 곡 이름</kbd>)로 곡을 나눠 LP 로 만들어요. API 키가 있으면 시간표를 자동으로 찾고, 없으면 시간표를 붙여넣는 창이 떠요</li>
  <li>트랙 목록 위 🔗 버튼을 눌러도 같은 안내가 나와요</li>
</ul>

<h3>3. 듣기</h3>
<ul>
  <li>레코드장의 LP 를 누르면 턴테이블에 올라가요. <b>▶</b> 또는 턴테이블의 <b>START</b> 로 재생</li>
  <li>트랙 목록에서 곡을 고르거나, <b>A·B·C</b> 탭으로 면을 바꿔요. 톤암이 그 곡 위치로 움직여요</li>
  <li><b>판 위를 클릭</b>하면 그 자리에 바늘을 내려요 (마우스를 올리면 곡과 시간이 보여요)</li>
  <li>아래 버튼: 셔플 · 이전/다음 곡 · 한 곡 반복 · 볼륨 · <b>잡음 노브</b>(위아래로 끌거나 스크롤해서 0~100%, 두 번 누르면 기본값)</li>
  <li>키보드: <kbd>Space</kbd> 재생/정지 · <kbd>←</kbd><kbd>→</kbd> 10초 이동 · <kbd>N</kbd>/<kbd>P</kbd> 다음/이전 곡</li>
  <li>LP 빼기: 레코드장 LP 에 마우스를 올리고 <b>×</b></li>
</ul>

<h3>4. 곡이 건너뛰어질 때</h3>
<p>그 앨범의 음원을 아직 못 찾은 거예요. 둘 중 하나를 하세요.</p>
<ul>
  <li><b>앨범 재생목록 링크 붙여넣기</b> (위 2번) — 가장 쉽고 정확해요</li>
  <li><b>YouTube API 키</b> 넣기 — 레코드장 오른쪽 위 🔑 → 키 붙여넣고 저장. 그러면 곡마다 자동으로 찾아요</li>
</ul>
<details>
  <summary>YouTube API 키 만드는 법 (무료, 약 5분)</summary>
  <ol>
    <li><a href="https://console.cloud.google.com/" target="_blank" rel="noopener">Google Cloud 콘솔</a>에서 프로젝트 만들기</li>
    <li><b>API 및 서비스 → 라이브러리</b> → “YouTube Data API v3” → <b>사용</b></li>
    <li><b>사용자 인증 정보 → 사용자 인증 정보 만들기 → API 키</b></li>
    <li>만든 키를 복사해 LP Room 🔑 에 붙여넣고 저장</li>
  </ol>
  <p>하루 무료 한도는 10,000 이고 곡 하나 찾는 데 보통 100~300 을 써요. 🔑 창에서 오늘 쓴 양을 볼 수 있어요. 키는 이 브라우저에만 저장돼요.</p>
</details>

<h3>5. 알아둘 점</h3>
<ul>
  <li>레코드장과 키는 <b>지금 쓰는 브라우저에만</b> 저장돼요. 다른 컴퓨터·브라우저에서는 처음부터 시작해요</li>
  <li>✓ 표시는 아티스트 공식 음원으로 확인된 곡, ≈ 표시는 원곡이 없어 아티스트 본인의 다른 녹음으로 트는 곡이에요</li>
  <li>앨범 정보는 MusicBrainz·Discogs, 음원은 유튜브에서 가져와요. 개인 감상용으로 써 주세요</li>
</ul>
`,
  en: `
<h2>How to use LP Room</h2>
<p class="g-lead">LP Room plays YouTube audio on a turntable, like a real record player. Fill your crate with LPs and put them on the turntable.</p>

<h3>1. Add LPs</h3>
<ol>
  <li>Type an <b>album, artist or song</b> into the <b>Crate</b> search box and click <b>Search</b>.</li>
  <li>Click an LP in the results (the most popular come first) to add it to your crate.</li>
  <li>Albums with a real vinyl release keep that LP's sides (A, B, C…) and labels.</li>
</ol>

<h3>2. Add from a YouTube link <span class="g-tag">recommended · no key</span></h3>
<ul>
  <li><b>Album playlist link:</b> in YouTube Music or YouTube, open an album → <b>Share → Copy link</b>, then paste it into the search box. LP Room finds the album, adds it to your crate, and links every track to official audio.</li>
  <li><b>Video link:</b> adds one song as a single.</li>
  <li><b>A long video with many songs</b> (a medley or full album): LP Room splits it into tracks using the track times (<kbd>0:00 Song name</kbd>) in the description or comments. With an API key it finds them on its own; without one, a window asks you to paste them.</li>
  <li>The 🔗 button above the track list shows the same tip.</li>
</ul>

<h3>3. Listen</h3>
<ul>
  <li>Click an LP in your crate to put it on the turntable. Press <b>▶</b> or the turntable's <b>START</b>.</li>
  <li>Pick a track in the list, or switch sides with the <b>A · B · C</b> tabs. The tonearm moves to that track.</li>
  <li><b>Click the record</b> to drop the needle there (hover to see the track and time).</li>
  <li>Buttons below: shuffle · previous/next · repeat one · volume · <b>crackle knob</b> (drag up/down or scroll, 0–100%; double-click to reset).</li>
  <li>Keyboard: <kbd>Space</kbd> play/pause · <kbd>←</kbd><kbd>→</kbd> 10 seconds · <kbd>N</kbd>/<kbd>P</kbd> next/previous track.</li>
  <li>Remove an LP: hover it in the crate and click <b>×</b>.</li>
</ul>

<h3>4. If tracks are skipped</h3>
<p>LP Room hasn't found audio for that album yet. Do one of these:</p>
<ul>
  <li><b>Paste the album playlist link</b> (step 2). Easiest and most accurate.</li>
  <li><b>Add a YouTube API key:</b> click 🔑 at the top right of the crate, paste the key, and save. Each track is then found automatically.</li>
</ul>
<details>
  <summary>How to make a YouTube API key (free, about 5 minutes)</summary>
  <ol>
    <li>Create a project in the <a href="https://console.cloud.google.com/" target="_blank" rel="noopener">Google Cloud console</a>.</li>
    <li><b>APIs &amp; Services → Library</b> → “YouTube Data API v3” → <b>Enable</b>.</li>
    <li><b>Credentials → Create credentials → API key</b>.</li>
    <li>Copy the key, paste it into LP Room's 🔑 box, and save.</li>
  </ol>
  <p>The free quota is 10,000 a day, and finding a track usually takes 100–300. The 🔑 box shows today's usage. The key is stored only in this browser.</p>
</details>

<h3>5. Good to know</h3>
<ul>
  <li>Your crate and keys are stored <b>only in this browser</b>. Another computer or browser starts empty.</li>
  <li>✓ marks official audio from the artist. ≈ marks a track played from the artist's own re-recording because the original isn't on YouTube.</li>
  <li>Album details come from MusicBrainz and Discogs, and audio from YouTube. For personal listening.</li>
</ul>
`,
};
