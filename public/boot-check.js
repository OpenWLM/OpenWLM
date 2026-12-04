/*
 * Filet de sécurité du démarrage (script classique, hors bundle) : si l'interface n'a rien
 * affiché quelques secondes après le chargement (script principal introuvable ou en erreur,
 * page d'un ancien build servie hors ligne…), la page est rechargée une fois, puis un message
 * avec un bouton « Recharger » remplace l'écran blanc.
 */
(function () {
  var GUARD_KEY = 'wlm_boot_retry_at';
  var DELAY_MS = 10000;
  var RETRY_WINDOW_MS = 60000;

  function rootEmpty() {
    var root = document.getElementById('root');
    return !!root && root.childElementCount === 0;
  }

  function showMessage() {
    var root = document.getElementById('root');
    if (!root || root.childElementCount > 0) return;
    var fr = (navigator.language || '').toLowerCase().indexOf('fr') === 0;
    var box = document.createElement('div');
    box.setAttribute('style', 'max-width:340px;margin:20vh auto 0;padding:20px;text-align:center;'
      + 'font-family:Segoe UI,Roboto,sans-serif;color:#1a3b5c;background:#fff;'
      + 'border:1px solid #b8d6f3;border-radius:6px;box-shadow:0 2px 10px rgba(30,95,168,.15)');
    var p = document.createElement('p');
    p.textContent = fr ? 'OpenWLM n’a pas pu démarrer. Vérifiez la connexion, puis rechargez.'
      : 'OpenWLM could not start. Check your connection, then reload.';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = fr ? 'Recharger' : 'Reload';
    btn.setAttribute('style', 'margin-top:8px;padding:8px 24px;font-size:15px;cursor:pointer');
    btn.onclick = function () { window.location.reload(); };
    box.appendChild(p);
    box.appendChild(btn);
    root.appendChild(box);
  }

  function check() {
    if (!rootEmpty()) return;
    var last = 0;
    try { last = Number(sessionStorage.getItem(GUARD_KEY)) || 0; } catch (e) { /* stockage indisponible */ }
    if (Date.now() - last > RETRY_WINDOW_MS) {
      try { sessionStorage.setItem(GUARD_KEY, String(Date.now())); } catch (e) { /* ignore */ }
      window.location.reload();
      return;
    }
    showMessage();
  }

  window.addEventListener('load', function () { setTimeout(check, DELAY_MS); });
})();
