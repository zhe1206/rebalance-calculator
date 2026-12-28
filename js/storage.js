/**
 * 投資組合資產配置與再平衡試算器 - localStorage 儲存模組
 *
 * 設計原則：
 * - Key 使用專案前綴 `rebalance_`
 * - 純 JavaScript，支援瀏覽器（含 file:// 與 GitHub Pages）與 Node.js
 * - 防護損毀 JSON、型別錯誤、無權限存取 localStorage（如隱私模式）或空間已滿
 * - 僅保存假資料與前端設定，不儲存任何個資或私密金鑰
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./calc.js'));
  } else {
    root.RebalanceStorage = factory(root.RebalanceCalc);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (calc) {
  'use strict';

  const STORAGE_KEY = 'rebalance_portfolio_v1';
  const SCHEMA_VERSION = 1;
  const MAX_NAME_LENGTH = 40;
  const VALID_MODES = ['standard', 'cashflow'];

  const DEFAULT_ASSETS = Object.freeze([
    Object.freeze({ id: 'a_0050', name: '0050', value: 450000, targetWeight: 40 }),
    Object.freeze({ id: 'a_vti', name: 'VTI', value: 300000, targetWeight: 30 }),
    Object.freeze({ id: 'a_bnd', name: 'BND', value: 150000, targetWeight: 20 }),
    Object.freeze({ id: 'a_cash', name: '現金', value: 100000, targetWeight: 10 })
  ]);

  /**
   * 產生唯一資產識別碼
   * @returns {string}
   */
  function generateAssetId() {
    const timePart = Date.now().toString(36);
    const randPart = Math.random().toString(36).slice(2, 7);
    return 'a_' + timePart + '_' + randPart;
  }

  /**
   * 取得預設 4 筆假資料的全新複本（避免外部修改污染常數）
   * @returns {Array<{ id: string, name: string, value: number, targetWeight: number }>}
   */
  function getDefaultAssets() {
    return DEFAULT_ASSETS.map(function (item) {
      return {
        id: item.id,
        name: item.name,
        value: item.value,
        targetWeight: item.targetWeight
      };
    });
  }

  /**
   * 取得預設完整狀態
   * @returns {{ version: number, mode: string, newCash: number, assets: Array<{ id: string, name: string, value: number, targetWeight: number }> }}
   */
  function getDefaultState() {
    return {
      version: SCHEMA_VERSION,
      mode: 'standard',
      newCash: 0,
      assets: getDefaultAssets()
    };
  }

  /**
   * 安全清理非負數值（優先共用 RebalanceCalc）
   * @param {unknown} raw
   * @returns {{ value: number, isValid: boolean }}
   */
  function sanitizeNumber(raw) {
    if (calc && typeof calc.sanitizeNonNegativeNumber === 'function') {
      const parsed = calc.sanitizeNonNegativeNumber(raw);
      return { value: parsed.value, isValid: parsed.isValid };
    }
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(num) || num < 0) {
      return { value: 0, isValid: false };
    }
    return { value: num === 0 ? 0 : num, isValid: true };
  }

  /**
   * 正規化單筆資產欄位
   * @param {unknown} raw
   * @param {Set<string>} usedIds
   * @returns {{ id: string, name: string, value: number, targetWeight: number } | null}
   */
  function normalizeAsset(raw, usedIds) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }

    const nameRaw = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!nameRaw) {
      return null;
    }
    const name = nameRaw.slice(0, MAX_NAME_LENGTH);

    const parsedValue = sanitizeNumber(raw.value);
    const parsedWeight = sanitizeNumber(raw.targetWeight);
    if (!parsedValue.isValid || !parsedWeight.isValid) {
      return null;
    }

    let id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
    if (!id || usedIds.has(id)) {
      id = generateAssetId();
      while (usedIds.has(id)) {
        id = generateAssetId();
      }
    }
    usedIds.add(id);

    return {
      id: id,
      name: name,
      value: parsedValue.value,
      targetWeight: parsedWeight.value
    };
  }

  /**
   * 驗證並正規化從 localStorage 讀取的狀態
   * 注意：合法的空資產陣列 [] 會保留（代表使用者手動刪光所有資產），不會被預設資料覆蓋
   * @param {unknown} raw
   * @returns {{ version: number, mode: string, newCash: number, assets: Array } | null}
   */
  function normalizeState(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }

    if (!Array.isArray(raw.assets)) {
      return null;
    }

    const usedIds = new Set();
    const normalizedAssets = [];
    for (let i = 0; i < raw.assets.length; i += 1) {
      const normalized = normalizeAsset(raw.assets[i], usedIds);
      if (!normalized) {
        return null;
      }
      normalizedAssets.push(normalized);
    }

    const mode = VALID_MODES.indexOf(raw.mode) !== -1 ? raw.mode : 'standard';
    const parsedCash = sanitizeNumber(raw.newCash);

    return {
      version: SCHEMA_VERSION,
      mode: mode,
      newCash: parsedCash.isValid ? parsedCash.value : 0,
      assets: normalizedAssets
    };
  }

  /**
   * 取得可用的 localStorage 物件
   * @returns {Storage | null}
   */
  function getStorage() {
    try {
      if (typeof root !== 'undefined' && root.localStorage) {
        return root.localStorage;
      }
    } catch (_err) {
      return null;
    }
    return null;
  }

  /**
   * 從 localStorage 載入狀態；若無資料或格式損毀，回傳預設 4 筆假資料
   * @returns {{ state: object, source: 'storage' | 'default', error: string | null }}
   */
  function loadState() {
    const storage = getStorage();
    if (!storage) {
      return {
        state: getDefaultState(),
        source: 'default',
        error: '瀏覽器無法存取本機儲存（localStorage），已載入預設假資料。'
      };
    }

    let rawText;
    try {
      rawText = storage.getItem(STORAGE_KEY);
    } catch (_err) {
      return {
        state: getDefaultState(),
        source: 'default',
        error: '讀取本機儲存失敗，已載入預設假資料。'
      };
    }

    if (rawText === null || rawText.trim() === '') {
      return {
        state: getDefaultState(),
        source: 'default',
        error: null
      };
    }

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (_err) {
      return {
        state: getDefaultState(),
        source: 'default',
        error: '本機儲存資料格式損毀，已改載入預設假資料。'
      };
    }

    const normalized = normalizeState(parsed);
    if (!normalized) {
      return {
        state: getDefaultState(),
        source: 'default',
        error: '本機儲存資料內容無效，已改載入預設假資料。'
      };
    }

    return {
      state: normalized,
      source: 'storage',
      error: null
    };
  }

  /**
   * 將狀態寫入 localStorage
   * @param {object} state
   * @returns {{ ok: boolean, error: string | null }}
   */
  function saveState(state) {
    const storage = getStorage();
    if (!storage) {
      return {
        ok: false,
        error: '瀏覽器無法存取本機儲存（localStorage），變更僅保留於目前頁面。'
      };
    }

    const payload = {
      version: SCHEMA_VERSION,
      mode: VALID_MODES.indexOf(state.mode) !== -1 ? state.mode : 'standard',
      newCash: sanitizeNumber(state.newCash).value,
      assets: Array.isArray(state.assets)
        ? state.assets.map(function (item) {
          return {
            id: String(item.id),
            name: String(item.name).trim().slice(0, MAX_NAME_LENGTH),
            value: sanitizeNumber(item.value).value,
            targetWeight: sanitizeNumber(item.targetWeight).value
          };
        })
        : []
    };

    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(payload));
      return { ok: true, error: null };
    } catch (_err) {
      return {
        ok: false,
        error: '寫入本機儲存失敗（可能空間已滿或權限受限），變更僅保留於目前頁面。'
      };
    }
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    SCHEMA_VERSION: SCHEMA_VERSION,
    MAX_NAME_LENGTH: MAX_NAME_LENGTH,
    generateAssetId: generateAssetId,
    getDefaultAssets: getDefaultAssets,
    getDefaultState: getDefaultState,
    normalizeState: normalizeState,
    loadState: loadState,
    saveState: saveState
  };
}));
