// 툴바 아이콘을 누르면 현재 탭의 턴테이블을 보이기/숨기기 합니다.
chrome.action.onClicked.addListener((tab) => {
  if (!tab.id) return;
  chrome.tabs.sendMessage(tab.id, { type: 'lp-toggle' }).catch(() => {
    // 유튜브가 아닌 탭에서는 콘텐츠 스크립트가 없으므로 무시합니다.
  });
});
