const t = (key, subs) => chrome.i18n.getMessage(key, subs);

document.addEventListener('DOMContentLoaded', () => {
  // 0. 브라우저 언어에 맞춰 화면 텍스트 적용 (_locales/*/messages.json)
  document.documentElement.lang = chrome.i18n.getUILanguage();
  document.querySelectorAll('[data-i18n]').forEach(el => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });

  const channelInput = document.getElementById('channel-input');
  const rememberBtn = document.getElementById('remember-btn');
  const goBtn = document.getElementById('go-analytics-btn');
  const statusMsg = document.getElementById('status-msg');

  function showStatus(text, color = '#137333') {
    statusMsg.textContent = text;
    statusMsg.style.color = color;
  }

  // 1. 저장된 채널 코드 불러오기
  chrome.storage.local.get(['savedChannelId'], (res) => {
    if (res.savedChannelId) {
      channelInput.value = res.savedChannelId;
    }
  });

  // 2. 수동으로 직접 타이핑해서 넣을 때도 즉시 자동 기억(저장)
  channelInput.addEventListener('input', () => {
    const val = channelInput.value.trim();
    chrome.storage.local.set({ savedChannelId: val }, () => {
      showStatus(t('statusAutoSaved'), '#065fd4');
    });
  });

  // 3. '채널 기억하기' 버튼 클릭 시 현재 페이지에서 채널 코드(UC...) 추출
  rememberBtn.addEventListener('click', async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) {
        showStatus(t('statusNoTab'), '#d93025');
        return;
      }

      let foundId = null;

      // (1) URL에 /channel/UC... 가 바로 들어있는 경우 (유튜브 스튜디오 또는 일반 채널 URL)
      if (tab.url) {
        const urlMatch = tab.url.match(/\/channel\/(UC[a-zA-Z0-9_-]{22})/);
        if (urlMatch) {
          foundId = urlMatch[1];
        }
      }

      // (2) URL에 없는 경우 (@핸들 페이지, 동영상 시청 페이지, 스튜디오 세부 페이지 등) DOM 내부 탐색
      if (!foundId && tab.id && tab.url && !tab.url.startsWith('chrome://')) {
        try {
          const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
              // 메타 태그 확인
              const meta = document.querySelector('meta[itemprop="channelId"], meta[itemprop=" identifier"]');
              if (meta && meta.content && meta.content.startsWith('UC')) return meta.content;

              // canonical 또는 RSS 링크 확인
              const canonical = document.querySelector('link[rel="canonical"]');
              if (canonical && canonical.href) {
                const m = canonical.href.match(/\/channel\/(UC[a-zA-Z0-9_-]{22})/);
                if (m) return m[1];
              }

              // 유튜브 스튜디오 내부 카드나 링크에서 UC 코드 탐색
              const studioLink = document.querySelector('a[href*="/channel/UC"]');
              if (studioLink) {
                const m = studioLink.getAttribute('href').match(/\/channel\/(UC[a-zA-Z0-9_-]{22})/);
                if (m) return m[1];
              }

              // 페이지 HTML 소스 내 externalId / channelId 매칭
              const html = document.documentElement.innerHTML;
              const match = html.match(/"(?:channelId|externalId)"\s*:\s*"(UC[a-zA-Z0-9_-]{22})"/);
              if (match) return match[1];

              return null;
            }
          });

          if (results && results[0] && results[0].result) {
            foundId = results[0].result;
          }
        } catch (scriptErr) {
          // 권한 제한 페이지 등 무시
        }
      }

      if (foundId) {
        channelInput.value = foundId;
        chrome.storage.local.set({ savedChannelId: foundId }, () => {
          showStatus(t('statusExtracted'), '#137333');
        });
      } else {
        showStatus(t('statusNotFound'), '#d93025');
      }
    } catch (err) {
      showStatus(t('statusExtractError'), '#d93025');
    }
  });

  // 4. '나의 채널 분석 바로가기' 버튼 클릭 시 해당 채널 분석 페이지로 이동
  goBtn.addEventListener('click', async () => {
    const channelId = channelInput.value.trim();
    if (!channelId) {
      showStatus(t('statusEnterFirst'), '#d93025');
      channelInput.focus();
      return;
    }

    // 이동 전 한 번 더 확실하게 저장
    chrome.storage.local.set({ savedChannelId: channelId });

    const targetUrl = `https://studio.youtube.com/channel/${encodeURIComponent(channelId)}/analytics/tab-overview/period-default`;

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url && tab.url.includes('studio.youtube.com')) {
      // 이미 유튜브 스튜디오 탭이면 현재 탭에서 바로 이동
      chrome.tabs.update(tab.id, { url: targetUrl });
    } else {
      // 다른 사이트를 보고 있으면 새 탭으로 열기
      chrome.tabs.create({ url: targetUrl });
    }
    window.close();
  });
});