// pages/board/board.js
// 围棋助手 - 对弈模式 + 自由摆棋 + KataGo AI 分析

const BOARD_SIZE = 19;   // 标准棋盘
const LOCAL_SIZES = [10, 9, 8]; // 死活题模式可选棋盘尺寸
const LETTERS = 'ABCDEFGHJKLMNOPQRST'; // GTP 坐标无 I
const STAR_POINTS = [3, 9, 15]; // 19 路星位（0 起始）
const LABELS = ['A', 'B', 'C', 'D', 'E'];

function xyToMove(x, y, size) {
  return LETTERS[x] + (size - y);
}

function moveToXy(move, size) {
  const x = LETTERS.indexOf(move[0].toUpperCase());
  const y = size - parseInt(move.slice(1), 10);
  return { x, y };
}

function opposite(color) {
  return color === 'B' ? 'W' : 'B';
}

Page({
  data: {
    canvasSize: 355,
    mode: 'play',       // play=对弈模式 free=自由摆棋
    playerColor: 'B',   // 对弈模式：玩家执子颜色
    tool: 'A',          // 自由摆棋工具：A=依次 B=摆黑 W=摆白 E=擦除
    nextColorText: '黑', // 自由摆棋：下一手颜色（自动）
    turnHint: '',       // 对弈模式：回合提示
    loading: false,
    result: null,
    errorMsg: '',
    warming: false,   // 云端预热中
    warmOk: false,    // 预热完成提示
    warmFail: false,  // 预热失败
    labels: LABELS,
    strength: 'AI',     // AI 水平：AI=最强；其余为人类段位
    strengthIndex: 0,   // strengthOptions 中当前选中下标
    localMode: false,   // 死活题模式：仅分析棋子周围局部区域（自由摆棋）
    localSize: 8,       // 死活题棋盘尺寸（10/9/8 路可选）
    localSizes: LOCAL_SIZES,
    playing: false,     // 试下状态：从摆好的局面开始对弈
    firstColor: 'B',    // 试下先手颜色
    showNumbers: false, // 显示手数（仅对局中下的棋，摆好的子不显示）
    showOwnership: false, // 显示势力范围图
    moveCount: 0,       // 已下手数
    gameOver: false,    // 对局结束（数子/认输）
    gameResult: '',     // 对局结果文本
    scoreCard: null,    // 数子结果卡片 {blackLine, whiteLine, resultLine}
    strengthOptions: [
      { value: 'AI', label: '最强棋力' },
      { value: '9d', label: '9段' },
      { value: '7d', label: '7段' },
      { value: '5d', label: '5段' },
      { value: '3d', label: '3段' },
      { value: '1d', label: '1段' },
      { value: '1k', label: '1级' },
      { value: '5k', label: '5级' },
      { value: '10k', label: '10级' },
      { value: '15k', label: '15级' },
      { value: '20k', label: '20级' },
    ],
  },

  onLoad() {
    const info = wx.getWindowInfo();
    const size = Math.min(info.windowWidth - 24, 500);
    this.setData({ canvasSize: size });
    this.stones = {};     // "x,y" -> 'B' | 'W'
    this.history = [];    // {x, y, color, prev, captured}
    this.markers = [];    // AI 候选点标注 [{x, y, label, index}]
    this.turnColor = 'B'; // 当前轮到谁（黑先）
    this.size = BOARD_SIZE; // 当前棋盘尺寸（死活题模式为 localSize）
    this.ownership = null; // 势力范围数据
    this.koPoint = null;  // 打劫禁着点（"x,y" 或 null）
    this.lastMove = null; // 最后一手（红点标记）
    this._pendingRetry = null; // 等待预热完成后的待重试动作
    this._updateHint();
    this._syncWarm();
  },

  onShow() {
    // 云端实例空闲会缩容到 0，超过 10 分钟重新预热
    const gd = getApp().globalData;
    if (Date.now() - gd.warmTime > 10 * 60 * 1000) {
      getApp().warmup();
    }
    this._syncWarm();
  },

  // 订阅 App 级预热状态（预热在 app.js onLaunch 中发起，与页面加载并行）
  _syncWarm() {
    const gd = getApp().globalData;
    const update = () => {
      this.setData({
        warming: gd.warmStatus === 'warming',
        warmOk: gd.warmStatus === 'ok' && Date.now() - gd.warmTime < 3000,
        warmFail: gd.warmStatus === 'fail',
      });
    };
    update();
    if (gd.warmStatus === 'warming') {
      gd._warmCbs.push(update);
    }
  },

  retryWarm() {
    this.setData({ warmFail: false });
    getApp().warmup();
    this._syncWarm();
  },

  onReady() {
    wx.createSelectorQuery()
      .select('#board')
      .fields({ node: true, size: true })
      .exec((res) => {
        const canvas = res[0].node;
        const dpr = wx.getWindowInfo().pixelRatio;
        canvas.width = res[0].width * dpr;
        canvas.height = res[0].height * dpr;
        this.ctx = canvas.getContext('2d');
        this.ctx.scale(dpr, dpr);
        this.draw();
      });
  },

  // ============ 棋盘绘制 ============
  draw() {
    const ctx = this.ctx;
    if (!ctx) return;
    const S = this.data.canvasSize;
    const size = this.size;
    const margin = S / (size + 1);
    const cell = (S - 2 * margin) / (size - 1);
    this.margin = margin;
    this.cell = cell;

    ctx.fillStyle = '#e3b96b';
    ctx.fillRect(0, 0, S, S);

    ctx.strokeStyle = '#5a4318';
    ctx.lineWidth = 1;
    for (let i = 0; i < size; i++) {
      const p = margin + i * cell;
      ctx.beginPath(); ctx.moveTo(margin, p); ctx.lineTo(S - margin, p); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p, margin); ctx.lineTo(p, S - margin); ctx.stroke();
    }

    // 星位（仅 19 路）
    if (size === BOARD_SIZE) {
      ctx.fillStyle = '#5a4318';
      for (const sx of STAR_POINTS) {
        for (const sy of STAR_POINTS) {
          ctx.beginPath();
          ctx.arc(margin + sx * cell, margin + sy * cell, cell * 0.12, 0, 2 * Math.PI);
          ctx.fill();
        }
      }
    }

    // 坐标标注（左侧数字、底部字母，小棋盘同样适用）
    ctx.fillStyle = '#5a4318';
    ctx.font = `${Math.max(9, Math.round(cell * 0.34))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < size; i++) {
      const p = margin + i * cell;
      ctx.fillText(String(size - i), margin * 0.42, p);
      ctx.fillText(LETTERS[i], p, S - margin * 0.4);
    }

    // 势力范围图（黑=深色块，白=浅色块，中立不画）
    if (this.data.showOwnership && this.ownership) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const v = this.ownership[y * size + x];
          if (v == null) continue;
          const a = Math.abs(v);
          if (a < 0.2) continue; // 中立
          if (this.stones[`${x},${y}`]) continue; // 有子的点不画
          ctx.fillStyle = v > 0
            ? `rgba(0,0,0,${(0.3 * a).toFixed(3)})`
            : `rgba(255,255,255,${(0.5 * a).toFixed(3)})`;
          ctx.fillRect(
            margin + x * cell - cell * 0.45,
            margin + y * cell - cell * 0.45,
            cell * 0.9,
            cell * 0.9
          );
        }
      }
    }

    const r = cell * 0.46;
    for (const key in this.stones) {
      const [x, y] = key.split(',').map(Number);
      const cx = margin + x * cell;
      const cy = margin + y * cell;
      const color = this.stones[key];
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, 2 * Math.PI);
      ctx.fillStyle = color === 'B' ? '#1a1a1a' : '#fafafa';
      ctx.fill();
      ctx.strokeStyle = color === 'B' ? '#000' : '#999';
      ctx.stroke();
    }

    // AI 候选点标注（仅自由摆棋模式显示）
    if (this.data.mode === 'free') {
      this.markers.forEach((m) => {
        const cx = margin + m.x * cell;
        const cy = margin + m.y * cell;
        const hasStone = !!this.stones[`${m.x},${m.y}`];
        if (!hasStone) {
          ctx.beginPath();
          ctx.arc(cx, cy, r * 0.8, 0, 2 * Math.PI);
          ctx.fillStyle = m.index === 0 ? 'rgba(224,123,57,0.95)' : 'rgba(224,123,57,0.55)';
          ctx.fill();
        }
        ctx.fillStyle = hasStone ? '#e07b39' : '#fff';
        ctx.font = `bold ${Math.round(r)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(m.label, cx, cy);
      });
    }

    // 对弈模式：红点标记最后一手（显示手数时关闭，避免与数字重叠）
    if (this.data.mode === 'play' && this.lastMove && !this.data.showNumbers) {
      const { x, y } = this.lastMove;
      if (this.stones[`${x},${y}`]) {
        ctx.beginPath();
        ctx.arc(margin + x * cell, margin + y * cell, r * 0.28, 0, 2 * Math.PI);
        ctx.fillStyle = '#e0332b';
        ctx.fill();
      }
    }

    // 手数标注：对弈模式全部着手；试下状态只标快照之后下的棋（摆好的子不显示）
    if (this.data.showNumbers) {
      const base = this.data.mode === 'play'
        ? 0
        : (this.data.playing && this._snapshot ? this._snapshot.historyLen : -1);
      if (base >= 0) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        this.history.forEach((h, i) => {
          if (!h.color || i < base) return;
          const key = `${h.x},${h.y}`;
          if (!this.stones[key]) return; // 已被提掉
          const cx = margin + h.x * cell;
          const cy = margin + h.y * cell;
          const num = String(i - base + 1);
          ctx.font = `${Math.round(r * (num.length > 1 ? 0.72 : 0.85))}px sans-serif`;
          ctx.fillStyle = this.stones[key] === 'B' ? '#fff' : '#000';
          ctx.fillText(num, cx, cy);
        });
      }
    }
  },

  // ============ 提子逻辑 ============
  _collectGroup(x, y) {
    const color = this.stones[`${x},${y}`];
    const stack = [[x, y]];
    const seen = new Set([`${x},${y}`]);
    const stones = [];
    let liberties = 0;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (stack.length) {
      const [cx, cy] = stack.pop();
      stones.push(`${cx},${cy}`);
      for (const [dx, dy] of dirs) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || nx >= this.size || ny < 0 || ny >= this.size) continue;
        const k = `${nx},${ny}`;
        const s = this.stones[k];
        if (!s) liberties++;
        else if (s === color && !seen.has(k)) {
          seen.add(k);
          stack.push([nx, ny]);
        }
      }
    }
    return { stones, liberties };
  },

  _applyCaptures(x, y, color) {
    const opp = opposite(color);
    const captured = [];
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const checked = new Set();
    for (const [dx, dy] of dirs) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || nx >= this.size || ny < 0 || ny >= this.size) continue;
      const k = `${nx},${ny}`;
      if (this.stones[k] !== opp || checked.has(k)) continue;
      const group = this._collectGroup(nx, ny);
      group.stones.forEach((s) => checked.add(s));
      if (group.liberties === 0) {
        for (const gk of group.stones) {
          captured.push({ key: gk, color: this.stones[gk] });
          delete this.stones[gk];
        }
      }
    }
    return captured;
  },

  // ============ 对弈模式状态 ============
  _aiColor() {
    return opposite(this.data.playerColor);
  },

  _isAiTurn() {
    return this.data.mode === 'play' && this.turnColor === this._aiColor();
  },

  _updateHint() {
    if (this.data.mode !== 'play') return;
    const c = this.data.playerColor === 'B' ? '黑' : '白';
    this.setData({
      turnHint: this.data.loading ? '云棋手思考中…' : `轮到你了（执${c}）`,
    });
  },

  // 落子（含提子、换手、劫规则、禁入点检测、历史）
  // 返回 true 成功；false 已有子；'ko' 打劫禁着点；'suicide' 禁入点（自杀手）
  _place(x, y, color) {
    const key = `${x},${y}`;
    if (this.stones[key]) return false;
    // 打劫规则（对弈模式 + 死活题模式 + 试下状态强制；普通自由摆棋允许任意摆题）
    const enforceKo = this.data.mode === 'play' || this.data.localMode || this.data.playing;
    if (enforceKo && this.koPoint === key) return 'ko';
    // 禁入点检测（所有模式强制：落子后自身无气且未提子即非法）
    const koBefore = this.koPoint;
    this.stones[key] = color;
    const captured = this._applyCaptures(x, y, color);
    if (captured.length === 0) {
      const self = this._collectGroup(x, y);
      if (self.liberties === 0) {
        delete this.stones[key]; // 回滚
        return 'suicide';
      }
    }
    // 计算新劫点：只提一子，且落子自身是单子棋块且只剩一口气 → 被提点为劫点
    this.koPoint = null;
    if (captured.length === 1) {
      const g = this._collectGroup(x, y);
      if (g.stones.length === 1 && g.liberties === 1) {
        this.koPoint = captured[0].key;
      }
    }
    this.turnColor = opposite(color);
    this.history.push({ x, y, color, prev: null, captured, koBefore });
    return true;
  },

  // ============ 摆棋交互 ============
  onBoardTouch(e) {
    if (this.data.loading) return;
    const t = e.touches[0];
    const x = Math.round((t.x - this.margin) / this.cell);
    const y = Math.round((t.y - this.margin) / this.cell);
    if (x < 0 || x >= this.size || y < 0 || y >= this.size) return;

    if (this.data.mode === 'play') {
      // 对弈模式：只能下自己的颜色，下完云棋手自动应招
      if (this._isAiTurn() || this.data.gameOver) return;
      const r = this._place(x, y, this.data.playerColor);
      if (r === 'ko') {
        wx.showToast({ title: '打劫禁着点，请先他处找劫', icon: 'none' });
        return;
      }
      if (r === 'suicide') {
        wx.showToast({ title: '禁入点：此手无气', icon: 'none' });
        return;
      }
      if (r !== true) return;
      this._afterBoardChange();
      this._aiMove();
      return;
    }

    // 自由摆棋模式
    const key = `${x},${y}`;
    const prev = this.stones[key] || null;
    const tool = this.data.tool;

    if (tool === 'E') {
      if (!prev) return;
      delete this.stones[key];
      this.turnColor = prev; // 擦除视为撤回：轮到被擦棋子的颜色
      const koBefore = this.koPoint;
      this.koPoint = null;
      this.history.push({ x, y, color: null, prev, koBefore });
    } else {
      if (prev) return; // 已有子的位置不能再落子
      // 试下状态：强制轮流落子；摆题状态：按工具颜色
      const color = this.data.playing ? this.turnColor : (tool === 'A' ? this.turnColor : tool);
      const r = this._place(x, y, color);
      if (r === 'ko') {
        wx.showToast({ title: '打劫禁着点，请先他处找劫', icon: 'none' });
        return;
      }
      if (r === 'suicide') {
        wx.showToast({ title: '禁入点：此手无气', icon: 'none' });
        return;
      }
      if (r !== true) return;
      if (this.data.playing) {
        this._playMoves.push({ color, move: xyToMove(x, y, this.size) });
      }
    }
    this._afterBoardChange();
  },

  setTool(e) {
    this.setData({ tool: e.currentTarget.dataset.tool });
  },

  onStrengthChange(e) {
    const i = Number(e.detail.value);
    this.setData({
      strengthIndex: i,
      strength: this.data.strengthOptions[i].value,
    });
  },

  toggleLocal() {
    this._setLocal(!this.data.localMode);
    this._newGame();
  },

  onLocalSizeChange(e) {
    const i = Number(e.detail.value);
    const localSize = this.data.localSizes[i];
    if (localSize === this.data.localSize) return;
    this.setData({ localSize });
    if (this.data.localMode) {
      this.size = localSize;
      this._newGame(); // 尺寸变化清空棋盘
    }
  },

  toggleNumbers() {
    this.setData({ showNumbers: !this.data.showNumbers });
    this.draw();
  },

  toggleOwnership() {
    this.setData({ showOwnership: !this.data.showOwnership });
    this.draw();
  },

  // 统一开关死活题模式：切换棋盘尺寸 + 默认/还原强度
  _setLocal(on) {
    if (on === this.data.localMode) return;
    this.size = on ? this.data.localSize : BOARD_SIZE;
    const upd = { localMode: on };
    if (on) {
      // 死活题模式默认 9 段（人类高手风格，解题像人；最强棋力可能脱先）
      this._prevStrengthIndex = this.data.strengthIndex;
      upd.strengthIndex = this.data.strengthOptions.findIndex((o) => o.value === '9d');
      upd.strength = '9d';
    } else if (this._prevStrengthIndex != null) {
      upd.strengthIndex = this._prevStrengthIndex;
      upd.strength = this.data.strengthOptions[this._prevStrengthIndex].value;
    }
    this.setData(upd);
  },

  // ============ 试下（从摆好的局面开始对弈）============
  setFirstColor(e) {
    this.setData({ firstColor: e.currentTarget.dataset.c });
  },

  startPlay() {
    // 快照当前局面，进入试下状态（双方手动，轮流落子）
    this._snapshot = { stones: { ...this.stones }, historyLen: this.history.length };
    this._playMoves = []; // 试下后的有序着手（传给 AI 感知打劫/禁着）
    this.turnColor = this.data.firstColor;
    this.setData({ playing: true });
    this._afterBoardChange();
  },

  restorePosition() {
    // 恢复到摆好的局面重新下
    if (!this._snapshot) return;
    this.stones = { ...this._snapshot.stones };
    this.history = this.history.slice(0, this._snapshot.historyLen);
    this._playMoves = [];
    this.koPoint = null;
    this.turnColor = this.data.firstColor;
    this._afterBoardChange();
  },

  setMode(e) {
    const m = e.currentTarget.dataset.m;
    if (m === this.data.mode) return;
    if (m === 'play') this._setLocal(false); // 离开死活题：恢复 19 路棋盘和强度
    this.setData({ mode: m });
    this._newGame();
  },

  setPlayerColor(e) {
    const c = e.currentTarget.dataset.p;
    if (c === this.data.playerColor || this.data.loading) return;
    this.setData({ playerColor: c });
    this._newGame();
  },

  _newGame() {
    this.stones = {};
    this.history = [];
    this.markers = [];
    this.turnColor = 'B';
    this.koPoint = null;
    this._snapshot = null;
    this._playMoves = [];
    this.ownership = null;
    this.setData({ playing: false, gameOver: false, gameResult: '', scoreCard: null, moveCount: 0 });
    this._afterBoardChange();
    if (this._isAiTurn()) this._aiMove(); // 玩家执白：云棋手（黑）先行
  },

  _undoOne() {
    const last = this.history.pop();
    if (!last) return false;
    if (last.pass) { // 停着记录：无棋子变动
      this.koPoint = last.koBefore != null ? last.koBefore : null;
      if (last.color) this.turnColor = last.color;
      return true;
    }
    const key = `${last.x},${last.y}`;
    if (last.prev) this.stones[key] = last.prev;
    else delete this.stones[key];
    if (last.captured) {
      for (const c of last.captured) this.stones[c.key] = c.color;
    }
    this.koPoint = last.koBefore != null ? last.koBefore : null; // 恢复劫点
    if (last.color) {
      this.turnColor = last.color;
    } else if (last.prev) {
      this.turnColor = opposite(last.prev);
    }
    return true;
  },

  undo() {
    if (this.data.loading) return;
    if (this.data.mode === 'play') {
      // 对弈模式：撤销一整轮（电脑+玩家各一手），回到玩家回合
      while (this.history.length && this.turnColor !== this.data.playerColor) {
        this._undoOne();
      }
      this._undoOne(); // 再撤掉玩家自己那一手
      while (this.history.length && this.turnColor !== this.data.playerColor) {
        this._undoOne();
      }
      this._afterBoardChange();
      if (this._isAiTurn()) this._aiMove();
    } else {
      // 试下状态：不能撤销到快照之前
      if (this.data.playing && this._snapshot &&
          this.history.length <= this._snapshot.historyLen) return;
      const last = this.history[this.history.length - 1];
      this._undoOne();
      // 同步试下着法序列
      if (this.data.playing && last && last.color && this._playMoves.length) {
        this._playMoves.pop();
      }
      this._afterBoardChange();
    }
  },

  clear() {
    this._newGame();
  },

  // ============ 停着与终局数子 ============
  // 玩家停着：让过一手，轮到云棋手
  passMove() {
    if (this.data.loading || this.data.gameOver) return;
    if (this.data.mode !== 'play' || this._isAiTurn()) return;
    const color = this.data.playerColor;
    this.history.push({ pass: true, color, koBefore: this.koPoint });
    this.koPoint = null;
    this.turnColor = opposite(color);
    this._afterBoardChange();
    if (this._checkDoublePass()) return;
    this._aiMove();
  },

  // 双方连续停着 → 终局。scoreRes 为刚收到的分析响应（含数子数据则直接用）
  _checkDoublePass(scoreRes) {
    const h = this.history;
    if (h.length < 2 || !h[h.length - 1].pass || !h[h.length - 2].pass) return false;
    if (scoreRes && scoreRes.areaScore) {
      this._endgameScore(scoreRes);
    } else {
      this.setData({ turnHint: '双方停着，终局数子' });
      this.countScore();
    }
    return true;
  },

  // 中国规则数子卡片：黑/白 子数+空点，贴目归白
  _areaScoreCard(s) {
    const komi = 7.5;
    const diff = s.blackArea - s.whiteArea - komi;
    return {
      blackLine: `黑 ${s.blackArea} 子　（棋 ${s.blackStones} + 空 ${s.blackTerritory}）`,
      whiteLine: `白 ${s.whiteArea} 子 + 贴目 ${komi}　（棋 ${s.whiteStones} + 空 ${s.whiteTerritory}）`,
      resultLine: (diff > 0 ? '黑胜' : '白胜') + ' ' + Math.abs(diff).toFixed(1) + ' 子',
    };
  },

  _endgameScore(res) {
    this.ownership = res.ownership || null;
    this.setData({
      loading: false,
      gameOver: true,
      showOwnership: true,
      scoreCard: this._areaScoreCard(res.areaScore),
      turnHint: '对局结束',
    });
    this.draw();
  },

  _afterBoardChange() {
    this.markers = [];
    this.ownership = null; // 棋盘变了，势力范围失效
    // 最后一手（跳过擦除/停着类记录）
    this.lastMove = null;
    for (let i = this.history.length - 1; i >= 0; i--) {
      if (this.history[i].color && this.history[i].x != null) {
        this.lastMove = { x: this.history[i].x, y: this.history[i].y };
        break;
      }
    }
    this.setData({
      result: null,
      errorMsg: '',
      nextColorText: this.turnColor === 'B' ? '黑' : '白',
      moveCount: this.history.length,
    });
    this._updateHint();
    this.draw();
  },

  // ============ 对弈模式：电脑自动落子 ============
  _aiMove() {
    if (!this._isAiTurn() || this.data.loading) return;
    this.setData({ loading: true, errorMsg: '', result: null, turnHint: '云棋手思考中…' });

    const payload = this._buildPayload();
    this._request(payload)
      .then((res) => {
        // 认输判定：100 手后云棋手落后超过 50 目直接认输
        const aiColor = this._aiColor();
        const aiLead = aiColor === 'B' ? res.scoreLead : -res.scoreLead;
        if (this.history.length >= 100 && aiLead != null && aiLead < -50) {
          this.ownership = res.ownership || null;
          this.setData({
            loading: false,
            gameOver: true,
            gameResult: '云棋手认输，你赢了！🎉',
            turnHint: '对局结束',
          });
          this.draw();
          return;
        }

        // 云棋手停着（引擎判断最佳着手是 pass）
        if (res.aiPass) {
          const aiColor = this._aiColor();
          this.history.push({ pass: true, color: aiColor, koBefore: this.koPoint });
          this.koPoint = null;
          this.turnColor = opposite(aiColor);
          this.ownership = res.ownership || null;
          this.setData({ loading: false, moveCount: this.history.length });
          this._afterBoardChange();
          if (this._checkDoublePass(res)) return; // 双方停着 → 用本次响应直接数子
          this.setData({ result: null });
          this._updateHint();
          this.setData({ turnHint: '云棋手停着，轮到你了' });
          return;
        }

        const humanMoves = res.humanMoves || [];
        const candidates = humanMoves.length ? humanMoves : (res.moves || []);
        if (!candidates.length) throw { errMsg: '无候选着法' };

        // 云棋手落子：依次尝试候选（首选为后端按概率抽样的 chosenMove），
        // 跳过打劫禁着点等非法点
        const tryMoves = [];
        if (res.chosenMove) tryMoves.push(res.chosenMove);
        for (const m of candidates) tryMoves.push(m.move);
        let best = null;
        let px = -1, py = -1;
        for (const mv of tryMoves) {
          if (!mv || mv === 'pass') continue;
          const p = moveToXy(mv, this.size);
          if (this._place(p.x, p.y, this._aiColor()) === true) {
            best = mv; px = p.x; py = p.y;
            break;
          }
        }
        if (!best) throw { errMsg: '无合法着法' };
        this.lastMove = { x: px, y: py }; // 红点标记

        // 对弈模式只显示当前局面，不显示候选参考
        const result = this._buildResult(res, [], false, '');
        this.ownership = res.ownership || null; // 势力范围
        this.setData({ result, loading: false, moveCount: this.history.length });
        this._updateHint();
        this.draw();
      })
      .catch((err) => {
        console.error(err);
        // 模型还在启动中：提示并挂起，预热完成后自动落子
        if (this._waitWarmThenRetry(err, 'ai')) return;
        const raw = (err && (err.errMsg || err.message || '')) + '';
        const tip = raw.includes('102002') || raw.includes('超时') || raw.includes('timeout')
          ? '云端繁忙，点「重试」'
          : raw;
        this.setData({
          loading: false,
          errorMsg: '云棋手落子失败：' + tip,
          turnHint: '落子失败，点「重试」',
        });
        this.draw();
      });
  },

  // 识别“模型未就绪”类错误：不报错，改为提示并等待预热完成后自动重试
  // 返回 true 表示已接管该错误
  _waitWarmThenRetry(err, kind) {
    const raw = (err && (err.errMsg || err.message || '')) + '';
    const isTimeout = raw.includes('102002') || raw.includes('超时') || raw.includes('timeout');
    if (!isTimeout) return false;
    const gd = getApp().globalData;
    if (gd.warmStatus === 'ok') return false; // 模型已热仍超时 = 单纯繁忙，走原错误提示

    if (gd.warmStatus !== 'warming') getApp().warmup();
    this._pendingRetry = kind;
    this.setData({
      loading: true,
      errorMsg: '',
      turnHint: '云棋手准备中，就绪后自动落子…',
    });
    this._syncWarm(); // 同步顶部预热横幅
    gd._warmCbs.push(() => {
      this._syncWarm(); // 刷新横幅状态
      if (this._pendingRetry !== kind) return; // 已被其他回调消费
      this._pendingRetry = null;
      if (gd.warmStatus === 'ok') {
        this.setData({ loading: false });
        if (kind === 'ai') this._aiMove();
        else if (kind === 'score') this.countScore();
        else this.analyze();
      } else {
        this.setData({
          loading: false,
          errorMsg: '云棋手准备超时，点「重试」',
          turnHint: '点「重试」',
        });
      }
    });
    return true;
  },

  retryAi() {
    if (!this.data.loading) this._aiMove();
  },

  // 终局数子（150 手后可用）：按当前局势估算胜负并显示势力范围
  countScore() {
    if (this.data.loading || this.data.gameOver) return;
    this.setData({ loading: true, errorMsg: '' });
    const payload = this._buildPayload();
    delete payload.rank; // 数子用主模型
    payload.maxVisits = 300; // 数子只算一次，用最大深度保证准确
    this._request(payload)
      .then((res) => {
        if (res.areaScore) {
          this._endgameScore(res); // 精确数子（子 + 空点归属）
          return;
        }
        const lead = res.scoreLead || 0;
        const text = lead >= 0
          ? `黑胜 ${lead.toFixed(1)} 子`
          : `白胜 ${(-lead).toFixed(1)} 子`;
        this.ownership = res.ownership || null;
        this.setData({
          loading: false,
          gameOver: true,
          showOwnership: true,
          gameResult: `数子结果：${text}（按当前局势估算）`,
          turnHint: '对局结束',
        });
        this.draw();
      })
      .catch((err) => {
        if (this._waitWarmThenRetry(err, 'score')) return;
        const raw = (err && (err.errMsg || err.message || '')) + '';
        this.setData({ loading: false, errorMsg: '数子失败：' + raw });
      });
  },

  // ============ 自由摆棋：手动触发分析 ============
  analyze() {
    if (this.data.loading || this.data.mode !== 'free') return;
    this.setData({ loading: true, errorMsg: '', result: null });

    const payload = this._buildPayload();
    this._request(payload)
      .then((res) => {
        const humanMoves = res.humanMoves || [];
        const useHuman = humanMoves.length > 0;
        const candidates = useHuman ? humanMoves : (res.moves || []);
        this.markers = candidates.slice(0, 3).map((m, i) => {
          const p = moveToXy(m.move, this.size);
          return { x: p.x, y: p.y, label: LABELS[i], index: i };
        });
        this.ownership = res.ownership || null; // 势力范围（自由模式分析）
        const strengthLabel = this.data.strengthOptions.find(
          (o) => o.value === this.data.strength
        ).label;
        const result = this._buildResult(
          res,
          candidates,
          useHuman,
          useHuman ? `人类 ${strengthLabel} 最可能的下法` : '最强候选'
        );
        this.setData({ result, loading: false });
        this.draw();
      })
      .catch((err) => {
        console.error(err);
        // 模型还在启动中：提示并挂起，预热完成后自动重新分析
        if (this._waitWarmThenRetry(err, 'analyze')) return;
        const raw = (err && (err.errMsg || err.message || '')) + '';
        const tip = raw.includes('102002') || raw.includes('超时') || raw.includes('timeout')
          ? '云端繁忙，请再点一次'
          : raw;
        this.setData({ loading: false, errorMsg: '分析失败：' + tip });
      });
  },

  // ============ 公共：载荷 / 结果 / 请求 ============
  _buildPayload() {
    const stones = Object.keys(this.stones).map((key) => {
      const [x, y] = key.split(',').map(Number);
      return { color: this.stones[key], move: xyToMove(x, y, this.size) };
    });
    const payload = {
      stones,
      nextPlayer: this.turnColor,
      komi: 7.5,
      boardSize: this.size,
      // 对弈求快（30 访 + 多线程搜索，约 3~5 秒一手）；摆棋研究求深（500 被云端上限截到 300）
      maxVisits: this.data.mode === 'play' ? 30 : 500,
    };
    // 试下状态：快照局面作 initialStones，试下着法作 moves（AI 可感知打劫/禁着）
    if (this.data.playing && this._snapshot) {
      payload.stones = Object.keys(this._snapshot.stones).map((key) => {
        const [x, y] = key.split(',').map(Number);
        return { color: this._snapshot.stones[key], move: xyToMove(x, y, this.size) };
      });
      payload.moves = this._playMoves;
    }
    if (this.data.strength !== 'AI') {
      payload.rank = this.data.strength;
    }
    if (this.data.mode === 'free' && this.data.localMode) {
      payload.local = true; // 死活题模式：限制分析范围在棋子周围
    }
    return payload;
  },

  _buildResult(res, candidates, useHuman, modeText) {
    // 胜率转为当前行棋方视角（注意：对弈模式电脑落子后是玩家视角）
    const perspective = this.data.mode === 'play' ? this.data.playerColor : this.turnColor;
    const wrFor = (w) => (w == null ? null : perspective === 'B' ? w : 1 - w);
    const blackPct = res.winrate == null ? null : Math.round(res.winrate * 100);
    return {
      nextText: perspective === 'B' ? '黑方' : '白方',
      winrateText: this._pct(wrFor(res.winrate)),
      blackPct, // 黑方胜率占比（进度条用，原始值即黑方视角）
      whitePct: blackPct == null ? null : 100 - blackPct,
      scoreText: this._scoreText(res.scoreLead),
      modeText,
      aiBestText: useHuman && res.moves && res.moves.length
        ? `参考：最强一手是 ${res.moves[0].move}`
        : '',
      moves: candidates.map((m) => ({
        move: m.move,
        winrateText: useHuman
          ? '概率 ' + this._pct(m.prob)
          : this._pct(wrFor(m.winrate)),
        scoreText: useHuman
          ? ''
          : (m.scoreLead == null ? '-' : (m.scoreLead >= 0 ? '+' : '') + m.scoreLead.toFixed(1)),
      })),
    };
  },

  // 带自动重试的请求：云端共享 CPU 偶发慢请求 + 冷启动会撞上 callContainer 约 15s 上限（errCode 102002），
  // 重试时引擎已预热，通常几秒内返回
  _request(payload, retries = 2) {
    return this._requestOnce(payload).catch((err) => {
      const msg = (err && (err.errMsg || err.message || '')) + '';
      const isTimeout = msg.includes('102002') || msg.includes('timeout') || msg.includes('超时');
      if (retries > 0 && isTimeout) {
        return new Promise((resolve) => setTimeout(resolve, 1500)).then(() =>
          this._request(payload, retries - 1)
        );
      }
      throw err;
    });
  },

  _requestOnce(payload) {
    const gd = getApp().globalData;
    if (gd.useCloud) {
      return new Promise((resolve, reject) => {
        wx.cloud.callContainer({
          config: { env: gd.cloudEnv },
          path: '/analyze',
          method: 'POST',
          header: { 'X-WX-SERVICE': gd.cloudService, 'content-type': 'application/json' },
          data: payload,
          success: (res) => {
            if (res.statusCode === 200) resolve(res.data);
            else reject({ errMsg: `HTTP ${res.statusCode}: ${JSON.stringify(res.data)}` });
          },
          fail: reject,
        });
      });
    }
    return new Promise((resolve, reject) => {
      wx.request({
        url: gd.localApi + '/analyze',
        method: 'POST',
        data: payload,
        success: (res) => {
          if (res.statusCode === 200) resolve(res.data);
          else reject({ errMsg: `HTTP ${res.statusCode}: ${JSON.stringify(res.data)}` });
        },
        fail: reject,
      });
    });
  },

  _pct(w) {
    return w == null ? '-' : (w * 100).toFixed(1) + '%';
  },

  _scoreText(lead) {
    if (lead == null) return '';
    return lead >= 0
      ? `黑方领先 ${lead.toFixed(1)} 目`
      : `白方领先 ${(-lead).toFixed(1)} 目`;
  },
});
