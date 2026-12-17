App({
  globalData: {
    // ===== 网络配置（二选一）=====
    // 开发期：useCloud=false + 本地后端地址（开发者工具需勾选「不校验合法域名」）
    useCloud: true,
    localApi: 'http://127.0.0.1:8080',

    // 发布期：微信云托管
    cloudEnv: 'prod-d5gqdhtf67e253d9d',      // 云托管环境 ID
    cloudService: 'goassistant',  // 云托管服务名

    // ===== 云端预热状态（页面订阅显示）=====
    warmStatus: 'idle', // idle | warming | ok | fail
    warmTime: 0,        // 预热成功时间戳
    _warmCbs: [],       // 状态变化回调
  },

  onLaunch() {
    if (this.globalData.useCloud && wx.cloud) {
      wx.cloud.init({ env: this.globalData.cloudEnv || undefined });
    }
    // 一进入小程序立即预热云端 AI 模型，页面加载与预热并行，尽量让用户零等待
    this.warmup();
  },

  // 预热云端：触发冷启动 + 引擎加载模型（最小计算量请求）
  warmup() {
    const gd = this.globalData;
    if (gd.warmStatus === 'warming') return;
    gd.warmStatus = 'warming';
    this._notifyWarm();

    const payload = { stones: [], nextPlayer: 'B', komi: 7.5, boardSize: 19, maxVisits: 1 };
    this._warmRequest(payload, 2)
      .then(() => {
        gd.warmStatus = 'ok';
        gd.warmTime = Date.now();
        this._notifyWarm();
      })
      .catch((e) => {
        console.warn('warmup failed', e);
        gd.warmStatus = 'fail';
        this._notifyWarm();
      });
  },

  _notifyWarm() {
    const cbs = this.globalData._warmCbs;
    this.globalData._warmCbs = [];
    cbs.forEach((cb) => {
      try { cb(); } catch (e) { /* ignore */ }
    });
  },

  // 预热请求（带重试：冷启动撞上 callContainer 约 15s 上限时，重试已热）
  _warmRequest(payload, retries) {
    return this._warmRequestOnce(payload).catch((err) => {
      if (retries > 0) {
        return new Promise((r) => setTimeout(r, 1500)).then(() =>
          this._warmRequest(payload, retries - 1)
        );
      }
      throw err;
    });
  },

  _warmRequestOnce(payload) {
    const gd = this.globalData;
    if (gd.useCloud) {
      return new Promise((resolve, reject) => {
        wx.cloud.callContainer({
          config: { env: gd.cloudEnv },
          path: '/analyze',
          method: 'POST',
          header: { 'X-WX-SERVICE': gd.cloudService, 'content-type': 'application/json' },
          data: payload,
          success: (res) => (res.statusCode === 200 ? resolve(res.data) : reject(res)),
          fail: reject,
        });
      });
    }
    return new Promise((resolve, reject) => {
      wx.request({
        url: gd.localApi + '/analyze',
        method: 'POST',
        data: payload,
        success: (res) => (res.statusCode === 200 ? resolve(res.data) : reject(res)),
        fail: reject,
      });
    });
  },
});
