(function() {
  let isScanning = false;
  let lastRawSum = 0; // 클립보드 복사용 순수 숫자 저장 변수

  // 확장 프로그램 UI 문구 (_locales/*/messages.json, 브라우저 언어 기준)
  const t = (key, subs) => chrome.i18n.getMessage(key, subs);

  // 유튜브 스튜디오 표시 언어(한국어/영어)에 상관없이 '어제' 시간대 판별
  const YESTERDAY_RE = /^\s*(어제|yesterday)/i;

  // 호버카드 시간대 텍스트에서 시작 시각(0~23) 추출
  // 예: "어제, 14:00~15:00", "어제, 오후 2:00~오후 3:00", "Yesterday, 2:00 PM – 3:00 PM", "Yesterday, 2:00 – 3:00 PM"
  function parseStartHour(text) {
    if (!text) return null;
    const times = [...text.matchAll(/(오전|오후)?\s*(\d{1,2}):00\s*([AaPp]\.?[Mm]\.?)?/g)];
    if (times.length === 0) return null;

    const meridiemOf = (m) => {
      const token = (m[1] || m[3] || '').toLowerCase().replace(/\./g, '');
      if (token === '오후' || token === 'pm') return 'pm';
      if (token === '오전' || token === 'am') return 'am';
      return null;
    };

    let hour = parseInt(times[0][2], 10);
    let meridiem = meridiemOf(times[0]);
    if (!meridiem && times[1]) {
      // "2:00 – 3:00 PM"처럼 끝 시각에만 AM/PM이 붙은 경우
      meridiem = meridiemOf(times[1]);
      const endHour = parseInt(times[1][2], 10);
      if (hour === 11 && endHour === 12) meridiem = meridiem === 'pm' ? 'am' : 'pm';
    }
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    return hour >= 0 && hour <= 23 ? hour : null;
  }

  // 차트의 마지막 막대(진행 중인 현재 시간대) 기준으로 선택 가능한 최대 완료 시각 계산
  function getMaxAllowedHour(lastDomainText) {
    const hour = parseStartHour(lastDomainText);
    return hour !== null ? hour : new Date().getHours();
  }

  function findViewsMetricContainer(card) {
    if (!card) return null;
    const containers = card.querySelectorAll('.metric-container');
    for (const c of containers) {
      const text = c.textContent || '';
      if (text.includes('48시간') || text.includes('조회수') || /48 hours|views/i.test(text)) {
        return c;
      }
    }
    return containers.length > 1 ? containers[1] : containers[0];
  }

  // 1순위: mini-card 속성(JSON)에서 데이터 추출
  function getChartDataFromAttr(card) {
    try {
      const attr = card.getAttribute('mini-card');
      if (!attr) return null;
      const parsed = JSON.parse(attr);
      const data = parsed?.last48HoursData?.mainChart?.data;
      if (!Array.isArray(data) || data.length < 24) return null;

      const recentSum = data.slice(-24).reduce((acc, d) => acc + (Number(d.y) || 0), 0);
      const zeroCount = data.slice(0, 22).filter(d => d.y === 0).length;
      if (zeroCount > 15 && recentSum > 0) {
        return null;
      }
      return data.map(d => ({
        domainText: d.hovercardInfo?.domainText || '',
        value: Number(d.y) || 0
      }));
    } catch (e) {
      return null;
    }
  }

  // 2순위: 실제 그려진 48개 막대(path.bar)에서 호버카드(#value) 또는 data-rect 비율로 정밀 추출
  async function extractDataFromChartDOM(card) {
    const chartBase = card.querySelector('yta-line-chart-base#chart') || document.querySelector('yta-line-chart-base#chart');
    if (!chartBase) return null;

    const bars = Array.from(chartBase.querySelectorAll('g[series-id="EXTERNAL_VIEWS"] path.bar, g.bar-group path.bar'));
    if (bars.length < 24) return null;

    const hovercard = chartBase.querySelector('yta-hovercard');
    const titleEl = hovercard ? hovercard.querySelector('#title') : null;
    const valEl = hovercard ? hovercard.querySelector('#value') : null;
    const capturePane = chartBase.querySelector('rect.mouseCapturePane');

    let results = [];

    if (capturePane && titleEl && valEl) {
      const paneRect = capturePane.getBoundingClientRect();
      if (paneRect.width > 0) {
        for (let i = 0; i < bars.length; i++) {
          const barRect = bars[i].getBoundingClientRect();
          const clientX = barRect.left + barRect.width / 2;
          const clientY = paneRect.top + paneRect.height / 2;

          capturePane.dispatchEvent(new MouseEvent('mousemove', {
            bubbles: true,
            cancelable: true,
            clientX: clientX,
            clientY: clientY
          }));

          await new Promise(r => setTimeout(r, 8));

          const dText = (titleEl.textContent || '').trim();
          const vText = (valEl.textContent || '').replace(/[^0-9]/g, '');
          const val = vText ? parseInt(vText, 10) : null;

          results.push({
            domainText: dText,
            value: val,
            bar: bars[i]
          });
        }
        capturePane.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
      }
    }

    const validHoverValues = results.filter(r => r.value !== null && r.value >= 0);
    const uniqueTitles = new Set(results.map(r => r.domainText).filter(Boolean));

    if (validHoverValues.length === bars.length && uniqueTitles.size >= 24) {
      return results;
    }

    let attrDomains = [];
    try {
      const parsed = JSON.parse(card.getAttribute('mini-card') || '{}');
      attrDomains = (parsed?.last48HoursData?.mainChart?.data || []).map(d => d.hovercardInfo?.domainText || '');
    } catch (e) {}

    let total48h = 0;
    const metricContainer = findViewsMetricContainer(card);
    const metricValEl = metricContainer ? metricContainer.querySelector('.metric-value') : null;
    if (metricValEl && metricValEl.textContent) {
      total48h = parseInt(metricValEl.textContent.replace(/[^0-9]/g, ''), 10) || 0;
    }

    const heights = bars.map(b => {
      const dr = b.getAttribute('data-rect');
      if (dr) {
        const parts = dr.split(',');
        if (parts.length === 4) {
          return Math.abs(parseFloat(parts[3])) || 0;
        }
      }
      return b.getBoundingClientRect().height || 0;
    });

    const totalHeight = heights.reduce((a, b) => a + b, 0);

    return bars.map((b, idx) => {
      const h = heights[idx];
      const estimatedVal = (totalHeight > 0 && total48h > 0)
        ? Math.round((h / totalHeight) * total48h)
        : 0;
      return {
        domainText: results[idx]?.domainText || attrDomains[idx] || '',
        value: (results[idx]?.value !== null && results[idx]?.value !== undefined && uniqueTitles.size >= 24)
          ? results[idx].value
          : estimatedVal
      };
    });
  }

  async function calculateAndRender(card, forceRescan = false) {
    if (isScanning) return;
    const resultEl = document.getElementById('yt-inline-calc-result');
    const hourInput = document.getElementById('yt-inline-hour-input');
    const syncHourEl = document.getElementById('yt-inline-sync-hour');
    if (!resultEl || !hourInput || !syncHourEl) return;

    isScanning = true;
    try {
      if (forceRescan || !card._cached48hData) {
        resultEl.textContent = t('calcCalculating');
        let data = getChartDataFromAttr(card);
        if (!data) {
          data = await extractDataFromChartDOM(card);
        }
        if (!data || data.length === 0) {
          resultEl.textContent = t('calcWaiting');
          isScanning = false;
          return;
        }
        card._cached48hData = data;
      }

      const data = card._cached48hData;
      const lastBarDomain = data[data.length - 1]?.domainText || '';
      const maxHour = getMaxAllowedHour(lastBarDomain);

      hourInput.max = maxHour;
      let targetHour = parseInt(hourInput.value, 10);
      if (isNaN(targetHour) || targetHour < 0) targetHour = 0;
      if (targetHour > maxHour) {
        targetHour = maxHour;
        hourInput.value = targetHour;
      }
      syncHourEl.textContent = targetHour.toString().padStart(2, '0');

      let startIdx = -1;
      for (let i = 0; i < data.length; i++) {
        const dt = data[i].domainText || '';
        if (YESTERDAY_RE.test(dt) && parseStartHour(dt) === targetHour) {
          startIdx = i;
          break;
        }
      }

      if (startIdx === -1) {
        const offsetFromEnd = (maxHour - targetHour) + 24;
        startIdx = (data.length - 1) - offsetFromEnd;
      }

      if (startIdx < 0) startIdx = 0;
      const slice = data.slice(startIdx, startIdx + 24);
      const sum = slice.reduce((acc, cur) => acc + (Number(cur.value) || 0), 0);

      lastRawSum = sum; // 콤마 없는 순수 숫자 저장
      resultEl.textContent = t('calcResult', [sum.toLocaleString()]);
    } finally {
      isScanning = false;
    }
  }

  function injectInlineUI() {
    const card = document.querySelector('yta-latest-activity-card');
    if (!card) return;

    const bars = card.querySelectorAll('yta-line-chart-base path.bar');
    if (bars.length < 24) return;

    const metricContainer = findViewsMetricContainer(card);
    if (!metricContainer) return;

    const metricValueEl = metricContainer.querySelector('.metric-value');
    if (!metricValueEl) return;

    // 이미 UI가 주입되어 있는 경우: 48시간 총 조회수가 바뀌었는지 감지해 자동 재계산
    const currentTotalText = (metricValueEl.textContent || '').trim();
    if (document.getElementById('yt-inline-24h-calc')) {
      if (card._lastTotalText && card._lastTotalText !== currentTotalText) {
        card._lastTotalText = currentTotalText;
        calculateAndRender(card, true);
      }
      return;
    }
    card._lastTotalText = currentTotalText;

    const rowWrapper = document.createElement('div');
    rowWrapper.id = 'yt-inline-row-wrapper';
    rowWrapper.style.cssText = `
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      width: 100%;
      gap: 8px;
      flex-wrap: wrap;
    `;

    metricValueEl.parentNode.insertBefore(rowWrapper, metricValueEl);
    rowWrapper.appendChild(metricValueEl);

    const maxHour = getMaxAllowedHour('');
    const initialHour = Math.min(8, maxHour);

    const calcBox = document.createElement('div');
    calcBox.id = 'yt-inline-24h-calc';
    calcBox.style.cssText = `
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      text-align: right;
      margin-left: auto;
      line-height: 1.3;
    `;

    calcBox.innerHTML = `
      <div id="yt-inline-calc-result" title="${t('copyBtnTitle')}" style="font-size: 16px; font-weight: 700; color: #065fd4; letter-spacing: -0.3px; cursor: pointer;">
        ${t('calcCalculating')}
      </div>
      <div style="display: flex; align-items: center; justify-content: flex-end; gap: 3px; font-size: 11px; color: #606060; margin-top: 2px;">
        <span>${t('calcYesterday')}</span>
        <input type="number" id="yt-inline-hour-input" min="0" max="${maxHour}" value="${initialHour}" 
          style="width: 34px; height: 18px; padding: 0 2px; font-size: 11px; text-align: center; border: 1px solid #ccc; border-radius: 3px; font-weight: bold; color: #0f0f0f; background: #fff;">
        <span>${t('calcToToday')} <span id="yt-inline-sync-hour" style="font-weight:bold;">${initialHour.toString().padStart(2, '0')}</span>${t('calcHourSuffix')}</span>
        <button id="yt-inline-copy-btn" title="${t('copyBtnTitle')}" style="margin-left: 3px; padding: 1px 6px; font-size: 10px; font-weight: 600; color: #065fd4; background: #f0f6ff; border: 1px solid #b6d4fe; border-radius: 3px; cursor: pointer;">${t('copyBtn')}</button>
      </div>
    `;

    rowWrapper.appendChild(calcBox);

    const hourInput = document.getElementById('yt-inline-hour-input');
    const copyBtn = document.getElementById('yt-inline-copy-btn');
    const resultEl = document.getElementById('yt-inline-calc-result');

    hourInput.addEventListener('input', () => {
      calculateAndRender(card, false);
    });

    // 복사 버튼 또는 결과 숫자 클릭 시 콤마(,)와 '회'를 뺀 순수 숫자만 클립보드에 저장
    async function copyResult() {
      const rawNumber = lastRawSum
        ? String(lastRawSum)
        : (resultEl ? resultEl.textContent.replace(/[^0-9]/g, '') : '');

      if (!rawNumber) return;

      try {
        await navigator.clipboard.writeText(rawNumber);
      } catch (err) {
        // 클립보드 API 권한 제한 시 폴백(Fallback) 복사
        const tempInput = document.createElement('textarea');
        tempInput.value = rawNumber;
        document.body.appendChild(tempInput);
        tempInput.select();
        document.execCommand('copy');
        document.body.removeChild(tempInput);
      }

      copyBtn.textContent = t('copiedBtn');
      copyBtn.style.color = '#137333';
      copyBtn.style.background = '#e6f4ea';
      copyBtn.style.borderColor = '#a8dab5';

      setTimeout(() => {
        copyBtn.textContent = t('copyBtn');
        copyBtn.style.color = '#065fd4';
        copyBtn.style.background = '#f0f6ff';
        copyBtn.style.borderColor = '#b6d4fe';
      }, 1200);
    }

    copyBtn.addEventListener('click', copyResult);
    resultEl.addEventListener('click', copyResult);

    calculateAndRender(card, true);
  }

  const observer = new MutationObserver(() => {
    injectInlineUI();
  });

  if (document.body) {
    injectInlineUI();
    observer.observe(document.body, { childList: true, subtree: true });
  } else {
    window.addEventListener('DOMContentLoaded', () => {
      injectInlineUI();
      observer.observe(document.body, { childList: true, subtree: true });
    });
  }
})();