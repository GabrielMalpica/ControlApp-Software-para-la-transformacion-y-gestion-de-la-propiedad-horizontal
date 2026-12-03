/* Panel del QR (pagina de pago del pedido / pedido recibido / pagar saldo:
 * esta ultima cambia las acciones AJAX con CFP.accionEstado y CFP.accionRegenerar).
 * - Lee la orden LOCAL de WordPress cada pocos segundos (no llama al backend ni
 *   a Factus): el backend la marca pagada cuando Factus confirma el recaudo, y
 *   entonces se lleva al cliente a "Pedido recibido".
 * - "Ya pague" aparece como respaldo pasados unos minutos y pide al backend
 *   consultar a Factus en ese momento.
 * - Al vencer el codigo, recarga para ofrecer "Generar codigo nuevo". */
(function () {
  if (!window.CFP) return;
  var estado = document.getElementById('cfp-estado');
  var btnVerificar = document.getElementById('cfp-verificar');
  var btnRegenerar = document.getElementById('cfp-regenerar');
  var btnCopiar = document.getElementById('cfp-copiar');
  var llave = document.getElementById('cfp-llave');
  var ocupado = false;
  var terminado = false;
  var inicio = Date.now();

  function mensaje(texto) { if (estado && texto) estado.textContent = texto; }

  function post(accion, extra) {
    var datos = new URLSearchParams();
    datos.set('action', accion);
    datos.set('order_id', window.CFP.orderId);
    datos.set('order_key', window.CFP.orderKey);
    datos.set('nonce', window.CFP.nonce);
    Object.keys(extra || {}).forEach(function (k) { datos.set(k, extra[k]); });
    return fetch(window.CFP.ajaxUrl, { method: 'POST', credentials: 'same-origin', body: datos })
      .then(function (r) { return r.json(); });
  }

  function atender(r) {
    if (!r || !r.success) {
      mensaje((r && r.data && r.data.message) || 'No pudimos revisar el pago. Intenta de nuevo.');
      return;
    }
    if (r.data.pagado) {
      terminado = true;
      mensaje(r.data.mensaje || 'Pago confirmado.');
      if (btnVerificar) btnVerificar.hidden = true;
      window.location.assign(r.data.redirigir || window.location.href);
      return;
    }
    if (r.data.vencido) { terminado = true; window.location.reload(); return; }
    mensaje(r.data.mensaje);
  }

  function revisar(verificar) {
    if (ocupado || terminado) return;
    ocupado = true;
    if (btnVerificar && verificar) {
      btnVerificar.disabled = true;
      mensaje('Consultando tu pago…');
    }
    post(window.CFP.accionEstado || 'cfp_estado', verificar ? { verificar: '1' } : {})
      .then(atender)
      .catch(function () { if (verificar) mensaje('No pudimos verificar el pago. Revisa tu conexion.'); })
      .finally(function () {
        ocupado = false;
        if (btnVerificar) btnVerificar.disabled = false;
      });
  }

  if (btnVerificar) {
    btnVerificar.addEventListener('click', function () { revisar(true); });
    var espera = Number(window.CFP.esperaVerificar || 0);
    if (espera > 0) setTimeout(function () { btnVerificar.hidden = false; }, espera * 1000);
  }

  if (btnCopiar && llave) {
    btnCopiar.addEventListener('click', function () {
      var texto = llave.textContent.trim();
      var listo = function () { btnCopiar.textContent = 'Llave copiada'; setTimeout(function () { btnCopiar.textContent = 'Copiar llave'; }, 2500); };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(texto).then(listo, function () { seleccionar(); });
      } else {
        seleccionar();
      }
      function seleccionar() {
        var rango = document.createRange();
        rango.selectNodeContents(llave);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(rango);
        mensaje('Selecciona y copia la llave.');
      }
    });
  }

  if (btnRegenerar) {
    btnRegenerar.addEventListener('click', function () {
      btnRegenerar.disabled = true;
      post(window.CFP.accionRegenerar || 'cfp_regenerar')
        .then(function (r) {
          if (r.success && r.data.pagado) { atender(r); return; }
          if (r.success) { window.location.reload(); return; }
          mensaje((r.data && r.data.message) || 'No pudimos generar un codigo nuevo.');
          btnRegenerar.disabled = false;
        })
        .catch(function () { mensaje('No pudimos generar un codigo nuevo.'); btnRegenerar.disabled = false; });
    });
  }

  if (window.CFP.vencido || !btnVerificar) return;

  // El codigo vence: se recarga para mostrar "Generar codigo nuevo".
  var expira = Number(window.CFP.expiraEnSeg || 0);
  if (expira > 0 && expira < 2147483) setTimeout(function () { if (!terminado) window.location.reload(); }, expira * 1000 + 1000);

  // Cada 5 s los primeros 10 minutos (el aviso de Factus llega en segundos),
  // despues cada 15 s. Con la pestana oculta no se consulta.
  function programar() {
    if (terminado) return;
    var intervalo = Date.now() - inicio < 10 * 60 * 1000 ? 5000 : 15000;
    setTimeout(function () {
      if (!document.hidden) revisar(false);
      programar();
    }, intervalo);
  }
  programar();
  document.addEventListener('visibilitychange', function () { if (!document.hidden) revisar(false); });
})();
