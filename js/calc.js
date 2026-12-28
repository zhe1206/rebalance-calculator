/**
 * 投資組合資產配置與再平衡試算器 - 純計算模組
 *
 * 設計原則：
 * - 無 DOM 依賴、無副作用，支援瀏覽器（含 file:// 與 GitHub Pages）與 Node.js
 * - 處理除零（總資產為 0）、空清單、負數、NaN/Infinity、浮點誤差與權重總和防呆
 * - 權重單位統一使用百分比數值（例如 40 代表 40%）
 * - 權重差距定義為「目標權重 − 實際權重」
 * - 標準再平衡差異：Diff_i = Total × (W_target_i / 100) − 目前市值_i
 *   正值代表低配需買進（增加），負值代表超配需賣出（減少）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RebalanceCalc = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const WEIGHT_SUM_TARGET = 100;
  const WEIGHT_TOLERANCE = 1e-4; // 避開浮點誤差誤報，但保留 99.9% / 99.99% 等真實差距
  const ZERO_EPSILON = 1e-9;     // 消除 -0 與極小浮點殘值
  const ACTION_EPSILON = 1e-6;   // 判定增加／減少／持平的容許誤差

  /**
   * 消除 -0 與極小浮點殘值
   * @param {number} value
   * @param {number} [epsilon=ZERO_EPSILON]
   * @returns {number}
   */
  function normalizeZero(value, epsilon = ZERO_EPSILON) {
    if (!Number.isFinite(value)) {
      return 0;
    }
    return Math.abs(value) < epsilon ? 0 : value;
  }

  /**
   * 清理並驗證非負有限數值
   * - 接受數字或數值字串（允許前後空白與千分位逗號）
   * - NaN、Infinity、空字串、布林、物件、null、undefined 視為無效並回傳 0
   * - 負數視為無效並夾限為 0
   * @param {unknown} raw
   * @returns {{ value: number, isValid: boolean, reason: 'invalid' | 'negative' | null }}
   */
  function sanitizeNonNegativeNumber(raw) {
    if (raw === null || raw === undefined || typeof raw === 'boolean' || typeof raw === 'object') {
      return { value: 0, isValid: false, reason: 'invalid' };
    }

    let num;
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed === '') {
        return { value: 0, isValid: false, reason: 'invalid' };
      }
      num = Number(trimmed.replace(/,/g, ''));
    } else if (typeof raw === 'number') {
      num = raw;
    } else {
      return { value: 0, isValid: false, reason: 'invalid' };
    }

    if (!Number.isFinite(num)) {
      return { value: 0, isValid: false, reason: 'invalid' };
    }

    if (num < 0) {
      return { value: 0, isValid: false, reason: 'negative' };
    }

    return { value: normalizeZero(num), isValid: true, reason: null };
  }

  /**
   * 計算總資產市值 Total = Σ(目前市值_i)
   * @param {Array<{ value?: unknown }>} assets
   * @returns {number}
   */
  function calculateTotalValue(assets) {
    if (!Array.isArray(assets) || assets.length === 0) {
      return 0;
    }
    let sum = 0;
    for (let i = 0; i < assets.length; i += 1) {
      const item = assets[i] && typeof assets[i] === 'object' ? assets[i] : {};
      sum += sanitizeNonNegativeNumber(item.value).value;
    }
    return normalizeZero(sum);
  }

  /**
   * 計算單一標的實際權重（百分比 0~100）
   * 若 totalValue <= 0 或非有限數值，回傳 0（除零防護）
   * @param {unknown} value
   * @param {unknown} totalValue
   * @returns {number}
   */
  function calculateActualWeight(value, totalValue) {
    const safeTotal = sanitizeNonNegativeNumber(totalValue).value;
    if (safeTotal <= 0) {
      return 0;
    }
    const safeValue = sanitizeNonNegativeNumber(value).value;
    return normalizeZero((safeValue / safeTotal) * 100);
  }

  /**
   * 檢查目標權重總和與單項有效性
   * @param {Array<{ targetWeight?: unknown }>} assets
   * @returns {{
   *   sum: number,
   *   diff: number,
   *   isBalanced: boolean,
   *   hasOver100: boolean,
   *   hasInvalid: boolean
   * }}
   */
  function calculateTargetWeightStatus(assets) {
    if (!Array.isArray(assets) || assets.length === 0) {
      return {
        sum: 0,
        diff: -WEIGHT_SUM_TARGET,
        isBalanced: false,
        hasOver100: false,
        hasInvalid: false
      };
    }

    let sum = 0;
    let hasOver100 = false;
    let hasInvalid = false;

    for (let i = 0; i < assets.length; i += 1) {
      const item = assets[i] && typeof assets[i] === 'object' ? assets[i] : {};
      const parsedWeight = sanitizeNonNegativeNumber(item.targetWeight);
      if (!parsedWeight.isValid) {
        hasInvalid = true;
      }
      if (parsedWeight.value > WEIGHT_SUM_TARGET) {
        hasOver100 = true;
      }
      sum += parsedWeight.value;
    }

    const normalizedSum = normalizeZero(sum);
    const diff = normalizeZero(normalizedSum - WEIGHT_SUM_TARGET);

    return {
      sum: normalizedSum,
      diff: diff,
      isBalanced: Math.abs(diff) <= WEIGHT_TOLERANCE,
      hasOver100: hasOver100,
      hasInvalid: hasInvalid
    };
  }

  /**
   * 標準再平衡試算
   * @param {Array<{ id?: string, name?: string, value?: unknown, targetWeight?: unknown }>} assets
   * @returns {{
   *   totalValue: number,
   *   targetWeightSum: number,
   *   targetWeightDiff: number,
   *   isTargetWeightBalanced: boolean,
   *   actualWeightSum: number,
   *   weightGapSum: number,
   *   targetValueSum: number,
   *   diffSum: number,
   *   totalBuy: number,
   *   totalSell: number,
   *   hasInvalidInput: boolean,
   *   hasWeightOver100: boolean,
   *   items: Array<{
   *     id: string | null,
   *     name: string,
   *     value: number,
   *     actualWeight: number,
   *     targetWeight: number,
   *     weightGap: number,
   *     targetValue: number,
   *     diff: number,
   *     action: 'buy' | 'sell' | 'hold',
   *     isValueValid: boolean,
   *     isWeightValid: boolean,
   *     isWeightOver100: boolean
   *   }>
   * }}
   */
  function calculateStandardRebalance(assets) {
    const safeList = Array.isArray(assets) ? assets : [];

    // 第一輪：清理輸入並加總總市值與目標權重
    const normalized = [];
    let totalValue = 0;
    let targetWeightSum = 0;
    let hasInvalidInput = false;
    let hasWeightOver100 = false;

    for (let i = 0; i < safeList.length; i += 1) {
      const rawItem = safeList[i] && typeof safeList[i] === 'object' ? safeList[i] : {};
      const parsedValue = sanitizeNonNegativeNumber(rawItem.value);
      const parsedWeight = sanitizeNonNegativeNumber(rawItem.targetWeight);
      const isWeightOver100 = parsedWeight.value > WEIGHT_SUM_TARGET;

      if (!parsedValue.isValid || !parsedWeight.isValid) {
        hasInvalidInput = true;
      }
      if (isWeightOver100) {
        hasWeightOver100 = true;
      }

      totalValue += parsedValue.value;
      targetWeightSum += parsedWeight.value;

      normalized.push({
        id: rawItem.id !== undefined && rawItem.id !== null ? String(rawItem.id) : null,
        name: typeof rawItem.name === 'string' ? rawItem.name.trim() : '',
        value: parsedValue.value,
        targetWeight: parsedWeight.value,
        isValueValid: parsedValue.isValid,
        isWeightValid: parsedWeight.isValid,
        isWeightOver100: isWeightOver100
      });
    }

    totalValue = normalizeZero(totalValue);
    targetWeightSum = normalizeZero(targetWeightSum);
    const targetWeightDiff = normalizeZero(targetWeightSum - WEIGHT_SUM_TARGET);
    const isTargetWeightBalanced = Math.abs(targetWeightDiff) <= WEIGHT_TOLERANCE;

    // 第二輪：計算實際權重、權重差距（目標 − 實際）、目標市值與建議調整金額
    let actualWeightSum = 0;
    let weightGapSum = 0;
    let targetValueSum = 0;
    let diffSum = 0;
    let totalBuy = 0;
    let totalSell = 0;

    const items = [];
    for (let i = 0; i < normalized.length; i += 1) {
      const entry = normalized[i];
      const actualWeight = calculateActualWeight(entry.value, totalValue);
      const weightGap = normalizeZero(entry.targetWeight - actualWeight);
      const targetValue = normalizeZero(totalValue * (entry.targetWeight / 100));
      const diff = normalizeZero(targetValue - entry.value);

      let action = 'hold';
      if (diff > ACTION_EPSILON) {
        action = 'buy';
        totalBuy += diff;
      } else if (diff < -ACTION_EPSILON) {
        action = 'sell';
        totalSell += Math.abs(diff);
      }

      actualWeightSum += actualWeight;
      weightGapSum += weightGap;
      targetValueSum += targetValue;
      diffSum += diff;

      items.push({
        id: entry.id,
        name: entry.name,
        value: entry.value,
        actualWeight: actualWeight,
        targetWeight: entry.targetWeight,
        weightGap: weightGap,
        targetValue: targetValue,
        diff: diff,
        action: action,
        isValueValid: entry.isValueValid,
        isWeightValid: entry.isWeightValid,
        isWeightOver100: entry.isWeightOver100
      });
    }

    return {
      totalValue: totalValue,
      targetWeightSum: targetWeightSum,
      targetWeightDiff: targetWeightDiff,
      isTargetWeightBalanced: isTargetWeightBalanced,
      actualWeightSum: totalValue === 0 ? 0 : normalizeZero(actualWeightSum),
      weightGapSum: normalizeZero(weightGapSum),
      targetValueSum: normalizeZero(targetValueSum),
      diffSum: normalizeZero(diffSum),
      totalBuy: normalizeZero(totalBuy),
      totalSell: normalizeZero(totalSell),
      hasInvalidInput: hasInvalidInput,
      hasWeightOver100: hasWeightOver100,
      items: items
    };
  }

  /**
   * 投入新資金再平衡試算
   * - 新總資產 = 現有資產市值合計 + 新資金
   * - 實際權重仍以現有資產市值合計為分母
   * - 目標市值與買賣建議以新總資產為基準
   * @param {Array<{ id?: string, name?: string, value?: unknown, targetWeight?: unknown }>} assets
   * @param {unknown} newCash
   * @returns {object}
   */
  function calculateCashflowRebalance(assets, newCash) {
    const standard = calculateStandardRebalance(assets);
    const parsedCash = sanitizeNonNegativeNumber(newCash);
    const safeNewCash = parsedCash.isValid ? parsedCash.value : 0;
    const cashflowTotalValue = normalizeZero(standard.totalValue + safeNewCash);

    let targetValueSum = 0;
    let diffSum = 0;
    let totalBuy = 0;
    let totalSell = 0;
    const items = [];

    for (let i = 0; i < standard.items.length; i += 1) {
      const item = standard.items[i];
      const targetValue = normalizeZero(cashflowTotalValue * (item.targetWeight / 100));
      const diff = normalizeZero(targetValue - item.value);
      let action = 'hold';

      if (diff > ACTION_EPSILON) {
        action = 'buy';
        totalBuy += diff;
      } else if (diff < -ACTION_EPSILON) {
        action = 'sell';
        totalSell += Math.abs(diff);
      }

      targetValueSum += targetValue;
      diffSum += diff;
      items.push({
        id: item.id,
        name: item.name,
        value: item.value,
        actualWeight: item.actualWeight,
        targetWeight: item.targetWeight,
        weightGap: item.weightGap,
        targetValue: targetValue,
        diff: diff,
        action: action,
        isValueValid: item.isValueValid,
        isWeightValid: item.isWeightValid,
        isWeightOver100: item.isWeightOver100
      });
    }

    return {
      totalValue: cashflowTotalValue,
      existingTotalValue: standard.totalValue,
      newCash: safeNewCash,
      targetWeightSum: standard.targetWeightSum,
      targetWeightDiff: standard.targetWeightDiff,
      isTargetWeightBalanced: standard.isTargetWeightBalanced,
      actualWeightSum: standard.actualWeightSum,
      weightGapSum: standard.weightGapSum,
      targetValueSum: normalizeZero(targetValueSum),
      diffSum: normalizeZero(diffSum),
      totalBuy: normalizeZero(totalBuy),
      totalSell: normalizeZero(totalSell),
      hasInvalidInput: standard.hasInvalidInput,
      hasWeightOver100: standard.hasWeightOver100,
      items: items
    };
  }

  /**
   * 將目標權重依總和比例正規化至 100%
   * @param {Array<{ id?: string, name?: string, targetWeight?: unknown }>} assets
   * @returns {{ ok: boolean, reason: 'empty' | 'invalid' | 'zero' | null, sum: number, items: Array }}
   */
  function normalizeTargetWeights(assets) {
    const safeList = Array.isArray(assets) ? assets : [];
    if (safeList.length === 0) {
      return { ok: false, reason: 'empty', sum: 0, items: [] };
    }

    let sum = 0;
    const parsedItems = [];
    for (let i = 0; i < safeList.length; i += 1) {
      const rawItem = safeList[i] && typeof safeList[i] === 'object' ? safeList[i] : {};
      const parsed = sanitizeNonNegativeNumber(rawItem.targetWeight);
      if (!parsed.isValid) {
        return { ok: false, reason: 'invalid', sum: 0, items: [] };
      }
      sum += parsed.value;
      parsedItems.push({
        id: rawItem.id !== undefined && rawItem.id !== null ? String(rawItem.id) : null,
        name: typeof rawItem.name === 'string' ? rawItem.name.trim() : '',
        targetWeight: parsed.value
      });
    }

    sum = normalizeZero(sum);
    if (sum <= 0) {
      return { ok: false, reason: 'zero', sum: sum, items: [] };
    }

    let normalizedSum = 0;
    const items = [];
    for (let i = 0; i < parsedItems.length; i += 1) {
      const item = parsedItems[i];
      const normalized = normalizeZero((item.targetWeight / sum) * WEIGHT_SUM_TARGET);
      const rounded = Math.round(normalized * 1000000) / 1000000;
      normalizedSum += rounded;
      items.push({
        id: item.id,
        name: item.name,
        targetWeight: rounded
      });
    }

    const correction = normalizeZero(WEIGHT_SUM_TARGET - normalizedSum);
    if (items.length > 0) {
      items[items.length - 1].targetWeight = normalizeZero(
        items[items.length - 1].targetWeight + correction
      );
    }

    return {
      ok: true,
      reason: null,
      sum: WEIGHT_SUM_TARGET,
      items: items
    };
  }

  return {
    WEIGHT_SUM_TARGET: WEIGHT_SUM_TARGET,
    WEIGHT_TOLERANCE: WEIGHT_TOLERANCE,
    ACTION_EPSILON: ACTION_EPSILON,
    normalizeZero: normalizeZero,
    sanitizeNonNegativeNumber: sanitizeNonNegativeNumber,
    calculateTotalValue: calculateTotalValue,
    calculateActualWeight: calculateActualWeight,
    calculateTargetWeightStatus: calculateTargetWeightStatus,
    calculateStandardRebalance: calculateStandardRebalance,
    calculateCashflowRebalance: calculateCashflowRebalance,
    normalizeTargetWeights: normalizeTargetWeights
  };
}));
