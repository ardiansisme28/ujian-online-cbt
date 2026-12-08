const ApiClient = (() => {
  let queue = Promise.resolve();

  function setLoading(show, text = "Memproses...") {
    const el = document.getElementById("loading-overlay");
    const lbl = document.getElementById("loading-text");
    if (!el) return;
    if (lbl) lbl.textContent = text;
    el.classList.toggle("hidden", !show);
  }

  function rawRequest(action, data) {
    return new Promise((resolve, reject) => {
      if (typeof google !== "undefined" && google.script && google.script.run) {
        google.script.run
          .withSuccessHandler(resolve)
          .withFailureHandler(err => reject(new Error(err.message || "Error GAS")))
          .apiCall(action, data);
      } else {
        fetch(CBT_CONFIG.GAS_WEB_APP_URL, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ action, data })
        })
          .then(r => r.json())
          .then(resolve)
          .catch(reject);
      }
    });
  }

  function call(action, data = {}, opts = { silent: false, loadingText: "Memuat..." }) {
    const runTask = () => {
      if (!opts.silent) setLoading(true, opts.loadingText);
      return rawRequest(action, data).finally(() => {
        if (!opts.silent) setLoading(false);
      });
    };
    const next = queue.then(runTask, runTask);
    queue = next.catch(() => {});
    return next;
  }

  return { call, setLoading };
})();