/**
 * 投資組合資產配置與再平衡試算器 - 主應用程式與安全 DOM 渲染
 *
 * 設計原則：
 * - 嚴格禁止使用 HTML 字串插入資料，全面以 createElement / textContent 操作 DOM
 * - 使用單一命名空間 RebalanceApp，支援 file:// 與 GitHub Pages
 * - 即時編輯列內欄位時僅更新試算文字節點，保留輸入焦點與游標位置
 */
(function (root) {
  'use strict';

  const calc = root.RebalanceCalc;
  const store = root.RebalanceStorage;
  const chart = root.RebalanceChart;

  if (!calc || !store) {
    return;
  }

  const MAX_NAME_LENGTH = store.MAX_NAME_LENGTH || 40;
  const intFormatter = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0
  });

  /**
   * 應用程式狀態與 DOM 快取
   */
  const appState = {
    version: store.SCHEMA_VERSION,
    mode: 'standard',
    newCash: 0,
    assets: []
  };

  const TEMPLATES = [
    {
      id: 'baseline',
      name: '預設基準',
      description: '40% 台灣核心＋30% 全球股票＋20% 債券＋10% 現金',
      weights: [40, 30, 20, 10]
    },
    {
      id: 'balanced-income',
      name: '穩健配息型',
      description: '35% 台灣核心＋25% 全球股票＋30% 債券＋10% 現金',
      weights: [35, 25, 30, 10]
    },
    {
      id: 'growth',
      name: '積極成長型',
      description: '25% 台灣核心＋50% 全球股票＋15% 債券＋10% 現金',
      weights: [25, 50, 15, 10]
    }
  ];

  /** @type {Map<string, object>} 依資產 id 對應表格列 DOM 參考 */
  const rowRefs = new Map();
  let dom = null;
  let lastStorageWarning = false;

  /**
   * 消除 -0 並四捨五入至整數
   * @param {number} num
   * @returns {number}
   */
  function roundInt(num) {
    return calc.normalizeZero(Math.round(num), 0.5);
  }

  /**
   * 消除 -0 並四捨五入至小數 1 位
   * @param {number} num
   * @returns {number}
   */
  function roundPct(num) {
    const rounded = Math.round(num * 10) / 10;
    return calc.normalizeZero(rounded, 0.05);
  }

  /**
   * 格式化整數金額為 NT$ X,XXX
   * @param {number} amount
   * @returns {string}
   */
  function formatCurrency(amount) {
    const rounded = roundInt(amount);
    if (rounded < 0) {
      return '-NT$ ' + intFormatter.format(Math.abs(rounded));
    }
    return 'NT$ ' + intFormatter.format(rounded);
  }

  /**
   * 格式化帶正負號整數金額
   * @param {number} amount
   * @returns {string}
   */
  function formatSignedCurrency(amount) {
    const rounded = roundInt(amount);
    if (rounded > 0) {
      return '+NT$ ' + intFormatter.format(rounded);
    }
    if (rounded < 0) {
      return '-NT$ ' + intFormatter.format(Math.abs(rounded));
    }
    return 'NT$ 0';
  }

  /**
   * 格式化百分比（小數 1 位）
   * @param {number} pct
   * @returns {string}
   */
  function formatPercent(pct) {
    return roundPct(pct).toFixed(1) + '%';
  }

  /**
   * 格式化帶正負號百分比（小數 1 位）
   * @param {number} pct
   * @returns {string}
   */
  function formatSignedPercent(pct) {
    const rounded = roundPct(pct);
    if (rounded > 0) {
      return '+' + rounded.toFixed(1) + '%';
    }
    return rounded.toFixed(1) + '%';
  }

  /**
   * 顯示上方狀態訊息列
   * @param {string} message
   * @param {'info' | 'success' | 'error'} [type='info']
   */
  function showStatusMessage(message, type) {
    if (!dom.statusMessage || !dom.statusMessageText) {
      return;
    }
    dom.statusMessage.classList.remove('is-error', 'is-success');
    if (type === 'error') {
      dom.statusMessage.classList.add('is-error');
    } else if (type === 'success') {
      dom.statusMessage.classList.add('is-success');
    }
    dom.statusMessageText.textContent = message;
    dom.statusMessage.hidden = false;
  }

  /**
   * 隱藏上方狀態訊息列
   */
  function hideStatusMessage() {
    if (!dom.statusMessage) {
      return;
    }
    dom.statusMessage.hidden = true;
    dom.statusMessageText.textContent = '';
    dom.statusMessage.classList.remove('is-error', 'is-success');
  }

  /**
   * 顯示新增資產表單錯誤訊息
   * @param {string} message
   */
  function showAddFormError(message) {
    if (!dom.addFormError) {
      return;
    }
    dom.addFormError.textContent = message;
    dom.addFormError.hidden = false;
  }

  /**
   * 清除新增資產表單錯誤狀態
   */
  function clearAddFormError() {
    if (!dom.addFormError) {
      return;
    }
    dom.addFormError.textContent = '';
    dom.addFormError.hidden = true;
    dom.newAssetName.classList.remove('is-invalid');
    dom.newAssetValue.classList.remove('is-invalid');
    dom.newAssetWeight.classList.remove('is-invalid');
  }

  /**
   * 將目前狀態保存至 localStorage
   */
  function persistState() {
    const res = store.saveState(appState);
    if (!res.ok) {
      lastStorageWarning = true;
      showStatusMessage(res.error, 'error');
    } else if (lastStorageWarning) {
      lastStorageWarning = false;
      hideStatusMessage();
    }
  }

  /**
   * 同步模式按鈕與新增資金欄位
   */
  function syncModeControls() {
    const isCashflow = appState.mode === 'cashflow';
    dom.modeStandard.classList.toggle('is-active', !isCashflow);
    dom.modeStandard.setAttribute('aria-checked', isCashflow ? 'false' : 'true');
    dom.modeCashflow.classList.toggle('is-active', isCashflow);
    dom.modeCashflow.setAttribute('aria-checked', isCashflow ? 'true' : 'false');
    dom.newCashGroup.hidden = !isCashflow;
    dom.newCashInput.value = String(appState.newCash);
  }

  /**
   * 切換分頁
   * @param {string} tabName
   */
  function handleTabChange(tabName) {
    for (let i = 0; i < dom.tabButtons.length; i += 1) {
      const button = dom.tabButtons[i];
      const active = button.dataset.tab === tabName;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    for (let i = 0; i < dom.tabPanels.length; i += 1) {
      const panel = dom.tabPanels[i];
      panel.hidden = panel.dataset.panel !== tabName;
    }
  }

  /**
   * 切換再平衡模式
   * @param {'standard' | 'cashflow'} mode
   */
  function handleModeChange(mode) {
    if (mode !== 'standard' && mode !== 'cashflow') {
      return;
    }
    appState.mode = mode;
    persistState();
    syncModeControls();
    updateCalculatedView();
  }

  /**
   * 處理新增資金即時輸入
   * @param {HTMLInputElement} input
   */
  function handleNewCashInput(input) {
    const raw = input.value.trim();
    if (raw === '') {
      input.classList.remove('is-invalid');
      appState.newCash = 0;
      persistState();
      updateCalculatedView();
      return;
    }

    const parsed = calc.sanitizeNonNegativeNumber(raw);
    if (!parsed.isValid) {
      input.classList.add('is-invalid');
      appState.newCash = 0;
      persistState();
      updateCalculatedView();
      return;
    }

    input.classList.remove('is-invalid');
    appState.newCash = parsed.value;
    persistState();
    updateCalculatedView();
  }

  /**
   * 新增資金失焦時同步乾淨數值
   * @param {HTMLInputElement} input
   */
  function handleNewCashBlur(input) {
    const wasInvalid = input.classList.contains('is-invalid');
    input.value = String(appState.newCash);
    input.classList.remove('is-invalid');
    persistState();
    if (wasInvalid) {
      showStatusMessage('新增資金不可為負數或無效值，已防呆為 NT$ 0。', 'error');
    }
  }

  /**
   * 重設為預設四筆基準資產
   */
  function handleResetDefault() {
    const confirmed = window.confirm(
      '確定要恢復預設 4 筆基準資產嗎？目前的資產與模式設定將會被取代。'
    );
    if (!confirmed) {
      return;
    }

    const defaultState = store.getDefaultState();
    appState.version = defaultState.version;
    appState.mode = defaultState.mode;
    appState.newCash = defaultState.newCash;
    appState.assets = defaultState.assets;
    persistState();
    syncModeControls();
    rebuildTableRows();
    updateCalculatedView();
    showStatusMessage('已恢復預設 4 筆基準資產。', 'success');
  }

  /**
   * 將目標權重依總和比例正規化至 100%
   */
  function handleNormalizeWeights() {
    const normalized = calc.normalizeTargetWeights(appState.assets);
    if (!normalized.ok) {
      let message = '無法正規化目標權重。';
      if (normalized.reason === 'empty') {
        message = '目前沒有資產，無法正規化目標權重。';
      } else if (normalized.reason === 'zero') {
        message = '目標權重總和為 0，無法正規化。';
      } else if (normalized.reason === 'invalid') {
        message = '目標權重包含無效值，無法正規化。';
      }
      showStatusMessage(message, 'error');
      return;
    }

    for (let i = 0; i < normalized.items.length; i += 1) {
      const asset = findAssetById(normalized.items[i].id);
      if (asset) {
        asset.targetWeight = normalized.items[i].targetWeight;
      }
    }

    persistState();
    rebuildTableRows();
    updateCalculatedView();
    showStatusMessage('已將目標權重正規化為總和 100.0%。', 'success');
  }

  /**
   * 套用範本，保留目前總資產並依權重重建四筆基準資產
   * @param {string} templateId
   */
  function handleApplyTemplate(templateId) {
    const template = TEMPLATES.find(function (item) {
      return item.id === templateId;
    });
    if (!template) {
      return;
    }

    const currentTotal = calc.calculateTotalValue(appState.assets);
    const baseTotal = currentTotal > 0 ? currentTotal : 1000000;
    const names = ['0050', 'VTI', 'BND', '現金'];
    appState.assets = template.weights.map(function (weight, index) {
      return {
        id: store.generateAssetId(),
        name: names[index],
        value: baseTotal * (weight / 100),
        targetWeight: weight
      };
    });

    persistState();
    rebuildTableRows();
    updateCalculatedView();
    showStatusMessage('已套用「' + template.name + '」範本。', 'success');
  }

  /**
   * 建立範本卡片（純 DOM API）
   */
  function renderTemplateCards() {
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < TEMPLATES.length; i += 1) {
      const template = TEMPLATES[i];
      const card = document.createElement('article');
      card.className = 'template-card';

      const title = document.createElement('h3');
      title.className = 'template-title';
      title.textContent = template.name;
      card.appendChild(title);

      const desc = document.createElement('p');
      desc.className = 'template-desc';
      desc.textContent = template.description;
      card.appendChild(desc);

      const weights = document.createElement('p');
      weights.className = 'template-weights';
      weights.textContent = template.weights.join(' / ') + '%';
      card.appendChild(weights);

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-primary';
      button.textContent = '套用此範本';
      button.addEventListener('click', function () {
        handleApplyTemplate(template.id);
      });
      card.appendChild(button);
      fragment.appendChild(card);
    }
    dom.templateGrid.replaceChildren(fragment);
  }

  /**
   * 下載文字檔
   * @param {string} text
   * @param {string} filename
   * @param {string} mime
   */
  function downloadText(text, filename, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  /**
   * 匯出 JSON
   */
  function handleExportJson() {
    const payload = {
      version: appState.version,
      mode: appState.mode,
      newCash: appState.newCash,
      assets: appState.assets
    };
    downloadText(
      JSON.stringify(payload, null, 2),
      'rebalance-portfolio.json',
      'application/json;charset=utf-8'
    );
    showStatusMessage('已匯出 JSON 報表。', 'success');
  }

  /**
   * 匯出 CSV（UTF-8 BOM + RFC 4180）
   */
  function handleExportCsv() {
    const result = appState.mode === 'cashflow'
      ? calc.calculateCashflowRebalance(appState.assets, appState.newCash)
      : calc.calculateStandardRebalance(appState.assets);
    const rows = [
      ['標的名稱', '目前市值', '實際權重', '目標權重', '權重差距', '目標市值', '再平衡建議']
    ];
    for (let i = 0; i < result.items.length; i += 1) {
      const item = result.items[i];
      rows.push([
        item.name,
        String(item.value),
        formatPercent(item.actualWeight),
        formatPercent(item.targetWeight),
        formatSignedPercent(item.weightGap),
        String(Math.round(item.targetValue)),
        getDiffBadgeInfo(item.diff).text
      ]);
    }

    const csv = rows.map(function (row) {
      return row.map(function (value) {
        const text = String(value);
        return '"' + text.replace(/"/g, '""') + '"';
      }).join(',');
    }).join('\r\n');

    downloadText('\ufeff' + csv, 'rebalance-report.csv', 'text/csv;charset=utf-8');
    showStatusMessage('已匯出 CSV 報表（UTF-8 BOM）。', 'success');
  }

  /**
   * 匯入 JSON
   * @param {Event} event
   */
  function handleImportJson(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) {
      return;
    }
    const reader = new FileReader();
    reader.onload = function () {
      try {
        const parsed = JSON.parse(String(reader.result));
        const normalized = store.normalizeState(parsed);
        if (!normalized) {
          throw new Error('invalid');
        }
        appState.version = normalized.version;
        appState.mode = normalized.mode;
        appState.newCash = normalized.newCash;
        appState.assets = normalized.assets;
        persistState();
        syncModeControls();
        rebuildTableRows();
        updateCalculatedView();
        showStatusMessage('已匯入 JSON 資料。', 'success');
      } catch (_err) {
        showStatusMessage('JSON 格式無效或資料結構不符，匯入已取消。', 'error');
      } finally {
        event.target.value = '';
      }
    };
    reader.onerror = function () {
      showStatusMessage('讀取 JSON 檔案失敗，匯入已取消。', 'error');
      event.target.value = '';
    };
    reader.readAsText(file, 'UTF-8');
  }

  /**
   * 依計算結果取得單筆列的建議調整標籤文字與樣式
   * @param {number} rawDiff
   * @returns {{ text: string, className: string }}
   */
  function getDiffBadgeInfo(rawDiff) {
    const rounded = roundInt(rawDiff);
    if (rounded > 0) {
      return {
        text: '增加 +NT$ ' + intFormatter.format(rounded),
        className: 'diff-badge is-buy'
      };
    }
    if (rounded < 0) {
      return {
        text: '減少 -NT$ ' + intFormatter.format(Math.abs(rounded)),
        className: 'diff-badge is-sell'
      };
    }
    return {
      text: '持平 NT$ 0',
      className: 'diff-badge is-neutral'
    };
  }

  /**
   * 依計算結果取得權重差距文字樣式
   * @param {number} rawGap
   * @returns {{ text: string, className: string }}
   */
  function getGapCellInfo(rawGap) {
    const rounded = roundPct(rawGap);
    if (rounded > 0) {
      return {
        text: '+' + rounded.toFixed(1) + '%',
        className: 'col-num mono text-buy'
      };
    }
    if (rounded < 0) {
      return {
        text: rounded.toFixed(1) + '%',
        className: 'col-num mono text-sell'
      };
    }
    return {
      text: '0.0%',
      className: 'col-num mono text-neutral'
    };
  }

  /**
   * 更新單一列的衍生試算儲存格與無障礙標籤
   * @param {object} ref
   * @param {object} calcItem
   */
  function updateRowDerivedCells(ref, calcItem) {
    const labelName = calcItem.name || '未命名標的';
    ref.nameInput.setAttribute('aria-label', labelName + ' 名稱');
    ref.valueInput.setAttribute('aria-label', labelName + ' 目前市值');
    ref.weightInput.setAttribute('aria-label', labelName + ' 目標權重');
    ref.deleteBtn.setAttribute('aria-label', '刪除 ' + labelName);

    ref.actualWeightCell.textContent = formatPercent(calcItem.actualWeight);

    const gapInfo = getGapCellInfo(calcItem.weightGap);
    ref.gapCell.textContent = gapInfo.text;
    ref.gapCell.className = gapInfo.className;

    ref.targetValueCell.textContent = formatCurrency(calcItem.targetValue);

    const badgeInfo = getDiffBadgeInfo(calcItem.diff);
    ref.diffBadge.textContent = badgeInfo.text;
    ref.diffBadge.className = badgeInfo.className;
  }

  /**
   * 建立單筆資產表格列（純安全 DOM API）
   * @param {object} asset
   * @returns {object} 列 DOM 參考物件
   */
  function createAssetRow(asset) {
    const tr = document.createElement('tr');
    tr.dataset.assetId = asset.id;

    // 1. 標的名稱
    const tdName = document.createElement('td');
    tdName.setAttribute('data-label', '標的名稱');
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'field-input table-input-name';
    nameInput.maxLength = MAX_NAME_LENGTH;
    nameInput.value = asset.name;
    tdName.appendChild(nameInput);
    tr.appendChild(tdName);

    // 2. 目前市值
    const tdValue = document.createElement('td');
    tdValue.setAttribute('data-label', '目前市值 (NT$)');
    tdValue.className = 'col-num';
    const valueInput = document.createElement('input');
    valueInput.type = 'number';
    valueInput.className = 'field-input table-input-num';
    valueInput.min = '0';
    valueInput.step = '1000';
    valueInput.setAttribute('inputmode', 'decimal');
    valueInput.value = String(asset.value);
    tdValue.appendChild(valueInput);
    tr.appendChild(tdValue);

    // 3. 實際權重
    const tdActual = document.createElement('td');
    tdActual.setAttribute('data-label', '實際權重');
    tdActual.className = 'col-num mono';
    tr.appendChild(tdActual);

    // 4. 目標權重
    const tdWeight = document.createElement('td');
    tdWeight.setAttribute('data-label', '目標權重 (%)');
    tdWeight.className = 'col-num';
    const weightInput = document.createElement('input');
    weightInput.type = 'number';
    weightInput.className = 'field-input table-input-num table-input-pct';
    weightInput.min = '0';
    weightInput.max = '100';
    weightInput.step = '0.1';
    weightInput.setAttribute('inputmode', 'decimal');
    weightInput.value = String(asset.targetWeight);
    tdWeight.appendChild(weightInput);
    tr.appendChild(tdWeight);

    // 5. 權重差距（目標 − 實際）
    const tdGap = document.createElement('td');
    tdGap.setAttribute('data-label', '權重差距 (目標−實際)');
    tdGap.className = 'col-num mono text-neutral';
    tr.appendChild(tdGap);

    // 6. 目標市值
    const tdTargetValue = document.createElement('td');
    tdTargetValue.setAttribute('data-label', '目標市值 (NT$)');
    tdTargetValue.className = 'col-num mono';
    tr.appendChild(tdTargetValue);

    // 7. 建議調整金額
    const tdDiff = document.createElement('td');
    tdDiff.setAttribute('data-label', '建議調整 (NT$)');
    tdDiff.className = 'col-num mono';
    const diffBadge = document.createElement('span');
    diffBadge.className = 'diff-badge is-neutral';
    tdDiff.appendChild(diffBadge);
    tr.appendChild(tdDiff);

    // 8. 刪除操作
    const tdActions = document.createElement('td');
    tdActions.setAttribute('data-label', '操作');
    tdActions.className = 'col-actions';
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn-icon-danger';
    deleteBtn.textContent = '刪除';
    tdActions.appendChild(deleteBtn);
    tr.appendChild(tdActions);

    // 綁定列內編輯與刪除事件
    nameInput.addEventListener('input', function () {
      handleNameInput(asset.id, nameInput);
    });
    nameInput.addEventListener('blur', function () {
      handleNameBlur(asset.id, nameInput);
    });

    valueInput.addEventListener('input', function () {
      handleValueInput(asset.id, valueInput);
    });
    valueInput.addEventListener('blur', function () {
      handleValueBlur(asset.id, valueInput);
    });

    weightInput.addEventListener('input', function () {
      handleWeightInput(asset.id, weightInput);
    });
    weightInput.addEventListener('blur', function () {
      handleWeightBlur(asset.id, weightInput);
    });

    deleteBtn.addEventListener('click', function () {
      handleDeleteAsset(asset.id);
    });

    return {
      tr: tr,
      nameInput: nameInput,
      valueInput: valueInput,
      actualWeightCell: tdActual,
      weightInput: weightInput,
      gapCell: tdGap,
      targetValueCell: tdTargetValue,
      diffBadge: diffBadge,
      deleteBtn: deleteBtn
    };
  }

  /**
   * 依 ID 尋找資產項目
   * @param {string} id
   * @returns {object | null}
   */
  function findAssetById(id) {
    for (let i = 0; i < appState.assets.length; i += 1) {
      if (appState.assets[i].id === id) {
        return appState.assets[i];
      }
    }
    return null;
  }

  /**
   * 處理名稱即時輸入
   * @param {string} id
   * @param {HTMLInputElement} input
   */
  function handleNameInput(id, input) {
    const asset = findAssetById(id);
    if (!asset) {
      return;
    }
    const trimmed = input.value.trim().slice(0, MAX_NAME_LENGTH);
    if (!trimmed) {
      input.classList.add('is-invalid');
      return;
    }
    input.classList.remove('is-invalid');
    asset.name = trimmed;
    persistState();
    updateCalculatedView();
  }

  /**
   * 名稱失焦時：若為空白則還原原名稱
   * @param {string} id
   * @param {HTMLInputElement} input
   */
  function handleNameBlur(id, input) {
    const asset = findAssetById(id);
    if (!asset) {
      return;
    }
    const trimmed = input.value.trim().slice(0, MAX_NAME_LENGTH);
    if (!trimmed) {
      input.value = asset.name;
      input.classList.remove('is-invalid');
      showStatusMessage('標的名稱不可為空白，已還原為「' + asset.name + '」。', 'error');
      return;
    }
    input.value = trimmed;
    input.classList.remove('is-invalid');
  }

  /**
   * 處理目前市值即時輸入
   * @param {string} id
   * @param {HTMLInputElement} input
   */
  function handleValueInput(id, input) {
    const asset = findAssetById(id);
    if (!asset) {
      return;
    }
    const raw = input.value.trim();
    if (raw === '') {
      input.classList.remove('is-invalid');
      asset.value = 0;
      persistState();
      updateCalculatedView();
      return;
    }
    const parsed = calc.sanitizeNonNegativeNumber(raw);
    if (!parsed.isValid) {
      input.classList.add('is-invalid');
      asset.value = parsed.value;
      updateCalculatedView();
      return;
    }
    input.classList.remove('is-invalid');
    asset.value = parsed.value;
    persistState();
    updateCalculatedView();
  }

  /**
   * 市值失焦時同步乾淨數值
   * @param {string} id
   * @param {HTMLInputElement} input
   */
  function handleValueBlur(id, input) {
    const asset = findAssetById(id);
    if (!asset) {
      return;
    }
    input.value = String(asset.value);
    input.classList.remove('is-invalid');
    persistState();
  }

  /**
   * 處理目標權重即時輸入
   * @param {string} id
   * @param {HTMLInputElement} input
   */
  function handleWeightInput(id, input) {
    const asset = findAssetById(id);
    if (!asset) {
      return;
    }
    const raw = input.value.trim();
    if (raw === '') {
      input.classList.remove('is-invalid');
      asset.targetWeight = 0;
      persistState();
      updateCalculatedView();
      return;
    }
    const parsed = calc.sanitizeNonNegativeNumber(raw);
    if (!parsed.isValid || parsed.value > 100) {
      input.classList.add('is-invalid');
      asset.targetWeight = parsed.value;
      updateCalculatedView();
      return;
    }
    input.classList.remove('is-invalid');
    asset.targetWeight = parsed.value;
    persistState();
    updateCalculatedView();
  }

  /**
   * 目標權重失焦時同步乾淨數值（若超過 100 則夾限為 100）
   * @param {string} id
   * @param {HTMLInputElement} input
   */
  function handleWeightBlur(id, input) {
    const asset = findAssetById(id);
    if (!asset) {
      return;
    }
    if (asset.targetWeight > 100) {
      asset.targetWeight = 100;
      showStatusMessage('單一標的目標權重不可超過 100%，已自動調整為 100%。', 'error');
    }
    input.value = String(asset.targetWeight);
    input.classList.remove('is-invalid');
    persistState();
    updateCalculatedView();
  }

  /**
   * 處理刪除資產
   * @param {string} id
   */
  function handleDeleteAsset(id) {
    const index = appState.assets.findIndex(function (item) {
      return item.id === id;
    });
    if (index === -1) {
      return;
    }
    const removedName = appState.assets[index].name;
    appState.assets.splice(index, 1);
    persistState();
    rebuildTableRows();
    updateCalculatedView();
    showStatusMessage('已刪除標的「' + removedName + '」。', 'info');
  }

  /**
   * 處理新增資產表單送出
   * @param {SubmitEvent} event
   */
  function handleAddAssetSubmit(event) {
    event.preventDefault();
    clearAddFormError();

    const name = dom.newAssetName.value.trim().slice(0, MAX_NAME_LENGTH);
    const valueRaw = dom.newAssetValue.value.trim();
    const weightRaw = dom.newAssetWeight.value.trim();

    if (!name) {
      dom.newAssetName.classList.add('is-invalid');
      showAddFormError('請輸入標的名稱。');
      dom.newAssetName.focus();
      return;
    }

    const parsedValue = calc.sanitizeNonNegativeNumber(valueRaw);
    if (!parsedValue.isValid) {
      dom.newAssetValue.classList.add('is-invalid');
      showAddFormError('目前市值必須為 0 以上的有效數字。');
      dom.newAssetValue.focus();
      return;
    }

    const parsedWeight = calc.sanitizeNonNegativeNumber(weightRaw);
    if (!parsedWeight.isValid || parsedWeight.value > 100) {
      dom.newAssetWeight.classList.add('is-invalid');
      showAddFormError('目標權重必須為 0 到 100 之間的有效數字。');
      dom.newAssetWeight.focus();
      return;
    }

    const newAsset = {
      id: store.generateAssetId(),
      name: name,
      value: parsedValue.value,
      targetWeight: parsedWeight.value
    };

    appState.assets.push(newAsset);
    persistState();
    rebuildTableRows();
    updateCalculatedView();

    dom.addAssetForm.reset();
    dom.newAssetName.focus();
    showStatusMessage('已新增標的「' + newAsset.name + '」。', 'success');
  }

  /**
   * 重建資產明細表 <tbody>（僅於初次載入、新增、刪除時呼叫，避免輸入失焦）
   */
  function rebuildTableRows() {
    rowRefs.clear();
    const fragment = document.createDocumentFragment();

    for (let i = 0; i < appState.assets.length; i += 1) {
      const asset = appState.assets[i];
      const ref = createAssetRow(asset);
      rowRefs.set(asset.id, ref);
      fragment.appendChild(ref.tr);
    }

    dom.assetsTbody.replaceChildren(fragment);

    const isEmpty = appState.assets.length === 0;
    dom.tableWrap.hidden = isEmpty;
    dom.assetsEmpty.hidden = !isEmpty;
  }

  /**
   * 更新總覽精簡建議表
   * @param {object} result
   */
  function updateSuggestionTable(result) {
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < result.items.length; i += 1) {
      const item = result.items[i];
      const tr = document.createElement('tr');

      const nameCell = document.createElement('td');
      nameCell.textContent = item.name || '未命名標的';
      tr.appendChild(nameCell);

      const gapCell = document.createElement('td');
      gapCell.className = getGapCellInfo(item.weightGap).className;
      gapCell.textContent = getGapCellInfo(item.weightGap).text;
      tr.appendChild(gapCell);

      const diffCell = document.createElement('td');
      diffCell.className = getDiffBadgeInfo(item.diff).className;
      diffCell.textContent = getDiffBadgeInfo(item.diff).text;
      tr.appendChild(diffCell);

      fragment.appendChild(tr);
    }
    dom.suggestionTbody.replaceChildren(fragment);
  }

  /**
   * 更新摘要卡片、警示橫幅、表尾合計與各列計算結果（不重建輸入元件）
   */
  function updateCalculatedView() {
    const standardResult = calc.calculateStandardRebalance(appState.assets);
    const cashflowResult = calc.calculateCashflowRebalance(appState.assets, appState.newCash);
    const result = appState.mode === 'cashflow'
      ? cashflowResult
      : standardResult;

    if (chart && dom.chartContainer) {
      chart.render(dom.chartContainer, result.items);
    }
    updateSuggestionTable(result);

    // 1. 逐列更新衍生數值
    for (let i = 0; i < result.items.length; i += 1) {
      const calcItem = result.items[i];
      const ref = rowRefs.get(calcItem.id);
      if (ref) {
        updateRowDerivedCells(ref, calcItem);
      }
    }

    // 2. 摘要卡片
    dom.summaryTotal.textContent = formatCurrency(result.totalValue);
    if (appState.mode === 'cashflow') {
      dom.summaryTotalNote.textContent =
        '現有 NT$ ' + intFormatter.format(roundInt(result.existingTotalValue)) +
        ' + 新資金 NT$ ' + intFormatter.format(roundInt(result.newCash));
    } else {
      dom.summaryTotalNote.textContent = '共 ' + appState.assets.length + ' 項資產';
    }

    dom.summaryTargetSum.textContent = formatPercent(result.targetWeightSum);
    if (result.isTargetWeightBalanced) {
      dom.summaryTargetSum.className = 'summary-value is-ok';
      dom.summaryTargetNote.textContent = '已達 100.0% 標準';
    } else {
      dom.summaryTargetSum.className = 'summary-value is-warn';
      dom.summaryTargetNote.textContent =
        '差額 ' + formatSignedPercent(result.targetWeightDiff) + '（請調整至 100.0%）';
    }

    if (appState.mode === 'cashflow') {
      dom.summaryMode.textContent = '投入新資金再平衡';
      dom.summaryModeNote.textContent = '以現有資產加新資金計算目標市值';
      dom.headerModePill.textContent = '目前模式：投入新資金再平衡';
    } else {
      dom.summaryMode.textContent = '標準再平衡';
      dom.summaryModeNote.textContent = '以現有總資產調整買賣差額';
      dom.headerModePill.textContent = '目前模式：標準再平衡';
    }

    const adjustHeadline = Math.max(roundInt(result.totalBuy), roundInt(result.totalSell));
    dom.summaryAdjustValue.textContent = formatCurrency(adjustHeadline);
    dom.summaryAdjustNote.textContent =
      '增加 +NT$ ' + intFormatter.format(roundInt(result.totalBuy)) +
      ' / 減少 -NT$ ' + intFormatter.format(roundInt(result.totalSell));

    // 3. 目標權重總和 ≠ 100% 警示橫幅
    if (result.isTargetWeightBalanced) {
      dom.weightWarning.hidden = true;
    } else {
      let detail =
        '目前總和為 ' + formatPercent(result.targetWeightSum) +
        '（差額 ' + formatSignedPercent(result.targetWeightDiff) +
        '），下方試算數字僅供參考，請調整至 100.0%。';
      if (result.hasWeightOver100) {
        detail += '（部分單一標的權重超過 100%）';
      }
      dom.weightWarningDetail.textContent = detail;
      dom.weightWarning.hidden = false;
    }

    // 4. 表尾合計列
    dom.footTotalValue.textContent = formatCurrency(result.totalValue);
    dom.footActualSum.textContent = formatPercent(result.actualWeightSum);
    dom.footTargetSum.textContent = formatPercent(result.targetWeightSum);
    dom.footTargetSum.className = result.isTargetWeightBalanced
      ? 'col-num mono text-buy'
      : 'col-num mono text-sell';

    const footGapInfo = getGapCellInfo(result.weightGapSum);
    dom.footGapSum.textContent = footGapInfo.text;
    dom.footGapSum.className = footGapInfo.className;

    dom.footTargetValueSum.textContent = formatCurrency(result.targetValueSum);
    dom.footDiffSum.textContent = formatSignedCurrency(result.diffSum);

    // 5. 模式提示與標準／新資金建議差異
    const standardBuy = '增加 +NT$ ' + intFormatter.format(roundInt(standardResult.totalBuy));
    const standardSell = '減少 -NT$ ' + intFormatter.format(roundInt(standardResult.totalSell));
    const cashflowBuy = '增加 +NT$ ' + intFormatter.format(roundInt(cashflowResult.totalBuy));
    const cashflowSell = '減少 -NT$ ' + intFormatter.format(roundInt(cashflowResult.totalSell));

    if (appState.mode === 'cashflow') {
      dom.modeHint.textContent =
        '投入新資金再平衡：以現有資產加新增資金為新總額計算目標市值。' +
        '標準建議：' + standardBuy + ' / ' + standardSell + '；' +
        '新資金建議：' + cashflowBuy + ' / ' + cashflowSell + '。';
      dom.colDiffHeader.textContent = '新資金建議 (NT$)';
    } else {
      dom.modeHint.textContent =
        '標準再平衡：依據現有總資產與目標權重計算買賣差額。' +
        '標準建議：' + standardBuy + ' / ' + standardSell + '；' +
        '投入新增資金 NT$ ' + intFormatter.format(roundInt(appState.newCash)) +
        ' 的建議：' + cashflowBuy + ' / ' + cashflowSell + '。';
      dom.colDiffHeader.textContent = '標準建議 (NT$)';
    }
  }

  /**
   * 快取頁面 DOM 元素
   */
  function cacheDom() {
    dom = {
      weightWarning: document.getElementById('weight-warning'),
      weightWarningDetail: document.getElementById('weight-warning-detail'),
      statusMessage: document.getElementById('status-message'),
      statusMessageText: document.getElementById('status-message-text'),
      statusMessageClose: document.getElementById('status-message-close'),
      headerModePill: document.getElementById('header-mode-pill'),

      summaryTotal: document.getElementById('summary-total'),
      summaryTotalNote: document.getElementById('summary-total-note'),
      summaryTargetSum: document.getElementById('summary-target-sum'),
      summaryTargetNote: document.getElementById('summary-target-note'),
      summaryMode: document.getElementById('summary-mode'),
      summaryModeNote: document.getElementById('summary-mode-note'),
      summaryAdjustValue: document.getElementById('summary-adjust-value'),
      summaryAdjustNote: document.getElementById('summary-adjust-note'),

      tabButtons: Array.from(document.querySelectorAll('.tab-btn')),
      tabPanels: Array.from(document.querySelectorAll('.tab-panel')),
      chartContainer: document.getElementById('chart-container'),
      suggestionTbody: document.getElementById('suggestion-tbody'),
      templateGrid: document.getElementById('template-grid'),

      modeStandard: document.getElementById('mode-standard'),
      modeCashflow: document.getElementById('mode-cashflow'),
      newCashGroup: document.getElementById('new-cash-group'),
      newCashInput: document.getElementById('new-cash-input'),
      modeHint: document.getElementById('mode-hint'),
      resetDefaultBtn: document.getElementById('btn-reset-default'),
      normalizeWeightsBtn: document.getElementById('btn-normalize-weights'),
      exportCsvBtn: document.getElementById('btn-export-csv'),
      exportJsonBtn: document.getElementById('btn-export-json'),
      importJsonBtn: document.getElementById('btn-import-json'),
      importFileInput: document.getElementById('import-file-input'),

      tableWrap: document.querySelector('.assets-panel .table-wrap'),
      assetsTbody: document.getElementById('assets-tbody'),
      assetsEmpty: document.getElementById('assets-empty'),

      footTotalValue: document.getElementById('foot-total-value'),
      footActualSum: document.getElementById('foot-actual-sum'),
      footTargetSum: document.getElementById('foot-target-sum'),
      footGapSum: document.getElementById('foot-gap-sum'),
      footTargetValueSum: document.getElementById('foot-target-value-sum'),
      footDiffSum: document.getElementById('foot-diff-sum'),
      colDiffHeader: document.getElementById('col-diff-header'),

      addAssetForm: document.getElementById('add-asset-form'),
      newAssetName: document.getElementById('new-asset-name'),
      newAssetValue: document.getElementById('new-asset-value'),
      newAssetWeight: document.getElementById('new-asset-weight'),
      addFormError: document.getElementById('add-form-error')
    };
  }

  /**
   * 綁定全域靜態元件事件
   */
  function bindEvents() {
    for (let i = 0; i < dom.tabButtons.length; i += 1) {
      dom.tabButtons[i].addEventListener('click', function () {
        handleTabChange(dom.tabButtons[i].dataset.tab);
      });
    }
    if (dom.modeStandard) {
      dom.modeStandard.addEventListener('click', function () {
        handleModeChange('standard');
      });
    }
    if (dom.modeCashflow) {
      dom.modeCashflow.addEventListener('click', function () {
        handleModeChange('cashflow');
      });
    }
    if (dom.newCashInput) {
      dom.newCashInput.addEventListener('input', function () {
        handleNewCashInput(dom.newCashInput);
      });
      dom.newCashInput.addEventListener('blur', function () {
        handleNewCashBlur(dom.newCashInput);
      });
    }
    if (dom.resetDefaultBtn) {
      dom.resetDefaultBtn.addEventListener('click', handleResetDefault);
    }
    if (dom.normalizeWeightsBtn) {
      dom.normalizeWeightsBtn.addEventListener('click', handleNormalizeWeights);
    }
    if (dom.exportCsvBtn) {
      dom.exportCsvBtn.addEventListener('click', handleExportCsv);
    }
    if (dom.exportJsonBtn) {
      dom.exportJsonBtn.addEventListener('click', handleExportJson);
    }
    if (dom.importJsonBtn) {
      dom.importJsonBtn.addEventListener('click', function () {
        dom.importFileInput.click();
      });
    }
    if (dom.importFileInput) {
      dom.importFileInput.addEventListener('change', handleImportJson);
    }
    if (dom.addAssetForm) {
      dom.addAssetForm.addEventListener('submit', handleAddAssetSubmit);
    }
    if (dom.statusMessageClose) {
      dom.statusMessageClose.addEventListener('click', hideStatusMessage);
    }
  }

  /**
   * 初始化應用程式
   */
  function init() {
    cacheDom();
    if (!dom.assetsTbody || !dom.addAssetForm) {
      return;
    }

    const loaded = store.loadState();
    appState.version = loaded.state.version;
    appState.mode = loaded.state.mode;
    appState.newCash = loaded.state.newCash;
    appState.assets = loaded.state.assets;

    // 初次載入預設資料時先寫入 localStorage，確保儲存結構立即可見
    if (loaded.source === 'default') {
      persistState();
    }
    if (loaded.error) {
      showStatusMessage(loaded.error, 'error');
    }

    bindEvents();
    renderTemplateCards();
    syncModeControls();
    rebuildTableRows();
    updateCalculatedView();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  root.RebalanceApp = {
    getState: function () {
      return {
        version: appState.version,
        mode: appState.mode,
        newCash: appState.newCash,
        assets: appState.assets.map(function (item) {
          return {
            id: item.id,
            name: item.name,
            value: item.value,
            targetWeight: item.targetWeight
          };
        })
      };
    }
  };
}(typeof globalThis !== 'undefined' ? globalThis : this));
