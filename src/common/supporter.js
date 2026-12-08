// Account ownership stays in memory, separate from cosmetic preferences.
// Endpoint contract: https://dev.overwolf.com/ow-native/reference/subscriptions-api/
var DejaVuSupporter = (function () {
  var config = DejaVuSupporterConfig;
  var state = { status: 'setup', owned: false, userId: null };
  var listeners = [], revision = 0, started = false;
  var verifiedAt = 0;
  var GRACE_MS = 24 * 60 * 60 * 1000;
  var pending = null, retryAt = 0;
  var RETRY_KEY = 'dejavu-supporter-retry-at';
  function retryDeadline() {
    try { return Math.max(retryAt, Number(localStorage.getItem(RETRY_KEY)) || 0); }
    catch (error) { return retryAt; }
  }

  // Diagnostics for the unverified one-time-purchase ownership path. Never log the
  // session token. The overlay loads this file without file-logger.js, so its lines
  // reach only the console; History writes them to history.txt.
  function logDiag(line) {
    console.log('[supporter] ' + line);
    try { if (window.DejaVuFileLog) DejaVuFileLog.log('[supporter] ' + line); } catch (ignored) {}
  }
  function clip(text) {
    text = String(text);
    return text.length > 4000 ? text.slice(0, 4000) + '…(+' + (text.length - 4000) + ' chars)' : text;
  }

  function configured() {
    return !!config.storeId && config.packageIds.length > 0;
  }
  function notify() { listeners.forEach(function (fn) { fn(snapshot()); }); }
  function snapshot() {
    return { status: state.status, owned: state.owned, userId: state.userId,
      retryAfterSeconds: Math.max(0, Math.ceil((retryDeadline() - Date.now()) / 1000)),
      canPurchase: configured() && config.salesEnabled && !!state.userId &&
        !state.owned && state.status === 'ready' };
  }
  function call(method) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error('timeout')); }, 10000);
      try { method(function (result) { clearTimeout(timer); resolve(result); }); }
      catch (error) { clearTimeout(timer); reject(error); }
    });
  }
  function request(path, token) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 15000);
    return fetch('https://subscriptions-api.overwolf.com' + path, {
      headers: { Authorization: 'Bearer ' + token }, signal: controller.signal,
      cache: 'no-store'
    }).then(function (response) {
      return response.text().then(function (body) {
        logDiag('GET ' + path + ' -> HTTP ' + response.status + ' body=' + clip(body));
        return { response: response, body: body };
      });
    }).then(function (result) {
      var response = result.response;
      if (!response.ok) {
        var error = new Error('request failed: HTTP ' + response.status);
        error.unauthorized = response.status === 401 || response.status === 403;
        if (response.status === 429) {
          var retry = response.headers && response.headers.get('Retry-After');
          var delay = Number(retry) * 1000;
          if (retry && !Number.isFinite(delay)) delay = Date.parse(retry) - Date.now();
          retryAt = Date.now() + Math.max(5 * 60 * 1000, Number.isFinite(delay) ? delay : 0);
          try { localStorage.setItem(RETRY_KEY, String(retryAt)); } catch (ignored) {}
          error.rateLimited = true;
        }
        throw error;
      }
      return JSON.parse(result.body);
    }).finally(function () { clearTimeout(timer); });
  }
  function refresh() {
    if (pending) return pending;
    if (configured() && Date.now() < retryDeadline()) {
      logDiag('refresh skipped: rate-limited until ' + new Date(retryDeadline()).toISOString());
      state.status = 'rate-limited'; notify();
      return Promise.resolve(snapshot());
    }
    var task = refreshNow();
    pending = task;
    task.then(function () { if (pending === task) pending = null; },
      function () { if (pending === task) pending = null; });
    return task;
  }
  function refreshNow() {
    var run = ++revision;
    if (!configured()) {
      state = { status: 'setup', owned: false, userId: null };
      notify();
      return Promise.resolve(snapshot());
    }
    state.status = 'checking'; notify();
    logDiag('refresh #' + run + ' start: storeId=' + config.storeId + ' packageIds=' +
      JSON.stringify(config.packageIds) + ' extensionId=' + location.hostname +
      ' salesEnabled=' + config.salesEnabled);
    return call(function (done) { overwolf.profile.getCurrentUser(done); }).then(function (user) {
      if (run !== revision) { logDiag('refresh #' + run + ' superseded after getCurrentUser'); return; }
      logDiag('getCurrentUser: success=' + (user && user.success) + ' uuid=' + (user && user.uuid) +
        ' username=' + (user && user.username) + ' userId=' + (user && user.userId));
      if (!user || !user.success || !user.uuid) {
        verifiedAt = 0;
        state = { status: 'login', owned: false, userId: null };
        return;
      }
      if (state.userId !== user.uuid) { state.owned = false; verifiedAt = 0; }
      state.userId = user.uuid;
      return call(function (done) { overwolf.profile.generateUserSessionToken(done); }).then(function (auth) {
        if (run !== revision) return;
        logDiag('generateUserSessionToken: success=' + (auth && auth.success) +
          ' hasToken=' + !!(auth && auth.token) + (auth && auth.error ? ' error=' + auth.error : ''));
        if (!auth || !auth.success || !auth.token) throw new Error('authentication unavailable');
        var extensionId = location.hostname;
        return request('/subscriptions/' + encodeURIComponent(config.storeId) +
          '?extensionId=' + encodeURIComponent(extensionId), auth.token);
      }).then(function (rows) {
        if (run !== revision) return;
        if (!Array.isArray(rows)) throw new Error('unexpected ownership response: not an array');
        logDiag('ownership response: ' + rows.length + ' row(s)');
        if (rows.some(function (row) {
          return !row || typeof row.packageId === 'undefined' || typeof row.state !== 'string';
        })) throw new Error('unexpected ownership response: row missing packageId or string state');
        state.owned = rows.some(function (row, i) {
          var userOk = row.userId === user.uuid;
          var packageOk = config.packageIds.some(function (id) {
            return String(id) === String(row.packageId);
          });
          var stateOk = row.state === 'ACTIVE' || row.state === 'PENDING_CANCELLATION';
          logDiag('row ' + i + ': userId=' + row.userId + ' (match=' + userOk + ') packageId=' +
            row.packageId + ' (match=' + packageOk + ') state=' + row.state + ' (match=' + stateOk + ')');
          return userOk && packageOk && stateOk;
        });
        logDiag('ownership result: owned=' + state.owned);
        verifiedAt = Date.now();
        state.status = 'ready';
      });
    }).catch(function (error) {
      logDiag('refresh #' + run + ' failed: ' + (error && error.message) +
        (error && error.unauthorized ? ' (unauthorized)' : '') +
        (error && error.rateLimited ? ' (rate-limited)' : '') +
        (run !== revision ? ' (superseded)' : ''));
      if (run !== revision) return;
      // Grace is session-only and never survives an account change or explicit denial.
      if (error.unauthorized || Date.now() - verifiedAt > GRACE_MS) state.owned = false;
      state.status = error.rateLimited ? 'rate-limited' : 'error';
    }).then(function () {
      if (run === revision) notify();
      return snapshot();
    });
  }
  function start() {
    if (started) return;
    started = true;
    if (overwolf.profile && overwolf.profile.onLoginStateChanged) {
      overwolf.profile.onLoginStateChanged.addListener(function () {
        // Invalidate old requests and access before resolving the current account.
        ++revision; verifiedAt = 0; pending = null;
        state = { status: 'checking', owned: false, userId: null };
        notify(); refresh();
      });
    }
    window.addEventListener('focus', refresh);
    setInterval(refresh, 5 * 60 * 1000);
    refresh();
  }
  function checkout(packageId) {
    var selected = typeof packageId === 'undefined' ? config.packageIds[0] : packageId;
    if (!config.packageIds.some(function (id) { return String(id) === String(selected); })) {
      return Promise.resolve(false);
    }
    // Recheck immediately before purchase to prevent stale-user checkout.
    return refresh().then(function (current) {
      logDiag('checkout package=' + selected + ' canPurchase=' + current.canPurchase +
        ' status=' + current.status + ' owned=' + current.owned);
      if (!current.canPurchase) return false;
      var url = 'https://subscriptions-api.overwolf.com/checkout/' +
        encodeURIComponent(config.storeId) + '/' + encodeURIComponent(selected) +
        '?extensionId=' + encodeURIComponent(location.hostname) +
        '&userId=' + encodeURIComponent(current.userId);
      overwolf.utils.openUrlInDefaultBrowser(url);
      return true;
    });
  }
  return {
    start: start, refresh: refresh, checkout: checkout, snapshot: snapshot,
    hasAccess: function () { return state.owned && Date.now() - verifiedAt <= GRACE_MS; },
    watch: function (fn) { listeners.push(fn); fn(snapshot()); },
    previewAllowed: function () { return config.allowPreview && !config.salesEnabled; }
  };
})();
