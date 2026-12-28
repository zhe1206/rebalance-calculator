/**
 * 投資組合資產配置與再平衡試算器 - 原生 SVG 並排分組長條圖
 */
(function (root) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function createSvgElement(name, attributes) {
    const element = document.createElementNS(SVG_NS, name);
    if (attributes) {
      Object.keys(attributes).forEach(function (key) {
        element.setAttribute(key, String(attributes[key]));
      });
    }
    return element;
  }

  function appendText(parent, text, attributes) {
    const node = createSvgElement('text', attributes);
    node.textContent = text;
    parent.appendChild(node);
    return node;
  }

  function formatPct(value) {
    const rounded = Math.round(value * 10) / 10;
    return rounded.toFixed(1) + '%';
  }

  function getAutoMax(items) {
    let max = 0;
    for (let i = 0; i < items.length; i += 1) {
      max = Math.max(max, Number(items[i].actualWeight) || 0, Number(items[i].targetWeight) || 0);
    }
    if (max <= 0) {
      return 100;
    }
    if (max <= 10) {
      return 10;
    }
    if (max <= 25) {
      return 25;
    }
    if (max <= 50) {
      return 50;
    }
    if (max <= 100) {
      return 100;
    }
    return Math.ceil(max / 25) * 25;
  }

  function renderEmpty(container, message) {
    container.replaceChildren();
    container.classList.remove('has-svg');
    const empty = document.createElement('p');
    empty.className = 'chart-placeholder';
    empty.textContent = message;
    container.appendChild(empty);
  }

  function render(container, items) {
    if (!container) {
      return;
    }

    const safeItems = Array.isArray(items) ? items : [];
    if (safeItems.length === 0) {
      renderEmpty(container, '目前沒有資產資料，請新增標的或套用範本。');
      return;
    }

    let hasActualValue = false;
    for (let i = 0; i < safeItems.length; i += 1) {
      if ((Number(safeItems[i].actualWeight) || 0) > 0) {
        hasActualValue = true;
        break;
      }
    }
    if (!hasActualValue) {
      renderEmpty(container, '目前總資產為 0，實際權重無法繪製；目標權重仍可於編輯頁面調整。');
      return;
    }

    const width = Math.max(760, safeItems.length * 150);
    const height = 360;
    const margin = { top: 38, right: 20, bottom: 78, left: 58 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const yMax = getAutoMax(safeItems);
    const tickCount = 5;
    const groupWidth = plotWidth / safeItems.length;
    const barWidth = Math.min(34, groupWidth * 0.28);
    const barGap = 6;

    const svg = createSvgElement('svg', {
      viewBox: '0 0 ' + width + ' ' + height,
      role: 'img',
      'aria-label': '實際佔比與目標佔比並排分組長條圖'
    });

    const title = createSvgElement('title');
    title.textContent = '實際佔比與目標佔比並排分組長條圖';
    svg.appendChild(title);

    for (let i = 0; i <= tickCount; i += 1) {
      const tickValue = (yMax / tickCount) * i;
      const y = margin.top + plotHeight - (tickValue / yMax) * plotHeight;
      const grid = createSvgElement('line', {
        x1: margin.left,
        y1: y,
        x2: width - margin.right,
        y2: y,
        stroke: '#dde3ec',
        'stroke-width': i === 0 ? 1.5 : 1
      });
      svg.appendChild(grid);
      appendText(svg, formatPct(tickValue), {
        x: margin.left - 10,
        y: y + 4,
        'text-anchor': 'end',
        fill: '#64748b',
        'font-size': 12
      });
    }

    for (let i = 0; i < safeItems.length; i += 1) {
      const item = safeItems[i];
      const actual = Math.max(0, Number(item.actualWeight) || 0);
      const target = Math.max(0, Number(item.targetWeight) || 0);
      const groupX = margin.left + groupWidth * i;
      const centerX = groupX + groupWidth / 2;
      const actualX = centerX - barWidth - barGap / 2;
      const targetX = centerX + barGap / 2;
      const actualHeight = (actual / yMax) * plotHeight;
      const targetHeight = (target / yMax) * plotHeight;

      const actualBar = createSvgElement('rect', {
        x: actualX,
        y: margin.top + plotHeight - actualHeight,
        width: barWidth,
        height: actualHeight,
        rx: 3,
        fill: '#2563eb'
      });
      const targetBar = createSvgElement('rect', {
        x: targetX,
        y: margin.top + plotHeight - targetHeight,
        width: barWidth,
        height: targetHeight,
        rx: 3,
        fill: '#0f766e'
      });
      svg.appendChild(actualBar);
      svg.appendChild(targetBar);

      appendText(svg, formatPct(actual), {
        x: actualX + barWidth / 2,
        y: margin.top + plotHeight - actualHeight - 8,
        'text-anchor': 'middle',
        fill: '#1d4ed8',
        'font-size': 12,
        'font-weight': 700
      });
      appendText(svg, formatPct(target), {
        x: targetX + barWidth / 2,
        y: margin.top + plotHeight - targetHeight - 8,
        'text-anchor': 'middle',
        fill: '#0f766e',
        'font-size': 12,
        'font-weight': 700
      });

      const name = typeof item.name === 'string' && item.name.trim()
        ? item.name.trim()
        : '未命名';
      appendText(svg, name.length > 12 ? name.slice(0, 12) + '…' : name, {
        x: centerX,
        y: height - 38,
        'text-anchor': 'middle',
        fill: '#475569',
        'font-size': 12
      });
    }

    appendText(svg, '權重 (%)', {
      x: 16,
      y: margin.top + plotHeight / 2,
      transform: 'rotate(-90 16 ' + (margin.top + plotHeight / 2) + ')',
      'text-anchor': 'middle',
      fill: '#475569',
      'font-size': 12
    });

    container.replaceChildren(svg);
    container.classList.add('has-svg');
  }

  root.RebalanceChart = {
    render: render
  };
}(typeof globalThis !== 'undefined' ? globalThis : this));
